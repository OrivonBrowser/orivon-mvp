// An Electron app that changes nothing, through the shim in a real tab: a notification, a clipboard read, a badge, a
// progress bar and the developer tools.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-electron-desktop-permissions.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Manifest } from '../../src/contracts/index.js'
import { serveApp } from '../node-runtime/pinned-app.js'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { answerQuestion, readQuestion, waitQuestion } from '../support/question-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { delay, popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { startAppServer, type AppServer } from './app-behaviour-support.js'
import { builtElectronApp, placeOf, pressDrawn } from './electron-app-support.js'

const ORIGIN = 'https://electron-desktop-e2e.orivon.test'
const TITLE = 'electron desktop fixture'

/** A website in a second tab, which copies on the clipboard what the app then reads. */
const OTHER_PAGE = '<!doctype html><title>elsewhere</title><body><button id="plain">plain</button><button id="rich">rich</button><script src="/copy.js"></script></body>'
const OTHER_SCRIPT = `
document.getElementById('plain').onclick = () => { navigator.clipboard.writeText('copied elsewhere').then(() => { document.title = 'copied plain' }) }
document.getElementById('rich').onclick = async () => {
  const canvas = new OffscreenCanvas(3, 2)
  canvas.getContext('2d').fillRect(0, 0, 3, 2)
  const image = await canvas.convertToBlob({ type: 'image/png' })
  await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob(['rich text'], { type: 'text/plain' }), 'text/html': new Blob(['<b>rich</b>'], { type: 'text/html' }), 'image/png': image })])
  document.title = 'copied rich'
}`

let app: ElectronApplication
let chrome: Page
let view: Page
let other: AppServer

beforeAll(async () => {
  other = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: OTHER_PAGE }, '/copy.js': { type: 'text/javascript', body: OTHER_SCRIPT } })
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
  const manifest: Manifest = { orivonApiVersion: 0, id: 'app.orivon.electron-desktop-e2e', name: TITLE, version: '1.0.0', entry: 'index.html', assets: ['boot.js', 'runtime.js', 'main.js'], capabilities: { fs: { quotaBytes: 1024 * 1024 } } }
  expect(await serveApp(app, ORIGIN, manifest, 'fs', await builtElectronApp('electron-desktop-entry.ts', TITLE))).toEqual({ granted: true, registered: true })
  view = await navigateToFixture(app, `${ORIGIN}/`, TITLE)
  await waitForPageGlobal(view, 'el')
}, 180_000)

afterAll(async () => {
  await closeElectronApp(app)
  await other.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

const el = async (name: string, ...args: unknown[]): Promise<unknown> =>
  await view.evaluate(async ([call, values]) => await (window as unknown as { el: Record<string, (...a: unknown[]) => unknown> }).el[call as string]?.(...(values as unknown[])), [name, args] as const)

const promptShown = async (): Promise<boolean> => await popoverShown(app, 'overlay=site-prompt')

/** Waits for the browser's question under the address bar, answers it, and returns what it asked. */
async function allowPrompt (): Promise<string[]> {
  expect(await waitFor(async () => await promptShown()), 'the browser asks').toBe(true)
  const prompt = app.windows().filter((page) => page.url().includes('overlay=site-prompt') && !page.isClosed()).at(-1) as Page
  await prompt.waitForSelector('.site-prompt:not(.arming)')
  const lines = [...await prompt.locator('.origin').allTextContents(), ...await prompt.locator('.sp-text').allTextContents()]
  await prompt.click('.btn-row .btn:text-is("Allow")')
  expect(await waitFor(async () => !await promptShown())).toBe(true)
  return lines
}

const answered = async (id: string): Promise<unknown> => {
  expect(await waitFor(async () => await el('answer', id) !== undefined), `the button '${id}' answered`).toBe(true)
  return await el('answer', id)
}

/** Records what the shim hands the browser's own Notification, once for the page. */
const recordNative = async (): Promise<void> => {
  await view.evaluate(() => {
    const page = window as unknown as { Notification: typeof Notification, __native?: string[] }
    if (page.__native !== undefined) return
    page.__native = []
    page.Notification = class extends page.Notification { constructor (title: string, options?: NotificationOptions) { super(title, options); page.__native?.push(title) } }
  })
}
const native = async (): Promise<string[]> => await view.evaluate(() => (window as unknown as { __native: string[] }).__native)

it('[app:electron-notification-asks-once-and-shows-a-card-meanwhile] the first show() draws a card and asks, a second shows a card and asks nothing more', async () => {
  await recordNative()
  expect(await el('supported')).toBe(true)
  expect(await promptShown()).toBe(false)
  await el('notify', 'first note')
  await el('notify', 'second note')
  expect(await waitFor(async () => await placeOf(view, 'first note') !== undefined && await placeOf(view, 'second note') !== undefined), 'two cards are drawn').toBe(true)
  expect(await allowPrompt()).toEqual([ORIGIN, 'wants to show notifications'])
  await delay(500)
  expect(await promptShown(), 'the person is asked once').toBe(false)
  expect(await native()).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:electron-notification-is-the-browsers-once-allowed] once the person has allowed the site, show() hands the notification to the browser and draws no card', async () => {
  await recordNative()
  // Asked here by the page itself when the test above did not get the question; an answer already given resolves at once.
  const asked = view.evaluate(async () => await Notification.requestPermission())
  await delay(500)
  if (await promptShown()) await allowPrompt()
  expect(await asked).toBe('granted')
  await el('notify', 'third note')
  await expect.poll(native).toContain('third note')
  expect(await placeOf(view, 'third note'), 'no card for the one the browser shows').toBeUndefined()
  expect((await el('events') as string[]).filter((event) => event.startsWith('failed:'))).toEqual([])
}, QA_TEST_TIMEOUT_MS)

const tabs = async (): Promise<number> => await chrome.evaluate(() => document.querySelectorAll('.tab').length)
const selectTab = async (index: number): Promise<void> => { await chrome.locator('.tab').nth(index).click() }

/** Presses `id` in the website of the second tab and waits for its copy, then comes back to the app's tab. */
async function copyElsewhere (id: 'plain' | 'rich'): Promise<void> {
  await selectTab(1)
  const page = app.windows().find((candidate) => candidate.url() === `${other.origin}/`) as Page
  await page.click(`#${id}`)
  expect(await waitFor(async () => await page.title() === `copied ${id}`)).toBe(true)
  await selectTab(0)
  expect(await waitFor(async () => await view.evaluate(() => document.hasFocus()))).toBe(true)
}

it('[app:electron-clipboard-reads-another-copy-after-allow] after a click and Allow, readText answers what another page copied, and so do the other reads', async () => {
  await chrome.click('#new-tab')
  await visit(app, chrome, `${other.origin}/`)
  expect(await tabs()).toBe(2)
  await copyElsewhere('plain')

  await view.click('#text')
  await answered('text')
  expect(await allowPrompt()).toEqual([ORIGIN, 'wants to see text and images you copied'])
  await expect.poll(async () => await el('readText')).toBe('copied elsewhere')
  expect(await promptShown()).toBe(false)

  await copyElsewhere('rich')
  // The app's own `focus` handler reads what was copied while it was away.
  await expect.poll(async () => (await el('atFocus') as string[]).at(-1)).toBe('rich text')
  await el('readAll') // the first read after another copy
  await delay(1000)
  const later = await el('readAll')
  expect(await promptShown()).toBe(false)
  expect(later).toEqual({ text: 'rich text', html: expect.stringContaining('<b>rich</b>'), image: '3x2', formats: ['image/png', 'text/html', 'text/plain'], items: ['image/png', 'text/html', 'text/plain'], has: true })
}, QA_TEST_TIMEOUT_MS)

it('[app:electron-notification-with-buttons-reaches-another-tab] with the person on another tab, a notification with buttons is the browser\'s own and a card, one notification', async () => {
  await recordNative()
  await selectTab(1)
  expect(await waitFor(async () => await view.evaluate(() => document.visibilityState === 'hidden' || !document.hasFocus()))).toBe(true)
  await el('notify', 'call from Ada', ['Answer'])
  await expect.poll(native).toContain('call from Ada')
  await selectTab(0)
  expect(await waitFor(async () => await placeOf(view, 'Answer') !== undefined), 'the card with the button waits for the person').toBe(true)
  expect((await el('events') as string[]).filter((event) => event.endsWith(':call from Ada'))).toEqual(['show:call from Ada'])
}, QA_TEST_TIMEOUT_MS)

interface Marks { width: string | null, busy: boolean, count: string | null }
const marksOnTab = async (): Promise<Marks> => await chrome.evaluate(() => {
  const tab = document.querySelector('.tab.active') as HTMLElement
  return { width: tab.querySelector<HTMLElement>('.tab-progress > span')?.style.width ?? null, busy: tab.querySelector('.tab-progress.busy') !== null, count: tab.querySelector('.tab-count')?.textContent ?? null }
})

it('[app:electron-badge-and-progress-mark-the-tab] app.setBadgeCount and win.setProgressBar draw a count and a line on the tab, and take them away', async () => {
  await app.evaluate(({ app: electronApp, BaseWindow }) => {
    const seen: { progress: number[], badge: number[] } = { progress: [], badge: [] }
    ;(globalThis as unknown as { __taskbar: typeof seen }).__taskbar = seen
    BaseWindow.prototype.setProgressBar = function (value: number) { seen.progress.push(value) }
    electronApp.setBadgeCount = ((count?: number) => { seen.badge.push(count ?? -1); return true }) as typeof electronApp.setBadgeCount
    // Windows has no count on the taskbar: the shell lays a picture over the entry and names the count.
    BaseWindow.prototype.setOverlayIcon = function (_icon: unknown, description: string) { seen.badge.push(Number.parseInt(description, 10)) }
  })
  const taskbar = async (): Promise<{ progress: number[], badge: number[] }> => await app.evaluate(() => (globalThis as unknown as { __taskbar: { progress: number[], badge: number[] } }).__taskbar)
  expect(await el('mark')).toEqual({ badge: true, progress: true, count: 3 })
  await expect.poll(marksOnTab).toEqual({ width: '50%', busy: false, count: '3' })
  await expect.poll(async () => (await taskbar()).progress.at(-1)).toBe(0.5)
  await expect.poll(async () => (await taskbar()).badge.at(-1)).toBe(3)
  await el('busy')
  await expect.poll(async () => (await marksOnTab()).busy).toBe(true)
  await el('unmark')
  await expect.poll(marksOnTab).toEqual({ width: null, busy: false, count: null })
}, QA_TEST_TIMEOUT_MS)

const toolsOpen = async (): Promise<boolean> => await app.evaluate(({ webContents }, origin) =>
  webContents.getAllWebContents().some((wc) => wc.getURL().startsWith(origin) && wc.isDevToolsOpened()), ORIGIN)
// Closing one page's tools destroys their own page, which may come later in the list.
const closeTools = async (): Promise<void> => {
  await app.evaluate(({ webContents }, origin) => { for (const wc of webContents.getAllWebContents()) if (!wc.isDestroyed() && wc.getURL().startsWith(origin)) wc.closeDevTools() }, ORIGIN)
  await expect.poll(toolsOpen).toBe(false)
}

/** Answers the browser's question before developer tools open on an app, returning what it said. */
async function allowTools (): Promise<string> {
  const question = await readQuestion(await waitQuestion(app))
  await answerQuestion(app, 'Open developer tools')
  await expect.poll(toolsOpen).toBe(true)
  return question.message
}

it('[app:electron-toggle-dev-tools-opens-the-browsers] the menu item with the role toggleDevTools and webContents.openDevTools and toggleDevTools open the browser\'s developer tools from a click', async () => {
  expect(await toolsOpen()).toBe(false)
  // The bar slides away by itself; the pointer at the top edge brings it back, as the shim's full-size page has it.
  await view.mouse.move(400, 200)
  await view.mouse.move(400, 1)
  await delay(800) // the bar is sliding in
  await pressDrawn(view, 'Look')
  await delay(500)
  await pressDrawn(view, 'Toggle Developer Tools')
  expect(await allowTools()).toContain('developer tools')
  await closeTools()
  for (const id of ['open', 'toggle']) {
    await view.click(`#${id}`)
    await delay(1000)
    const asked = await app.windows().some((page) => page.url().includes('overlay=question') && !page.isClosed()) && await popoverShown(app, 'overlay=question')
    if (asked) await answerQuestion(app, 'Open developer tools')
    await expect.poll(toolsOpen).toBe(true)
    await closeTools()
  }
}, QA_TEST_TIMEOUT_MS)
