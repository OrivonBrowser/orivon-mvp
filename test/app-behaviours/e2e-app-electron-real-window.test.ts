// An Electron app's second window, through the shim in a real tab: made during a click it is a window of the system,
// after the browser's question, whose page talks to main through the preload; refused it is painted in the tab; kept
// by the app's `close` handler it comes back painted; and the tab's reload closes it. Its menu bar, popup and
// message box are drawn in it, and a page there that goes to another site stays.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-electron-real-window.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Manifest } from '../../src/contracts/index.js'
import { serveApp } from '../node-runtime/pinned-app.js'
import { bindingOf, keyCodeOf, modifiersOf } from '../support/key-bindings.js'
import { closeElectron, assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { answerAndRead, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { builtElectronApp } from './electron-app-support.js'

const ORIGIN = 'https://electron-window-e2e.orivon.test'
const TITLE = 'electron window fixture'
const CHILD = `${ORIGIN}/child.html`
const FRAME = 'iframe[data-orivon-electron-window]'

let shell: ElectronApplication
let chrome: Page
let view: Page
let server: Server
let elsewhere: string

beforeAll(async () => {
  server = createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>elsewhere</title>') })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  elsewhere = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`
  const launched = await launchShell({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  shell = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(shell)
  const manifest: Manifest = { orivonApiVersion: 0, id: 'app.orivon.electron-window-e2e', name: TITLE, version: '1.0.0', entry: 'index.html', assets: ['boot.js', 'runtime.js', 'main.js', 'preload.js', 'child.html'], capabilities: { fs: { quotaBytes: 1024 * 1024 } } }
  const files = await builtElectronApp('electron-window-entry.ts', TITLE, { preload: 'electron-window-preload.ts', pages: { 'child.html': 'child window' } })
  expect(await serveApp(shell, ORIGIN, manifest, 'fs', files)).toEqual({ granted: true, registered: true })
  view = await visit(shell, chrome, `${ORIGIN}/`)
  // The driver is kept from answering a page's own dialog, so the shell's question is the one that asks.
  shell.context().on('dialog', () => {})
  await view.waitForFunction(() => 'el' in window)
}, 180_000)

afterAll(async () => {
  if (shell !== undefined) {
    expect(await noNativeDialogs(shell)).toEqual([])
    await closeElectron(shell)
  }
  await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() })
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

const windowCount = async (): Promise<number> => await shell.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length)
const childPage = (): Page | undefined => shell.windows().find((page) => page.url().startsWith(CHILD) && !page.isClosed())
const el = async <T>(name: string): Promise<T> => await view.evaluate((call) => (window as unknown as { el: Record<string, () => unknown> }).el[call]?.(), name) as T
const log = async (): Promise<string[]> => await el<string[]>('log')
const state = async (): Promise<{ visible: boolean, destroyed: boolean, size: number[] }> => await el('state')
const painted = async (): Promise<number> => await view.locator(FRAME).count()
/** The system's close button of the window that holds the app's second page. */
const personCloses = async (): Promise<void> => {
  await shell.evaluate(({ BaseWindow }) => { BaseWindow.getAllWindows().find((win) => win.getTitle().startsWith('child window - '))?.close() })
}

/** Presses the app's button and answers the browser's question with `answer`. */
async function openWindow (answer: 'Open' | 'Refuse'): Promise<void> {
  await view.click('#open')
  await waitQuestion(shell)
  expect((await answerAndRead(shell, answer)).message).toBe('This Web3site wants to open a page in a new Window')
}

/** Waits for the window's page and asks main through its preload. */
async function talks (page: Page, text: string): Promise<void> {
  await page.waitForFunction(() => 'api' in window)
  expect(await page.evaluate(async (said) => await (window as any).api.ping(said), text)).toBe(`main heard ${text}`)
  expect(await waitFor(async () => (await page.evaluate(() => (window as any).api.heard() as string[])).includes(`pushed ${text}`))).toBe(true)
}

it('[app:electron-second-window-is-a-window] a second BrowserWindow made at a click asks, and Open makes a window whose page talks to main through the preload', async () => {
  const before = await windowCount()
  await openWindow('Open')
  expect(await waitFor(async () => await windowCount() === before + 1), 'a window opened').toBe(true)
  expect(await waitFor(() => childPage() !== undefined), 'its page loaded there').toBe(true)
  const child = childPage() as Page
  await talks(child, 'from the window')
  expect((await log()).some((line) => line === 'ping from the window from window 2')).toBe(true)
  expect(await waitFor(async () => (await log()).includes('finished'))).toBe(true)
  expect(await painted(), 'nothing is painted in the tab').toBe(0)
  const size = (await state()).size
  expect(Math.abs((size[0] ?? 0) - 500)).toBeLessThanOrEqual(2)
  expect((await state()).visible).toBe(true)
  await el('resize')
  expect(await waitFor(async () => Math.abs(((await state()).size[0] ?? 0) - 600) <= 2), 'setSize resizes the window').toBe(true)
}, QA_TEST_TIMEOUT_MS)

/** The middle of what reads `label` in `page`, or in a closed shadow root of it: the shim draws its boxes and menus in one. */
async function placeOf (page: Page, label: string): Promise<{ x: number, y: number } | undefined> {
  const cdp = await page.context().newCDPSession(page)
  try {
    interface Node { nodeType: number, nodeValue: string, backendNodeId: number, children?: Node[], shadowRoots?: Node[] }
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true }) as unknown as { root: Node }
    const stack: Node[] = [root]
    while (stack.length > 0) {
      const node = stack.pop() as Node
      if (node.children?.some((each) => each.nodeType === 3 && each.nodeValue.trim() === label) === true) {
        const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: node.backendNodeId }).catch(() => ({ model: undefined }))
        const quad = model?.content
        if (quad !== undefined) return { x: ((quad[0] ?? 0) + (quad[4] ?? 0)) / 2, y: ((quad[1] ?? 0) + (quad[5] ?? 0)) / 2 }
      }
      stack.push(...node.children ?? [], ...node.shadowRoots ?? [])
    }
    return undefined
  } finally {
    await cdp.detach()
  }
}

async function press (page: Page, label: string): Promise<void> {
  expect(await waitFor(async () => await placeOf(page, label) !== undefined), `'${label}' is drawn`).toBe(true)
  const at = await placeOf(page, label) as { x: number, y: number }
  await page.mouse.click(at.x, at.y)
}

const logs = async (line: string): Promise<boolean> => await waitFor(async () => (await log()).includes(line))

it('[app:electron-second-window-draws-its-menu-and-boxes] the menu bar, an accelerator, a popup, a message box and a picture work in the window', async () => {
  const child = childPage() as Page
  await el('menu')
  await child.bringToFront()
  await child.keyboard.press('F10')
  await press(child, 'File')
  await press(child, 'Stamp')
  expect(await logs('stamp from window 2'), 'the bar\'s item ran with the window').toBe(true)
  const stamps = async (): Promise<number> => (await log()).filter((line) => line === 'stamp from window 2').length
  await child.keyboard.press('Control+J')
  expect(await waitFor(async () => await stamps() === 2), 'the accelerator ran').toBe(true)
  await el('popup')
  await press(child, 'Popped')
  expect(await logs('popped from window 2')).toBe(true)
  await el('box')
  await press(child, 'No')
  expect(await logs('box 1')).toBe(true)
  expect(await el('picture')).toMatchObject({ width: expect.any(Number), height: expect.any(Number) })
  expect((await el<{ width: number }>('picture')).width).toBeGreaterThan(0)
}, QA_TEST_TIMEOUT_MS)

it('[app:electron-second-window-kept-comes-back] a close the app prevents and hides brings the page back into the tab, painted at show()', async () => {
  const before = await windowCount()
  await el('hides')
  await personCloses()
  expect(await waitFor(async () => await windowCount() === before - 1), 'the window is gone, with no question').toBe(true)
  expect(await waitFor(async () => (await log()).includes('close') && await painted() === 1), 'its page is in the tab').toBe(true)
  expect(await state()).toMatchObject({ destroyed: false, visible: false })
  await el('show')
  expect((await state()).visible).toBe(true)
  const frame = view.frames().find((each) => each.url().startsWith(CHILD))
  expect(frame).toBeDefined()
  await (frame as NonNullable<typeof frame>).waitForFunction(() => 'api' in window)
  expect(await (frame as NonNullable<typeof frame>).evaluate(async () => await (window as any).api.ping('back'))).toBe('main heard back')
  // A handler that keeps a window keeps the tab from being left too.
  await el('release')
}, QA_TEST_TIMEOUT_MS)

it('[app:electron-second-window-refused-is-painted] Refuse paints the window in the tab and the app is not asked again', async () => {
  // The page kept in the tab stays there for this site; this test asks about one that was never kept.
  await view.evaluate(() => { localStorage.removeItem('orivon-partition/painted-windows') })
  await view.reload()
  await view.waitForFunction(() => 'el' in window)
  const before = await windowCount()
  await openWindow('Refuse')
  expect(await waitFor(async () => await painted() === 1), 'painted').toBe(true)
  expect(await waitFor(async () => (await log()).includes('finished')), 'the load went on').toBe(true)
  await view.click('#open')
  expect(await waitFor(async () => await painted() === 2), 'painted at once, no question').toBe(true)
  expect(await windowCount()).toBe(before)
}, QA_TEST_TIMEOUT_MS)

it('[app:electron-second-window-closes-with-the-tab] reloading the tab closes the window', async () => {
  await view.reload()
  await view.waitForFunction(() => 'el' in window)
  const before = await windowCount()
  await openWindow('Open')
  expect(await waitFor(() => childPage() !== undefined)).toBe(true)
  await talks(childPage() as Page, 'before the reload')
  await view.reload()
  expect(await waitFor(async () => await windowCount() === before), 'closed').toBe(true)
  await view.waitForFunction(() => 'el' in window)

  // The page's own `window.open` of an app page is a window of the app, and its handle is the window.
  await view.evaluate(() => {
    const button = document.createElement('button')
    button.id = 'pop'
    button.textContent = 'Pop out'
    button.addEventListener('click', () => { (window as any).popped = window.open('child.html', '_blank', 'width=420,height=320') })
    document.body.appendChild(button)
  })
  await view.click('#pop')
  await waitQuestion(shell)
  await answerAndRead(shell, 'Open')
  expect(await waitFor(() => childPage() !== undefined)).toBe(true)
  await talks(childPage() as Page, 'from the page\'s window')
  expect(await view.evaluate(() => (window as any).popped.document.title)).toBe('child window')
  await view.evaluate(() => { (window as any).popped.close() })
  expect(await waitFor(async () => await windowCount() === before), 'window.close() closes it').toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:electron-second-window-leaves-for-another-site] a page there that goes to another site stays in its window, and main hears it', async () => {
  await view.reload()
  await view.waitForFunction(() => 'el' in window)
  // The test before the last keeps nothing; a page kept in the tab would not be asked about.
  await view.evaluate(() => { localStorage.removeItem('orivon-partition/painted-windows') })
  const before = await windowCount()
  await openWindow('Open')
  expect(await logs('finished')).toBe(true)
  const child = childPage() as Page
  const heard = async (): Promise<number> => (await log()).filter((line) => line === 'navigated').length
  const at = await heard()
  await child.evaluate((to) => { location.href = to }, elsewhere)
  expect(await waitFor(async () => await heard() === at + 1), 'did-navigate fired').toBe(true)
  expect(await windowCount()).toBe(before + 1)
  expect(await state()).toMatchObject({ destroyed: false })
  await view.reload()
  expect(await waitFor(async () => await windowCount() === before), 'the tab still closes it').toBe(true)
}, QA_TEST_TIMEOUT_MS)

let tabs = 0
/**
 * A fresh app in a new tab with its window open, a page never kept painted: the browser lets one tab open five windows
 * a minute. The reload first closes the window the tab before still had.
 */
async function freshWindow (before: (() => Promise<void>) | undefined = undefined): Promise<Page> {
  await view.reload()
  await view.waitForFunction(() => 'el' in window)
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { newTab: () => void } }).orivonShell.newTab() })
  view = await visit(shell, chrome, `${ORIGIN}/?tab=${String(++tabs)}`)
  await view.waitForFunction(() => 'el' in window)
  await view.evaluate(() => { localStorage.removeItem('orivon-partition/painted-windows') })
  await before?.()
  const count = await windowCount()
  await openWindow('Open')
  expect(await waitFor(async () => await windowCount() === count + 1 && childPage() !== undefined)).toBe(true)
  const child = childPage() as Page
  await child.waitForFunction(() => 'api' in window)
  return child
}

/** Types into a field of the window's page, as a person does: the browser asks only about a page that was used. */
async function types (child: Page, text: string): Promise<void> {
  await child.evaluate(() => {
    const field = document.createElement('input')
    field.id = 'field'
    field.style.cssText = 'position:fixed;left:40px;top:120px'
    document.body.appendChild(field)
  })
  await child.click('#field')
  await child.keyboard.type(text)
}
const typed = async (child: Page): Promise<string | undefined> => await child.evaluate(() => (document.querySelector('#field') as HTMLInputElement | null)?.value)
const said = async (line: string): Promise<number> => (await log()).filter((each) => each === line).length

it('[app:electron-second-window-asks-before-it-closes] a close the app only prevents has the browser ask: Stay keeps the window and the text, Leave closes it', async () => {
  const child = await freshWindow()
  const before = await windowCount()
  await el('keep')
  await types(child, 'unsaved')
  await personCloses()
  expect((await answerAndRead(shell, 'Stay')).message).toBe('Leave this page?')
  expect([await windowCount(), await typed(child), await said('close'), await state()]).toMatchObject([before, 'unsaved', 1, { destroyed: false }])
  await child.click('#field')
  await personCloses()
  await answerAndRead(shell, 'Leave')
  expect(await waitFor(async () => await windowCount() === before - 1), 'closed').toBe(true)
  expect(await logs('closed')).toBe(true)
  expect([await said('close'), await painted(), (await state()).destroyed]).toEqual([2, 0, true])
}, QA_TEST_TIMEOUT_MS)

it('[app:electron-second-window-with-no-listener-closes-at-once] a window nothing listens to closes with no question, though something was typed', async () => {
  const child = await freshWindow(async () => { await el('bare') })
  const before = await windowCount()
  await types(child, 'unsaved')
  await personCloses()
  expect(await waitFor(async () => await windowCount() === before - 1), 'closed').toBe(true)
  expect(await logs('closed')).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:electron-second-window-reload-is-no-close] the page\'s reload says no close; the browser\'s own, which a page cannot tell from a close, asks first', async () => {
  const child = await freshWindow()
  const before = await windowCount()
  await el('keep')
  await types(child, 'gone at the reload')
  await child.evaluate(() => { location.reload() })
  expect(await waitFor(async () => await typed(child).catch(() => 'loading') === undefined), 'reloaded').toBe(true)
  await child.waitForFunction(() => 'api' in window)
  expect([await said('close'), await windowCount()]).toEqual([0, before])

  await types(child, 'kept')
  await shell.evaluate(({ webContents }, { url, keyCode, modifiers }) => {
    const contents = webContents.getAllWebContents().find((each) => each.getURL() === url)
    for (const type of ['keyDown', 'keyUp'] as const) contents?.sendInputEvent({ type, keyCode, modifiers })
  }, { url: CHILD, keyCode: keyCodeOf(bindingOf('nav.reload')), modifiers: modifiersOf(bindingOf('nav.reload')) })
  expect((await answerAndRead(shell, 'Stay')).message).toBe('Leave this page?')
  expect([await said('close'), await windowCount(), await typed(child)]).toEqual([1, before, 'kept'])
  await el('release')
}, QA_TEST_TIMEOUT_MS)

it('[app:electron-second-window-destroy-closes] destroy() closes a window whose page refuses beforeunload', async () => {
  const child = await freshWindow()
  const before = await windowCount()
  await child.evaluate(() => { window.onbeforeunload = () => 'stay' })
  await types(child, 'unsaved')
  await el('destroy')
  expect(await waitFor(async () => await windowCount() === before - 1), 'closed with no question').toBe(true)
}, QA_TEST_TIMEOUT_MS)
