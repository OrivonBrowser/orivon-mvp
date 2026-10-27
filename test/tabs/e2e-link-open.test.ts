// Opening a link from inside a page: a middle click, a plain ctrl+click, a
// shift+click, a ctrl+shift+click, a target=_blank link (left- or middle-
// clicked) and a target=_blank form submit. All but a plain click on
// target=_blank reach popups.ts's windowOpenHandler through Chromium's own
// browser-side open (OpenURLFromTab), never through window.open() -- and
// Electron 44.7 hands `createWindow` no guest webContents to adopt for any of
// them (window.open() and a plain target=_blank click are the only opens
// that do; e2e-shell-fidelity.test.ts covers window.open()); from 44.9 each
// of them carries one, which a shift-click adopts into a new window. Each case is
// checked for: the app survives, a tab appears, and whether it takes over
// (as Chrome activates a foreground open) or stays behind (a background
// open, never taking focus) -- except shift+click, which Chrome opens in a
// new window rather than a tab, covered separately below.
import { writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, launchElectron, mainOutput } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { activeTabInfo, evaluateRetrying, findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab, tabIds } from '../support/smoke-helpers.mjs'
import { MAX_NEW_WINDOWS_PER_MINUTE_PROCESS } from '../../src/main/shell/popups.js'

const NO_SOUND_ARGS = [HERMETIC_RESOLVER, '--alsa-output-device=null']
const NO_SOUND_ENV = { PULSE_SERVER: 'unix:/nonexistent' }

const HOST = '127.0.0.1'
const PORT_A = 8931
const PORT_B = 8932
const ORIGIN_A = `http://${HOST}:${PORT_A}`
const ORIGIN_B = `http://${HOST}:${PORT_B}`

let serverA: Server
let serverB: Server

const PAGE_A = `<!doctype html><meta charset="utf-8"><title>link-open fixture</title><body>
<a id="same-origin" href="${ORIGIN_A}/other">same origin</a><br>
<a id="cross-origin" href="${ORIGIN_B}/">cross origin</a><br>
<a id="blank" href="${ORIGIN_B}/" target="_blank">target blank</a><br>
<a id="shift" href="${ORIGIN_B}/">shift-click plain link</a><br>
<a id="ctrlshift" href="${ORIGIN_B}/">ctrl+shift-click plain link</a><br>
<a id="blank-middle" href="${ORIGIN_B}/" target="_blank">middle-click on target=_blank</a><br>
<form id="form-blank-shift" action="${ORIGIN_B}/" target="_blank" method="get">
  <button id="submit-blank-shift" type="submit">shift-click submit, form target=_blank</button>
</form>
<form id="form-post" action="${ORIGIN_B}/post-target" target="_blank" method="post">
  <input type="hidden" name="field" value="hello-post">
  <button id="submit-post" type="submit">modifier-click submit, POST form target=_blank</button>
</form>
<button id="fire-synthetic">fire synthetic (untrusted) shift-clicks on #shift, no real user gesture chain</button>
<script>
  document.getElementById('fire-synthetic').addEventListener('click', () => {
    const a = document.getElementById('shift')
    for (let i = 0; i < 8; i++) a.dispatchEvent(new MouseEvent('click', { shiftKey: true, bubbles: true, cancelable: true }))
  })
</script>
</body>`
const OTHER_A = '<!doctype html><meta charset="utf-8"><title>link-open fixture other</title><body>other</body>'
const PAGE_B = '<!doctype html><meta charset="utf-8"><title>link-open fixture B</title><body>B</body>'

// A page that keeps trying to shift-click a link to ITSELF: every window it opens loads this same
// script, so a per-opener-tab budget alone lets it grow geometrically (each new window is a brand
// new opener, with its own fresh budget) -- only a process-wide budget bounds the total.
const SELF_REPLICATE_PATH = '/self-replicate'
/** What an opener's own budget lets a page open as windows in a minute (popups.ts): a page asks for no more. */
const SELF_REPLICATE_ATTEMPTS_PER_PAGE = 5
/**
 * The opens the fixture makes in all, handed to the pages five apiece in the order they load: the
 * first page, then the five windows it opens, and no page after them. An open past the process
 * budget falls back to a tab that loads the same page, so with no total every such tab would
 * replicate in turn and the browser would hold hundreds of renderers within seconds. Even so the
 * windows would reach 1 + 5 + 25 = 31 with no process-wide budget, which is what the test reads.
 */
const SELF_REPLICATE_TOTAL_OPENS = SELF_REPLICATE_ATTEMPTS_PER_PAGE * (1 + SELF_REPLICATE_ATTEMPTS_PER_PAGE)
const selfReplicate = { loads: 0, opensLeft: SELF_REPLICATE_TOTAL_OPENS }

function selfReplicatePage (): string {
  selfReplicate.loads += 1
  const attempts = Math.min(SELF_REPLICATE_ATTEMPTS_PER_PAGE, selfReplicate.opensLeft)
  selfReplicate.opensLeft -= attempts
  return `<!doctype html><meta charset="utf-8"><title>self-replicate fixture</title><body>
<a id="self-link" href="${ORIGIN_A}${SELF_REPLICATE_PATH}">self</a>
<script>
  let attempts = 0
  const id = setInterval(() => {
    attempts += 1
    if (attempts > ${attempts}) { clearInterval(id); return }
    document.getElementById('self-link').dispatchEvent(new MouseEvent('click', { shiftKey: true, bubbles: true, cancelable: true }))
  }, 1100)
</script>
</body>`
}

interface ReceivedRequest { method: string, url: string, body: string, contentType: string | undefined, referer: string | undefined }
let receivedByB: ReceivedRequest[] = []

beforeAll(async () => {
  serverA = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(req.url === '/other' ? OTHER_A : req.url === SELF_REPLICATE_PATH ? selfReplicatePage() : PAGE_A)
  })
  serverB = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      receivedByB.push({
        method: req.method ?? '',
        url: req.url ?? '',
        body: Buffer.concat(chunks).toString('utf8'),
        contentType: req.headers['content-type'],
        referer: req.headers['referer']
      })
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end(PAGE_B)
    })
  })
  await new Promise<void>((resolve) => { serverA.listen(PORT_A, HOST, resolve) })
  await new Promise<void>((resolve) => { serverB.listen(PORT_B, HOST, resolve) })
})

afterAll(async () => {
  await new Promise<void>((resolve) => { serverA.close(() => { resolve() }) })
  await new Promise<void>((resolve) => { serverB.close(() => { resolve() }) })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Launched { app: ElectronApplication, chrome: Page, exited: () => number | null }

/** `popupsAllowed`: the page-opens-windows budgets are only reached by a site the person let open pop-ups; the blocker refuses a script's synthetic clicks first. */
async function launched (extraArgs: string[] = [], popupsAllowed = false): Promise<Launched> {
  // NO_SOUND_ARGS/NO_SOUND_ENV: nothing this launches may make sound on the owner's speakers.
  const app = await launchElectron({
    appPath: '.',
    args: [...NO_SOUND_ARGS, ...extraArgs],
    env: NO_SOUND_ENV,
    ...(popupsAllowed ? { seedProfile: async (dir: string) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'sites.popups': 'allow' } })) } } : {})
  })
  let code: number | null = null
  app.process().on('exit', (c) => { code = c })
  await waitFor(() => { try { findChrome(app); return true } catch { return false } })
  const chrome = findChrome(app)
  return { app, chrome, exited: () => code }
}

/** Every chrome (shell) view in `app`, one per window -- e2e-multi-window.test.ts's own pattern. */
function chromePages (app: ElectronApplication): Page[] {
  return app.windows().filter((w) => w.url().endsWith('/renderer/index.html'))
}

interface Scenario {
  label: string
  sel: string
  clickOptions: Parameters<Page['click']>[1]
  /** Chrome's own convention: a middle click or a plain ctrl+click never takes focus. */
  expectActivates: boolean
}

const SCENARIOS: Scenario[] = [
  { label: 'middle-click a plain same-origin link', sel: '#same-origin', clickOptions: { button: 'middle' }, expectActivates: false },
  { label: 'ctrl-click a plain cross-origin link', sel: '#cross-origin', clickOptions: { modifiers: ['ControlOrMeta'] }, expectActivates: false },
  { label: 'left-click a target=_blank link', sel: '#blank', clickOptions: {}, expectActivates: true },
  { label: 'ctrl+shift-click a plain link', sel: '#ctrlshift', clickOptions: { modifiers: ['ControlOrMeta', 'Shift'] }, expectActivates: true },
  { label: 'middle-click a target=_blank link', sel: '#blank-middle', clickOptions: { button: 'middle' }, expectActivates: false }
]

async function runScenario (scenario: Scenario): Promise<void> {
  const { app, chrome, exited } = await launched()
  let crashed = false
  try {
    await clickAddressBarRetrying(chrome, `${ORIGIN_A}/`)
    expect((await waitForTab(chrome, { address: `${ORIGIN_A}/` })).ok).toBe(true)
    const view = findViewShowing(app, chrome, `${ORIGIN_A}/`)
    if (view === undefined) throw new Error('no view showing the fixture page')
    const before = await tabIds(chrome)
    const activeBefore = (await activeTabInfo(chrome)).activeId

    await view.click(scenario.sel, scenario.clickOptions)
    await new Promise((resolve) => setTimeout(resolve, 1500))

    const code = exited()
    if (code !== null) {
      crashed = true
      console.error(`${scenario.label}: main process exited with code ${code}\n` + mainOutput(app))
    } else {
      const newTab = await waitFor(async () => (await tabIds(chrome)).length > before.length, 3000).catch(() => false)
      expect(newTab, `${scenario.label}: expected a new tab to open`).toBe(true)
      const activeAfter = (await activeTabInfo(chrome)).activeId
      expect(activeAfter !== activeBefore, `${scenario.label}: expected activates=${String(scenario.expectActivates)}`).toBe(scenario.expectActivates)
    }
  } finally {
    if (!crashed) await closeElectron(app)
  }
  expect(crashed, `${scenario.label}: main process should not have exited`).toBe(false)
}

const BLANK = SCENARIOS.find((scenario) => scenario.sel === '#blank')
if (BLANK === undefined) throw new Error('the target=_blank scenario is missing')
it('[app:target-blank-link-opens-tab] left-click a target=_blank link opens a tab without crashing, activating', async () => { await runScenario(BLANK) }, 60_000)

for (const scenario of SCENARIOS.filter((candidate) => candidate !== BLANK)) {
  it(`${scenario.label} opens a tab without crashing, ${scenario.expectActivates ? 'activating' : 'staying in the background'}`, async () => { await runScenario(scenario) }, 60_000)
}

const NEW_WINDOW_SCENARIOS = [
  { label: 'shift-click a plain link', sel: '#shift', address: `${ORIGIN_B}/` },
  // The GET form has no fields, so its action gains an empty query string.
  { label: 'shift-click a submit button on a form with target=_blank', sel: '#submit-blank-shift', address: `${ORIGIN_B}/?` }
]

for (const scenario of NEW_WINDOW_SCENARIOS) {
  it(`${scenario.label} opens a new window with the link as its only tab, and leaves the first window's tabs alone`, async () => {
    const { app, chrome } = await launched()
    try {
      await clickAddressBarRetrying(chrome, `${ORIGIN_A}/`)
      expect((await waitForTab(chrome, { address: `${ORIGIN_A}/` })).ok).toBe(true)
      const view = findViewShowing(app, chrome, `${ORIGIN_A}/`)
      if (view === undefined) throw new Error('no view showing the fixture page')
      const firstWindowTabsBefore = await tabIds(chrome)

      await view.click(scenario.sel, { modifiers: ['Shift'] })

      expect(await waitFor(() => chromePages(app).length === 2)).toBe(true)
      const second = chromePages(app).find((page) => page !== chrome)
      if (second === undefined) throw new Error('the new window\'s chrome view did not appear')
      expect(await waitFor(async () => (await tabIds(second)).length === 1)).toBe(true)
      expect((await waitForTab(second, { address: scenario.address })).ok).toBe(true)
      expect(await tabIds(chrome)).toEqual(firstWindowTabsBefore)
      expect(mainOutput(app)).not.toContain('uncaught exception')
    } finally {
      await closeElectron(app)
    }
  }, 60_000)
}

// Private windows: a genuinely fresh Electron launch with --orivon-private is
// indistinguishable, from this test's side, from the same flag on a peer a
// running window spawned (launch-context.ts reads only argv) -- so it is
// launched directly, hermetically, and Playwright attaches to it exactly as
// to any other launch.
it('a middle click in a private window opens its tab in the same private window, not a new one', async () => {
  const { app, chrome } = await launched(['--orivon-private'])
  try {
    await clickAddressBarRetrying(chrome, `${ORIGIN_A}/`)
    expect((await waitForTab(chrome, { address: `${ORIGIN_A}/` })).ok).toBe(true)
    const view = findViewShowing(app, chrome, `${ORIGIN_A}/`)
    if (view === undefined) throw new Error('no view showing the fixture page')
    const before = await tabIds(chrome)

    await view.click('#same-origin', { button: 'middle' })

    expect(await waitFor(async () => (await tabIds(chrome)).length > before.length)).toBe(true)
    expect(chromePages(app)).toHaveLength(1)
    expect(mainOutput(app)).not.toContain('uncaught exception')

    // The background tab's own content loads in the same session too, not just its shell record.
    const after = await tabIds(chrome)
    const newId = after.find((id: string) => !before.includes(id))
    if (newId === undefined) throw new Error('no new tab id found')
    await chrome.locator(`.tab[data-id="${newId}"]`).click()
    expect(await waitFor(() => findViewShowing(app, chrome, `${ORIGIN_A}/other`) !== undefined)).toBe(true)
    const newView = findViewShowing(app, chrome, `${ORIGIN_A}/other`)
    if (newView === undefined) throw new Error('the activated background tab has no view')
    expect(await evaluateRetrying(newView, () => document.title)).toBe('link-open fixture other')
  } finally {
    await closeElectron(app)
  }
}, 60_000)

it('a shift-click in a private window opens a second window in the same (private) process, never a detached one', async () => {
  const { app, chrome } = await launched(['--orivon-private'])
  try {
    await clickAddressBarRetrying(chrome, `${ORIGIN_A}/`)
    expect((await waitForTab(chrome, { address: `${ORIGIN_A}/` })).ok).toBe(true)
    const view = findViewShowing(app, chrome, `${ORIGIN_A}/`)
    if (view === undefined) throw new Error('no view showing the fixture page')

    await view.click('#shift', { modifiers: ['Shift'] })

    // The whole process was launched --orivon-private, so a second window in
    // it (never a detached peer process) is, by construction, private too --
    // there is no per-window privacy flag, only a per-process one.
    expect(await waitFor(() => chromePages(app).length === 2)).toBe(true)
    const second = chromePages(app).find((page) => page !== chrome)
    if (second === undefined) throw new Error('the new window\'s chrome view did not appear')
    expect((await waitForTab(second, { address: `${ORIGIN_B}/` })).ok).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, 60_000)

it('a page cannot open unlimited windows with synthetic, untrusted shift-clicks: only the first opens a window, the rest fall back to ordinary tabs', async () => {
  const { app, chrome } = await launched([], true)
  try {
    await clickAddressBarRetrying(chrome, `${ORIGIN_A}/`)
    expect((await waitForTab(chrome, { address: `${ORIGIN_A}/` })).ok).toBe(true)
    const view = findViewShowing(app, chrome, `${ORIGIN_A}/`)
    if (view === undefined) throw new Error('no view showing the fixture page')
    const before = await tabIds(chrome)

    // 8 synthetic (isTrusted: false) shift-clicks, fired in a tight loop with no real gesture
    // between them -- measured against Electron 44: this still reaches windowOpenHandler with a
    // real 'new-window' disposition each time, so nothing but the rate limiter stops this from
    // opening 8 windows.
    await view.click('#fire-synthetic')

    // Only the first is spaced far enough from nothing before it to pass the limiter; give the
    // rest time to land as ordinary tabs instead, then settle and read once (they never appear as
    // more windows, however long this waits).
    await waitFor(async () => (await tabIds(chrome)).length > before.length)
    await new Promise((resolve) => setTimeout(resolve, 1500))

    expect(chromePages(app)).toHaveLength(2)
    expect((await tabIds(chrome)).length).toBe(before.length + 7)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, 60_000)

const POST_MODIFIERS: Array<{ label: string, modifiers: Array<'ControlOrMeta' | 'Shift'> }> = [
  { label: 'ctrl-click (opens a background tab)', modifiers: ['ControlOrMeta'] },
  { label: 'shift-click (opens a new window)', modifiers: ['Shift'] }
]

for (const { label, modifiers } of POST_MODIFIERS) {
  it(`a ${label} submit of a POST form carries its POST body and referrer to the tab it opens`, async () => {
    const { app, chrome } = await launched()
    try {
      receivedByB = []
      await clickAddressBarRetrying(chrome, `${ORIGIN_A}/`)
      expect((await waitForTab(chrome, { address: `${ORIGIN_A}/` })).ok).toBe(true)
      const view = findViewShowing(app, chrome, `${ORIGIN_A}/`)
      if (view === undefined) throw new Error('no view showing the fixture page')

      await view.click('#submit-post', { modifiers })
      await waitFor(() => receivedByB.some((r) => r.url === '/post-target'))

      const request = receivedByB.find((r) => r.url === '/post-target')
      expect(request?.method).toBe('POST')
      expect(request?.body).toBe('field=hello-post')
      expect(request?.contentType).toBe('application/x-www-form-urlencoded')
      expect(request?.referer).toBe(`${ORIGIN_A}/`)
      expect(mainOutput(app)).not.toContain('uncaught exception')
    } finally {
      await closeElectron(app)
    }
  }, 60_000)
}

it('a page that shift-clicks itself in every new window is bounded process-wide, not geometrically (5, 25, ...)', async () => {
  // A per-opener budget alone would let the fixture open this many windows (each new window is a
  // fresh opener with 5 of its own, every 60s: 1 -> 5 -> 25 in two generations), so the bound
  // below is only met if the process budget held them back.
  expect(1 + SELF_REPLICATE_ATTEMPTS_PER_PAGE + SELF_REPLICATE_ATTEMPTS_PER_PAGE ** 2).toBeGreaterThan(MAX_NEW_WINDOWS_PER_MINUTE_PROCESS + 1)
  selfReplicate.loads = 0
  selfReplicate.opensLeft = SELF_REPLICATE_TOTAL_OPENS
  const { app, chrome } = await launched([], true)
  try {
    await clickAddressBarRetrying(chrome, `${ORIGIN_A}${SELF_REPLICATE_PATH}`)
    expect((await waitForTab(chrome, { address: `${ORIGIN_A}${SELF_REPLICATE_PATH}` })).ok).toBe(true)

    // Every open the fixture makes loads its page once, a window or the tab it falls back to, so
    // all of them are made when the loads reach the first page plus the opens. Settle, then read
    // once: the window count never grows past the process budget.
    expect(await waitFor(() => selfReplicate.loads >= 1 + SELF_REPLICATE_TOTAL_OPENS, 30_000)).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 1500))

    const windowCount = chromePages(app).length
    expect(windowCount).toBeGreaterThan(2) // some replication genuinely happened
    expect(windowCount).toBeLessThanOrEqual(MAX_NEW_WINDOWS_PER_MINUTE_PROCESS + 1) // never past the shared budget (+1: the original window)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, 60_000)
