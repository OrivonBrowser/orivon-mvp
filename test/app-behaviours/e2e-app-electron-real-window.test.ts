// An Electron app's second window, through the shim in a real tab: made during a click it is a window of the system,
// after the browser's question, whose page talks to main through the preload; refused it is painted in the tab; kept
// by the app's `close` handler it comes back painted; and the tab's reload closes it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-electron-real-window.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Manifest } from '../../src/contracts/index.js'
import { serveApp } from '../node-runtime/pinned-app.js'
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

beforeAll(async () => {
  const launched = await launchShell({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  shell = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(shell)
  const manifest: Manifest = { orivonApiVersion: 0, id: 'app.orivon.electron-window-e2e', name: TITLE, version: '1.0.0', entry: 'index.html', assets: ['boot.js', 'runtime.js', 'main.js', 'preload.js', 'child.html'], capabilities: { fs: { quotaBytes: 1024 * 1024 } } }
  const files = await builtElectronApp('electron-window-entry.ts', TITLE, { preload: 'electron-window-preload.ts', pages: { 'child.html': 'child window' } })
  expect(await serveApp(shell, ORIGIN, manifest, 'fs', files)).toEqual({ granted: true, registered: true })
  view = await visit(shell, chrome, `${ORIGIN}/`)
  await view.waitForFunction(() => 'el' in window)
}, 180_000)

afterAll(async () => {
  if (shell !== undefined) {
    expect(await noNativeDialogs(shell)).toEqual([])
    await closeElectron(shell)
  }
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

it('[app:electron-second-window-kept-comes-back] a close the app prevents brings the page back into the tab, painted at show()', async () => {
  const before = await windowCount()
  await el('keep')
  await personCloses()
  expect(await waitFor(async () => await windowCount() === before - 1), 'the window is gone').toBe(true)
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
