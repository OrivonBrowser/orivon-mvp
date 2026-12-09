// The confirmation sheet and the wash behind it, in the running shell. The wash is proven first, with the display's own
// pointer and keyboard (they pass through the window's view stack, which a debugger's input never does): over an
// ordinary tab it takes a click, a middle click, a wheel turn and a key, and the page counts none of
// them, while the same input before and after reaches the page. The sheet is then driven as a person drives it: its
// real buttons, after its guard, twice at high risk. The guard's clock is held and moved by hand where a press must be inside the guard
// or two presses a given gap apart, so that no machine is too slow for the spec.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { focusWebContents, underVirtualDisplay } from '../support/focus-helpers.js'
import {
  advanceGuard, askAnchored, anchoredResults, askConfirm, confirmGone, confirmResults, failConfirm, finishConfirm, holdGuard, inputListeners, pressConfirm, pressConfirmOnce, pressReject, readConfirm,
  setCover, setLoadingCover, tabCentre, useDisplayInputOn, waitConfirm
} from '../support/confirm-support.js'
import { stubNativeDialogs, noNativeDialogs } from '../support/question-support.js'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { html, launchShell, startServer, visit } from '../support/qa-helpers.js'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { listFixtureSite, writeListing } from './preinstalled-support.js'
import { readSeries, SERIES_STEPS, seriesReach, seriesSpec } from './series-sheet-support.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, activeTabInfo, delay, popoverShown, tabIds, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { MIN_SECOND_PRESS_MS } from '../../src/main/shell/confirm-sheet/confirm-gate.js'
import type { ConfirmSpec } from '../../src/main/shell/confirm-sheet/confirm-spec.js'
import { DOUBLE_PRESS_MS, GUARD_MS } from '../../src/main/shell/question/question-spec.js'

const E2E_TIMEOUT_MS = 180_000
/** Neither shorter than the gap a second press needs nor longer than the sheet remembers the first for. */
const PAIR_GAP_MS = (MIN_SECOND_PRESS_MS + DOUBLE_PRESS_MS) / 2
const servers: FixtureServer[] = []

afterAll(async () => {
  for (const server of servers) await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A page that counts what it hears, by kind. */
const COUNTING_PAGE = `<!doctype html><meta charset="utf-8"><title>Counting page</title>
<body style="margin:0;height:100vh;font:16px sans-serif"><h1>Counting page</h1>
<script>
window.__seen = {}
for (const kind of ['mousedown', 'mouseup', 'click', 'auxclick', 'wheel', 'keydown', 'keyup']) {
  window.addEventListener(kind, () => { window.__seen[kind] = (window.__seen[kind] || 0) + 1 }, true)
}
</script></body>`

async function serveCountingPage (): Promise<string> {
  const server = await startServer((_request, response) => { html(response, COUNTING_PAGE) })
  servers.push(server)
  return server.origin
}

const heard = async (page: Page): Promise<Record<string, number>> => await page.evaluate(() => ({ ...(window as unknown as { __seen: Record<string, number> }).__seen }))

it.skipIf(!underVirtualDisplay())('the wash over a tab takes the click, the middle click, the wheel and the keys, and the page hears none of them', async () => {
  const origin = await serveCountingPage()
  const { app, chrome } = await launchShell()
  try {
    const page = await visit(app, chrome, `${origin}/`)
    await focusWebContents(app, page.url())
    const centre = await tabCentre(app)

    // The same input reaches the page when nothing covers it, so the count below can tell.
    useDisplayInputOn(centre)
    expect(await waitFor(async () => { const seen = await heard(page); return (seen['click'] ?? 0) >= 1 && (seen['auxclick'] ?? 0) >= 1 && (seen['wheel'] ?? 0) >= 1 && (seen['keydown'] ?? 0) >= 1 })).toBe(true)
    const before = await heard(page)
    const idle = await inputListeners(app, origin)

    await setCover(app, true)
    expect(await waitFor(async () => await popoverShown(app, 'overlay=confirm-cover'))).toBe(true)
    // Its page has loaded and reported itself drawn, and the tab's page now drops what is sent to it.
    await delay(1_000)
    expect(await inputListeners(app, origin)).toEqual({ keys: idle.keys + 1, mouse: idle.mouse + 1 })

    useDisplayInputOn(centre)
    await delay(ABSENCE_SETTLE_MS)
    expect(await heard(page)).toEqual(before)

    await setCover(app, false)
    expect(await waitFor(async () => !(await popoverShown(app, 'overlay=confirm-cover')))).toBe(true)
    expect(await inputListeners(app, origin)).toEqual(idle)
    await focusWebContents(app, page.url())
    useDisplayInputOn(centre)
    expect(await waitFor(async () => { const seen = await heard(page); return (seen['click'] ?? 0) > (before['click'] ?? 0) && (seen['keydown'] ?? 0) > (before['keydown'] ?? 0) })).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

const HIGH: ConfirmSpec = {
  asker: { kind: 'site', origin: 'https://fixture-site.eth', scoreLevel: 4, provider: 'Fixture provider' },
  verb: 'send 0.50 ETH',
  code: 'ETH_0_1',
  facts: {
    headline: 'Send 0.50 ETH to 0x12ab...90ef',
    rows: [{ label: 'Network', value: 'Ethereum' }, { label: 'Memo', value: 'Looks like a normal line\nSECOND LINE', payload: true }],
    chips: [{ kind: 'danger', text: 'New address' }]
  },
  operationScore: { level: 3, provider: 'Fixture provider' },
  risk: 'high',
  body: { kind: 'shell' }
}
const LOW: ConfirmSpec = { ...HIGH, risk: 'low', verb: 'sign a message', facts: { headline: 'Sign a message', rows: [], chips: [] }, operationScore: 'not rated' }

const coverShown = async (app: ElectronApplication): Promise<boolean> => await popoverShown(app, 'overlay=confirm-cover')

it('the sheet draws the asker, the facts and the buttons over a dimmed page, signs only on a pair of presses at high risk, and gives the page back', async () => {
  const origin = await serveCountingPage()
  const { app, chrome } = await launchShell()
  try {
    await stubNativeDialogs(app)
    const page = await visit(app, chrome, `${origin}/`)
    await focusWebContents(app, page.url())
    const idle = await inputListeners(app, origin)
    // The guard's clock stands still until this spec moves it: a press is inside the guard, and two presses are a given gap apart, however slowly the machine gets to them.
    await holdGuard(app, true)
    const n = await askConfirm(app, HIGH)

    // A press inside the guard answers nothing: first as soon as the sheet has drawn, then once its page has stopped looking asleep and sends the press on to main.
    const sheet = await waitConfirm(app, false)
    await sheet.locator('.cs-confirm').click({ force: true, timeout: 5_000 })
    await sheet.locator('.cs-reject').click({ force: true, timeout: 5_000 })
    await waitConfirm(app)
    await sheet.locator('.cs-confirm').click({ timeout: 5_000 })
    await sheet.locator('.cs-reject').click({ timeout: 5_000 })
    await delay(ABSENCE_SETTLE_MS)
    expect(await confirmResults(app)).toEqual([])
    expect(await confirmGone(app)).toBe(false)

    const said = await readConfirm(sheet)
    expect(said.asker).toContain('fixture-site.eth')
    expect(said.asker).toContain('L4')
    expect(said.asks).toBe('asks you to send 0.50 ETH')
    expect(said.operation).toBe('Operation L3 (Fixture provider)')
    expect(said.headline).toBe('Send 0.50 ETH to 0x12ab...90ef')
    expect(said.risk).toBe('High risk')
    expect(said.shellRows).toEqual(['Network: Ethereum'])
    expect(said.payloadRows).toEqual(['Memo: Looks like a normal line SECOND LINE'])
    expect(said.chips).toEqual(['New address'])
    expect(said.note).toBe('Only Reject and Sign here answer')
    expect(said.confirm).toBe('Sign (press twice)')
    expect(said.bodyTitle).toBe('Details')

    // The page behind is dimmed and takes nothing from the display's pointer or keys.
    expect(await waitFor(async () => await coverShown(app))).toBe(true)
    expect(await waitFor(async () => { const now = await inputListeners(app, origin); return now.keys === idle.keys + 1 && now.mouse === idle.mouse + 1 })).toBe(true)
    if (underVirtualDisplay()) {
      const before = await heard(page)
      useDisplayInputOn(await tabCentre(app))
      await delay(ABSENCE_SETTLE_MS)
      expect(await heard(page)).toEqual(before)
      await waitConfirm(app)
    }

    // One press of the pair says so, and is forgotten when the second does not come.
    await advanceGuard(app, 2 * GUARD_MS)
    await pressConfirmOnce(sheet)
    // The words under the press last as long as the sheet remembers it: they are read in the step that sees them.
    const pressed = await sheet.waitForFunction(() => document.querySelector('.cs-confirm.pressed')?.textContent?.replace(/\s+/g, ' ').trim() ?? null)
    expect(await pressed.jsonValue()).toBe('Press again to sign')
    expect(await confirmResults(app)).toEqual([])
    await advanceGuard(app, DOUBLE_PRESS_MS + 1)
    await sheet.waitForSelector('.cs-confirm:not(.pressed)', { timeout: 5_000 })
    expect((await readConfirm(sheet)).confirm).toBe('Sign (press twice)')
    expect(await confirmResults(app)).toEqual([])

    // The pair: the second press comes a gap after the first that the sheet takes for a pair, whatever the machine's own delays between the clicks.
    await pressConfirm(sheet, async () => { await advanceGuard(app, PAIR_GAP_MS) })
    expect(await waitFor(async () => (await confirmResults(app)).length === 1)).toBe(true)
    expect(await confirmResults(app)).toEqual(['confirm'])
    // Signed is not done: the sheet stays up, waiting on the account.
    await sheet.waitForSelector('.cs[data-phase="waiting"]')
    expect(await confirmGone(app)).toBe(false)
    expect(await coverShown(app)).toBe(true)
    // Escape does not take a sheet whose answer is given off the screen while the account signs.
    await sheet.keyboard.press('Escape')
    await delay(ABSENCE_SETTLE_MS)
    expect(await confirmGone(app)).toBe(false)
    expect(await coverShown(app)).toBe(true)

    await failConfirm(app, n, 'No device')
    await sheet.waitForSelector('.cs[data-phase="failed"]')
    expect(await sheet.locator('.cs-failure').textContent()).toContain('No device')
    await sheet.locator('.cs-close').click()
    expect(await waitFor(async () => await confirmGone(app))).toBe(true)
    expect(await waitFor(async () => !(await coverShown(app)))).toBe(true)
    expect(await inputListeners(app, origin)).toEqual(idle)
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

it('a low-risk sheet signs on one press, Reject answers reject, and two sheets of a tab share one wash and a third party cover stays out', async () => {
  const origin = await serveCountingPage()
  const { app, chrome } = await launchShell()
  try {
    const page = await visit(app, chrome, `${origin}/`)
    await focusWebContents(app, page.url())

    const first = await askConfirm(app, LOW)
    await askConfirm(app, HIGH)
    const sheet = await waitConfirm(app)
    expect((await readConfirm(sheet)).headline).toBe('Sign a message')

    // Another cover asked meanwhile ends without showing: the sheet and the wash stay.
    await setLoadingCover(app, true)
    await delay(ABSENCE_SETTLE_MS)
    expect(await popoverShown(app, 'overlay=loading-screen')).toBe(false)
    expect(await confirmGone(app)).toBe(false)
    expect(await coverShown(app)).toBe(true)

    await pressConfirm(sheet)
    expect(await waitFor(async () => (await confirmResults(app)).length === 1)).toBe(true)
    await finishConfirm(app, first)

    // The next sheet of the tab comes up under the same wash, which never went.
    const next = await waitConfirm(app)
    expect(await waitFor(async () => (await readConfirm(next)).headline === 'Send 0.50 ETH to 0x12ab...90ef')).toBe(true)
    expect(await coverShown(app)).toBe(true)
    await waitConfirm(app)
    await pressReject(next)
    expect(await waitFor(async () => (await confirmResults(app)).length === 2)).toBe(true)
    expect(await confirmResults(app)).toEqual(['confirm', 'reject'])
    expect(await waitFor(async () => await confirmGone(app))).toBe(true)
    expect(await waitFor(async () => !(await coverShown(app)))).toBe(true)
    await setLoadingCover(app, false)
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

/** Says on confirmation `n` that Orivon itself refused it: the sheet words the reason alone, with no mention of the Account. */
async function refuseConfirm (app: ElectronApplication, n: number, reason: string): Promise<void> {
  await app.evaluate((_electron, args) => {
    (globalThis as unknown as { __orivonDevAskConfirmation: { fail: (n: number, reason: string, kind?: 'browser') => void } }).__orivonDevAskConfirmation.fail(args.n, args.reason, 'browser')
  }, { n, reason })
}

it('a failed sheet puts the Account first for an Account that could not sign, and says a refusal of the browser as it came, alone', async () => {
  const origin = await serveCountingPage()
  const { app, chrome } = await launchShell()
  try {
    await stubNativeDialogs(app)
    const page = await visit(app, chrome, `${origin}/`)
    await focusWebContents(app, page.url())
    const refusal = 'The account alice.eth is paid to changed after you looked it up. Nothing was sent.'
    for (const [reason, refused, shown] of [['No device', false, 'Your account could not sign: No device'], [refusal, true, refusal]] as const) {
      const n = await askConfirm(app, LOW)
      const sheet = await waitConfirm(app)
      await pressConfirm(sheet)
      await sheet.waitForSelector('.cs[data-phase="waiting"]')
      if (refused) await refuseConfirm(app, n, reason)
      else await failConfirm(app, n, reason)
      await sheet.waitForSelector('.cs[data-phase="failed"]')
      expect(await sheet.locator('.cs-failure').textContent()).toBe(shown)
      await sheet.locator('.cs-close').click()
      expect(await waitFor(async () => await confirmGone(app))).toBe(true)
    }
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

it('a navigation of the tab cancels its sheet at once, and Escape on the sheet rejects it', async () => {
  const origin = await serveCountingPage()
  const { app, chrome } = await launchShell()
  try {
    const page = await visit(app, chrome, `${origin}/`)
    await focusWebContents(app, page.url())

    await askConfirm(app, HIGH)
    await waitConfirm(app)
    await page.evaluate(() => { window.location.href = '/elsewhere' })
    expect(await waitFor(async () => (await confirmResults(app)).length === 1)).toBe(true)
    expect(await confirmResults(app)).toEqual(['cancelled'])
    expect(await waitFor(async () => await confirmGone(app))).toBe(true)
    expect(await waitFor(async () => !(await coverShown(app)))).toBe(true)

    await askConfirm(app, HIGH)
    const sheet = await waitConfirm(app)
    await sheet.keyboard.press('Escape')
    expect(await waitFor(async () => (await confirmResults(app)).length === 2)).toBe(true)
    expect(await confirmResults(app)).toEqual(['cancelled', 'reject'])
    expect(await waitFor(async () => await confirmGone(app))).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

/** The address of a page that a fixture protocol integration (listed beside the build's own) serves slowly, so its load puts the loading screen up. */
const SLOW_ADDRESS = 'fixproto://slow/'

it('a navigation to an address another integration serves cancels the sheet before the loading screen can show', async () => {
  const origin = await serveCountingPage()
  const protocol = await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'orivon.fixproto', slowMs: 8_000 })) as Record<string, string>
  const listing = writeListing([], [await listFixtureSite('fixproto-site.eth', ['fix'], protocol, { kind: 'owner', owner: `0x${'a1'.repeat(20)}` }, 'fixproto')], undefined, true)
  const { app, chrome } = await launchShell({ env: listing.env })
  try {
    const page = await visit(app, chrome, `${origin}/`)
    await focusWebContents(app, page.url())

    await askConfirm(app, HIGH)
    await waitConfirm(app)
    let loadingShown = false
    const watching = (async () => {
      while (!(await confirmGone(app))) {
        if (await popoverShown(app, 'overlay=loading-screen')) loadingShown = true
        await delay(25)
      }
    })()
    await page.evaluate((address) => { window.location.href = address }, SLOW_ADDRESS).catch(() => {})
    expect(await waitFor(async () => (await confirmResults(app)).length === 1)).toBe(true)
    expect(await confirmResults(app)).toEqual(['cancelled'])
    await watching
    expect(loadingShown).toBe(false)
    expect(await waitFor(async () => !(await coverShown(app)))).toBe(true)

    // The address does put the loading screen up once nothing is asked, so the screen that never showed above was one that could have.
    await clickAddressBarRetrying(chrome, SLOW_ADDRESS)
    expect(await waitFor(async () => await popoverShown(app, 'overlay=loading-screen'), 20_000), 'the slow address shows the loading screen when no sheet is open').toBe(true)
  } finally {
    await closeElectron(app)
    listing.dispose()
  }
}, E2E_TIMEOUT_MS)

it('a confirmation with no tab opens a tab of its own to ask on, and answers cancelled when that tab closes', async () => {
  const { app, chrome } = await launchShell()
  try {
    // The wallet's activity page itself is proven with the wallet; here the tab the sheet asks on is a new, active one.
    const tabsBefore = (await tabIds(chrome)).length
    await askAnchored(app, HIGH, { kind: 'internal' })
    const sheet = await waitConfirm(app)
    expect((await readConfirm(sheet)).headline).toBe('Send 0.50 ETH to 0x12ab...90ef')
    expect((await tabIds(chrome)).length).toBe(tabsBefore + 1)
    await pressReject(sheet)
    expect(await waitFor(async () => (await anchoredResults(app)).length === 1)).toBe(true)
    expect(await anchoredResults(app)).toEqual(['reject'])

    await askAnchored(app, HIGH, { kind: 'internal' })
    await waitConfirm(app)
    const { activeId } = await activeTabInfo(chrome)
    await (chrome as Page).evaluate((id) => { (window as unknown as { orivonShell: { closeTab: (id: string) => void } }).orivonShell.closeTab(id) }, activeId as string)
    expect(await waitFor(async () => (await anchoredResults(app)).length === 2)).toBe(true)
    expect(await anchoredResults(app)).toEqual(['reject', 'cancelled'])
    expect(await waitFor(async () => await confirmGone(app))).toBe(true)
    expect(chrome.isClosed()).toBe(false)
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

interface Box { x: number, y: number, width: number, height: number }

/** Where the wash and the tabs in front are in the window (content coordinates), and the tabs' centres on the screen. */
async function layoutOf (app: ElectronApplication, origin: string): Promise<{ wash: Box | undefined, tabs: Box[], centres: Array<{ x: number, y: number }> }> {
  return await app.evaluate(({ BaseWindow }, part) => {
    const [win] = [...BaseWindow.getAllWindows()].sort((a, b) => a.id - b.id)
    const content = win?.getContentBounds() ?? { x: 0, y: 0 }
    const views = (win?.contentView.children ?? []).flatMap((child) => {
      const url = (child as unknown as { webContents?: { getURL: () => string } }).webContents?.getURL() ?? ''
      return child.getVisible() ? [{ url, bounds: child.getBounds() }] : []
    })
    const tabs = views.filter((view) => view.url.startsWith(part)).map((view) => view.bounds)
    return {
      wash: views.find((view) => view.url.includes('overlay=confirm-cover'))?.bounds,
      tabs,
      centres: tabs.map((box) => ({ x: content.x + box.x + box.width / 2, y: content.y + box.y + box.height / 2 }))
    }
  }, origin)
}

it('in a split window the wash lies over both panes, and neither page hears the display', async () => {
  const origin = await serveCountingPage()
  const { app, chrome } = await launchShell()
  try {
    await visit(app, chrome, `${origin}/a`)
    await chrome.click('#new-tab')
    await clickAddressBarRetrying(chrome, `${origin}/b`)
    expect((await waitForTab(chrome, { address: `${origin}/b` })).ok).toBe(true)
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('split.toggle') })
    expect(await waitFor(async () => (await layoutOf(app, origin)).tabs.length === 2)).toBe(true)
    const pages = [`${origin}/a`, `${origin}/b`].map((url) => app.windows().find((candidate) => candidate.url() === url))
    expect(pages.every((candidate) => candidate !== undefined)).toBe(true)

    await askConfirm(app, HIGH)
    await waitConfirm(app)
    expect(await waitFor(async () => (await layoutOf(app, origin)).wash !== undefined)).toBe(true)
    const { wash, tabs, centres } = await layoutOf(app, origin)
    const left = Math.min(...tabs.map((box) => box.x))
    const top = Math.min(...tabs.map((box) => box.y))
    const right = Math.max(...tabs.map((box) => box.x + box.width))
    const bottom = Math.max(...tabs.map((box) => box.y + box.height))
    expect(wash).toBeDefined()
    expect(wash?.x).toBeLessThanOrEqual(left)
    expect(wash?.y).toBeLessThanOrEqual(top)
    expect((wash?.x ?? 0) + (wash?.width ?? 0)).toBeGreaterThanOrEqual(right)
    expect((wash?.y ?? 0) + (wash?.height ?? 0)).toBeGreaterThanOrEqual(bottom)

    if (underVirtualDisplay()) {
      const before = await Promise.all(pages.map(async (candidate) => await heard(candidate as Page)))
      for (const centre of centres) useDisplayInputOn(centre)
      await delay(ABSENCE_SETTLE_MS)
      expect(await Promise.all(pages.map(async (candidate) => await heard(candidate as Page)))).toEqual(before)
    }
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

const LOOK = {
  by: 'Fixture provider',
  level: 4 as const,
  graded: { id: 'proven', label: 'Proven', tone: '#7c3aed', ink: { light: '#4c1d95', dark: '#ddd6fe' }, icon: undefined, note: undefined },
  added: { id: 'audited', label: 'Audited', tone: '#2563eb', ink: { light: '#1e3a8a', dark: '#bfdbfe' }, icon: undefined, note: undefined }
}

it('the asker\'s badge carries the marks of the provider that judged it, named after that provider', async () => {
  const origin = await serveCountingPage()
  const { app, chrome } = await launchShell()
  try {
    await visit(app, chrome, `${origin}/`)
    await askConfirm(app, { ...HIGH, asker: { kind: 'site', origin: 'https://fixture-site.eth', scoreLevel: 4, provider: 'Fixture provider', look: LOOK } })
    const sheet = await waitConfirm(app)
    const chip = sheet.locator('.cs-badge .web3-mark[data-look="audited"]')
    await chip.waitFor({ state: 'visible', timeout: 5_000 })
    expect(await chip.textContent()).toBe('Audited')
    expect(await chip.getAttribute('aria-label')).toBe('Audited, a mark from Fixture provider')
    // The graded mark is in the provider's word for Web3, and the badge and the plate say the browser's word for it too.
    const graded = sheet.locator('.cs-badge .web3-mark[data-look="proven"]')
    expect(await graded.textContent()).toBe('Proven')
    expect(await graded.getAttribute('title')).toBe('Proven (Web3), a mark from Fixture provider')
    expect(await graded.getAttribute('aria-label')).toBe('Proven (Web3), a mark from Fixture provider')
    expect(await sheet.locator('.cs-badge').getAttribute('aria-label')).toBe('Web3 Score level 4 (Web3), judged by Fixture provider (its mark: Proven)')
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

it('the sheet of a series of eight steps numbers and draws every step, shows the risk of the worst one whatever the spec said, keeps both buttons in the window, and signs only on a pair of presses', async () => {
  const origin = await serveCountingPage()
  const { app, chrome } = await launchShell()
  try {
    await visit(app, chrome, `${origin}/`)
    const eight = seriesSpec(Array.from({ length: 8 }, (_, at) => SERIES_STEPS[at % SERIES_STEPS.length] as (typeof SERIES_STEPS)[number]))
    await askConfirm(app, { ...eight, risk: 'low' })
    const sheet = await waitConfirm(app)
    const read = await readSeries(sheet)
    expect(read.steps.map((step) => step.number)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8'])
    expect(read.steps.map((step) => step.risk)).toEqual(['Medium risk', 'Medium risk', 'Low risk', 'Severe', 'Low risk', 'Low risk', 'Medium risk', 'Medium risk'])
    expect(read.totals.risk).toBe('Severe')
    expect(read.totals.rows).toContain('Steps: 8')
    expect(await seriesReach(sheet)).toEqual({ stepsScroll: true, totalsWhole: true, lastReachable: true, buttonsInPage: true })
    expect((await readConfirm(sheet)).confirm).toBe('Send all (press twice)')

    // One press of the pair signs nothing, and Reject answers reject.
    await pressConfirmOnce(sheet)
    await sheet.waitForSelector('.cs-confirm.pressed')
    await delay(ABSENCE_SETTLE_MS)
    expect(await confirmResults(app)).toEqual([])
    await pressReject(sheet)
    expect(await waitFor(async () => (await confirmResults(app)).length === 1)).toBe(true)
    expect(await confirmResults(app)).toEqual(['reject'])
    expect(await waitFor(async () => await confirmGone(app))).toBe(true)

    const second = await askConfirm(app, eight)
    const again = await waitConfirm(app)
    await pressConfirm(again)
    expect(await waitFor(async () => (await confirmResults(app)).length === 2)).toBe(true)
    expect(await confirmResults(app)).toEqual(['reject', 'confirm'])
    await finishConfirm(app, second)
    expect(await waitFor(async () => await confirmGone(app))).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)
