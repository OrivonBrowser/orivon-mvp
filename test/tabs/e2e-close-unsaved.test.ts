// Closing a tab, a window or the browser asks a page with unsaved work before it is lost, in the
// running shell. The presses are real: only a page the person pressed into is asked, and the
// answer is given on the question panel's own buttons.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { runCommand } from '../support/auth-support.js'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { html, launchShell, startServer, visitWithoutPage } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, tabIds, waitFor } from '../support/smoke-helpers.mjs'

const E2E_TIMEOUT_MS = 180_000
const servers: FixtureServer[] = []

afterAll(async () => {
  for (const server of servers) await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const page = (title: string, script = ''): string => `<!doctype html><title>${title}</title><body style="height:300px">${title}<script>${script}</script>`
const GUARD = "addEventListener('beforeunload', (e) => { e.preventDefault() })"

async function serve (): Promise<string> {
  const server = await startServer((request, response) => {
    const url = request.url ?? '/'
    if (url.startsWith('/editor')) return html(response, page('editor', GUARD))
    if (url.startsWith('/hung')) return html(response, page('hung', "addEventListener('beforeunload', () => { for (;;) {} })"))
    if (url.startsWith('/framed')) return html(response, `${page('framed')}<iframe src="/editor?frame" style="width:300px;height:100px"></iframe>`)
    html(response, page('plain', "addEventListener('beforeunload', () => {})"))
  })
  servers.push(server)
  return server.origin
}

/** The shell, with the driver kept from answering any page's dialog: Electron answers beforeunload itself. */
async function launch (options?: Parameters<typeof launchShell>[0]): ReturnType<typeof launchShell> {
  const shell = await launchShell(options)
  shell.app.on('window', (page) => { page.on('dialog', () => {}) })
  return shell
}

// The pages are driven from the main process, never through the driver's own page: on macOS it sometimes never attaches the
// page of a later tab (test/README.md, Known risk).
async function evaluateIn (app: ElectronApplication, url: string, code: string): Promise<unknown> {
  return await app.evaluate(async ({ webContents }, [target, script]) => {
    const wc = webContents.getAllWebContents().find((one) => one.getURL() === target)
    if (wc === undefined) throw new Error(`no page at ${target as string}`)
    return await wc.mainFrame.executeJavaScript(script as string) as unknown
  }, [url, code] as const)
}
/** A press at the point `at` (JavaScript read in the page) answers, as input the browser routes itself, into a frame too. */
async function pressAt (app: ElectronApplication, url: string, at = '({ x: 5, y: 5 })'): Promise<void> {
  const point = await evaluateIn(app, url, at) as { x: number, y: number }
  await app.evaluate(async ({ webContents }, [target, where]) => {
    const wc = webContents.getAllWebContents().find((one) => one.getURL() === target)
    if (wc === undefined) throw new Error(`no page at ${target}`)
    wc.debugger.attach()
    try {
      for (const type of ['mousePressed', 'mouseReleased']) await wc.debugger.sendCommand('Input.dispatchMouseEvent', { type, ...where, button: 'left', clickCount: 1 })
    } finally {
      wc.debugger.detach()
    }
  }, [url, point] as const)
}
const IN_FRAME = `(() => { const r = document.querySelector('iframe').getBoundingClientRect(); return { x: r.x + 40, y: r.y + 30 } })()`
const showing = async (app: ElectronApplication, url: string): Promise<boolean> => await waitFor(async () => await app.evaluate(({ webContents }, target) => webContents.getAllWebContents().some((one) => one.getURL() === target), url))

interface Shell { newTab: () => void, closeTab: (id: string) => void }
const newTab = async (chrome: Page): Promise<void> => {
  const before = (await tabIds(chrome)).length
  await chrome.evaluate(() => { (window as unknown as { orivonShell: Shell }).orivonShell.newTab() })
  expect(await waitFor(async () => (await tabIds(chrome)).length === before + 1)).toBe(true)
}
/** A new tab on `url`, pressed into unless told not to; answers its id. */
async function open (app: ElectronApplication, chrome: Page, url: string, press = true): Promise<{ id: string, url: string }> {
  await newTab(chrome)
  await visitWithoutPage(app, chrome, url)
  if (press) await pressAt(app, url)
  return { id: (await tabIds(chrome)).at(-1) as string, url }
}
const closeButton = async (chrome: Page, id: string): Promise<void> => { await chrome.click(`[data-id="${id}"] .close`) }
const gone = async (chrome: Page, id: string): Promise<boolean> => await waitFor(async () => !(await tabIds(chrome)).includes(id))
const inFront = async (chrome: Page): Promise<string | undefined> => await chrome.evaluate(() => (document.querySelector('.tab.active') as HTMLElement | null)?.dataset['id'])
const questionText = async (app: ElectronApplication): Promise<string> => (await readQuestion(await waitQuestion(app))).message
const answer = async (app: ElectronApplication, label: string): Promise<void> => {
  await waitQuestion(app)
  await answerQuestion(app, label)
  expect(await waitFor(async () => await questionGone(app))).toBe(true)
}
async function still (chrome: Page, id: string): Promise<boolean> {
  await delay(ABSENCE_SETTLE_MS)
  return (await tabIds(chrome)).includes(id)
}

it('[app:close-asks-before-losing-work] asks before closing a tab with unsaved work, and only then', async () => {
  const origin = await serve()
  const { app, chrome } = await launch()
  try {
    await stubNativeDialogs(app)
    // Nobody pressed into it: it closes, whatever its handler says.
    const untouched = await open(app, chrome, `${origin}/editor?untouched`, false)
    await closeButton(chrome, untouched.id)
    expect(await gone(chrome, untouched.id)).toBe(true)
    expect(await questionGone(app)).toBe(true)

    // A handler that does not object does not hold the tab.
    const plain = await open(app, chrome, `${origin}/plain`)
    await closeButton(chrome, plain.id)
    expect(await gone(chrome, plain.id)).toBe(true)
    expect(await questionGone(app)).toBe(true)

    // One that hangs is asked about, and does not outlast "Leave".
    const hung = await open(app, chrome, `${origin}/hung`)
    await closeButton(chrome, hung.id)
    await answer(app, 'Leave')
    expect(await gone(chrome, hung.id)).toBe(true)

    const editor = await open(app, chrome, `${origin}/editor`)
    const other = await open(app, chrome, `${origin}/plain?other`, false)
    expect(await inFront(chrome)).toBe(other.id)
    await closeButton(chrome, editor.id)
    expect(await questionText(app)).toBe('Leave this page?')
    expect(await inFront(chrome)).toBe(editor.id)
    await closeButton(chrome, editor.id) // A second press while it is open.
    await answer(app, 'Stay')
    await delay(ABSENCE_SETTLE_MS)
    expect(await questionGone(app)).toBe(true) // No second question was stacked.
    expect(await still(chrome, editor.id)).toBe(true)
    expect(await evaluateIn(app, editor.url, 'document.title')).toBe('editor')

    await closeButton(chrome, editor.id)
    await answer(app, 'Leave')
    expect(await gone(chrome, editor.id)).toBe(true)

    // The closed tab comes back with its address: it was written down while its page was still there.
    await runCommand(chrome, 'tab.reopen')
    expect(await showing(app, `${origin}/editor`)).toBe(true)

    // Work typed into a frame holds the tab too.
    const framed = await open(app, chrome, `${origin}/framed`, false)
    await pressAt(app, framed.url, IN_FRAME)
    await closeButton(chrome, framed.id)
    await answer(app, 'Leave')
    expect(await gone(chrome, framed.id)).toBe(true)

    expect(await noNativeDialogs(app)).toEqual([])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

it('closes the tabs that do not object and asks about each that does, one after another', async () => {
  const origin = await serve()
  const { app, chrome } = await launch()
  try {
    const first = (await tabIds(chrome))[0] as string
    const one = await open(app, chrome, `${origin}/editor?one`)
    const free = await open(app, chrome, `${origin}/plain`)
    const two = await open(app, chrome, `${origin}/editor?two`)
    await chrome.click(`[data-id="${first}"]`)
    await runCommand(chrome, 'tab.closeOthers')

    expect(await gone(chrome, free.id)).toBe(true)
    expect(await questionText(app)).toBe('Leave this page?')
    expect(await inFront(chrome)).toBe(one.id)
    await answer(app, 'Stay')
    expect(await waitFor(async () => await inFront(chrome) === two.id)).toBe(true)
    await answer(app, 'Leave')
    expect(await gone(chrome, two.id)).toBe(true)
    expect(await tabIds(chrome)).toEqual([first, one.id])
    await closeButton(chrome, one.id)
    await answer(app, 'Leave')
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

it('asks before the window or the browser closes, loses nothing on "Stay", and keeps the tabs for the next start', async () => {
  const origin = await serve()
  const { app, chrome } = await launch()
  let profile = ''
  try {
    profile = await app.evaluate(({ app }) => app.getPath('userData'))
    const free = await open(app, chrome, `${origin}/plain`)
    await evaluateIn(app, free.url, 'window.kept = true')
    const editor = await open(app, chrome, `${origin}/editor`)
    await chrome.click(`[data-id="${free.id}"]`)

    await runCommand(chrome, 'window.close')
    expect(await questionText(app)).toBe('Leave this page?')
    expect(await inFront(chrome)).toBe(editor.id)
    await answer(app, 'Stay')
    expect(await still(chrome, free.id)).toBe(true)
    expect(await evaluateIn(app, free.url, 'window.kept')).toBe(true)

    await runCommand(chrome, 'app.quit')
    await answer(app, 'Stay')
    expect(await still(chrome, editor.id)).toBe(true)
    expect(await evaluateIn(app, free.url, 'window.kept')).toBe(true)

    // Asked again, and this time let go: the process ends, with both tabs in the saved session.
    const ended = new Promise<void>((resolve) => { app.process().once('exit', () => { resolve() }) })
    await runCommand(chrome, 'app.quit')
    await waitQuestion(app)
    const session = join(profile, 'session.json')
    await answerQuestion(app, 'Leave').catch(() => {}) // The process may end under the press.
    await ended
    const saved = await readFile(session, 'utf8')
    expect(saved).toContain(`${origin}/plain`)
    expect(saved).toContain(`${origin}/editor`)
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

it.skipIf(process.platform === 'win32')('ends on a termination signal without asking', async () => {
  const origin = await serve()
  const { app, chrome } = await launch()
  try {
    await open(app, chrome, `${origin}/editor`)
    const ended = new Promise<void>((resolve) => { app.process().once('exit', () => { resolve() }) })
    app.process().kill('SIGTERM')
    expect(await Promise.race([ended.then(() => true), delay(20_000).then(() => false)])).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

/** A top page and a frame served as another site, which runs in a process of its own. */
async function serveFramed (topScript: string, frameScript: string): Promise<string> {
  const inner = await startServer((_request, response) => { html(response, `<!doctype html><title>frame</title><body><input id="i" style="width:200px;height:60px"><script>${frameScript}</script>`) })
  const elsewhere = inner.origin.replace('127.0.0.1', 'localhost')
  const outer = await startServer((_request, response) => { html(response, `${page('outer', topScript)}<iframe src="${elsewhere}/" style="width:300px;height:120px"></iframe>`) })
  servers.push(inner, outer)
  return `${outer.origin}/`
}

/** Presses into the frame's field, as input the browser routes itself; true when the field took the focus. */
async function pressInFrame (app: ElectronApplication, url: string): Promise<boolean> {
  return await app.evaluate(async ({ webContents }, target) => {
    const wc = webContents.getAllWebContents().find((one) => one.getURL() === target)
    const frame = wc?.mainFrame.framesInSubtree[1]
    if (wc === undefined || frame === undefined) throw new Error('no frame at the page')
    const at = await wc.executeJavaScript(`(() => { const r = document.querySelector('iframe').getBoundingClientRect(); return { x: r.x + 40, y: r.y + 30 } })()`) as { x: number, y: number }
    wc.debugger.attach()
    try {
      for (const type of ['mousePressed', 'mouseReleased']) await wc.debugger.sendCommand('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
    } finally {
      wc.debugger.detach()
    }
    await new Promise((resolve) => { setTimeout(resolve, 500) })
    return await frame.executeJavaScript(`document.activeElement.id === 'i'`) as boolean
  }, url)
}

it('[app:close-asks-before-losing-work] counts a press inside a frame from another site, for the page and for the frame', async () => {
  // The frame is served as `localhost`, another site than the page's 127.0.0.1, so it gets a process of its own.
  const { app, chrome } = await launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'] })
  try {
    await stubNativeDialogs(app)
    // Keys typed there with no press count too (`before-input-event`), which only a real keyboard can show.
    const cases = [
      ['the top page objecting', await serveFramed(GUARD, '')],
      ['the frame objecting', await serveFramed('', GUARD)]
    ] as const
    for (const [name, url] of cases) {
      const tab = await open(app, chrome, url, false)
      // The frame is a document of its own process: wait until it has drawn its field.
      expect(await waitFor(async () => await app.evaluate(async ({ webContents }, target) => {
        const frame = webContents.getAllWebContents().find((one) => one.getURL() === target)?.mainFrame.framesInSubtree[1]
        return await frame?.executeJavaScript(`document.getElementById('i') !== null && document.readyState === 'complete'`) === true
      }, url)), name).toBe(true)
      // A frame just drawn may not be hit yet (seen on Windows): pressed until its field has the focus.
      expect(await waitFor(async () => await pressInFrame(app, url)), name).toBe(true)
      await closeButton(chrome, tab.id)
      expect(await questionText(app), name).toBe('Leave this page?')
      await answer(app, 'Leave')
      expect(await gone(chrome, tab.id), name).toBe(true)
    }
    // And one nobody touched closes, frame handler and all.
    const untouched = await open(app, chrome, await serveFramed(GUARD, GUARD), false)
    await closeButton(chrome, untouched.id)
    expect(await gone(chrome, untouched.id)).toBe(true)
    expect(await questionGone(app)).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

it('asks one question when the window closes over a navigation\'s own, and can be asked again after "Stay" without the page gathering handlers', async () => {
  const origin = await serve()
  const { app, chrome } = await launch()
  try {
    await stubNativeDialogs(app)
    const editor = await open(app, chrome, `${origin}/editor`)
    await evaluateIn(app, editor.url, "setTimeout(() => { location.href = '/plain' })")
    expect(await questionText(app)).toBe('Leave this page?')
    await runCommand(chrome, 'window.close')
    await answer(app, 'Stay')
    await delay(ABSENCE_SETTLE_MS)
    expect(await questionGone(app)).toBe(true)
    expect(await still(chrome, editor.id)).toBe(true)

    for (let i = 0; i < 50; i++) {
      await runCommand(chrome, 'window.close')
      expect(await questionText(app)).toBe('Leave this page?')
      await answer(app, 'Stay')
    }
    const handlers = await app.evaluate(async ({ webContents }, url) => {
      const wc = webContents.getAllWebContents().find((one) => one.getURL() === url)
      if (wc === undefined) return -1
      wc.debugger.attach()
      try {
        const reply = await wc.debugger.sendCommand('Runtime.evaluate', { expression: '(getEventListeners(window).beforeunload ?? []).length', includeCommandLineAPI: true, returnByValue: true }) as { result: { value: number } }
        return reply.result.value
      } finally {
        wc.debugger.detach()
      }
    }, editor.url)
    expect(handlers).toBe(1) // The page's own; nothing Orivon added stays behind.
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

it('asks a page that is still loading, as it asks one that has loaded', async () => {
  const server = await startServer((request, response) => {
    // The picture never comes, so the page never finishes loading.
    if ((request.url ?? '').startsWith('/never')) return
    html(response, `${page('loading', GUARD)}<img src="/never">`)
  })
  servers.push(server)
  const { app, chrome } = await launch()
  try {
    await stubNativeDialogs(app)
    await newTab(chrome)
    await clickAddressBarRetrying(chrome, `${server.origin}/`)
    const url = `${server.origin}/`
    expect(await showing(app, url)).toBe(true)
    expect(await waitFor(async () => await evaluateIn(app, url, "document.querySelector('img') !== null") === true)).toBe(true)
    await pressAt(app, url)
    const id = (await tabIds(chrome)).at(-1) as string
    await closeButton(chrome, id)
    expect(await questionText(app)).toBe('Leave this page?')
    await answer(app, 'Leave')
    expect(await gone(chrome, id)).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)
