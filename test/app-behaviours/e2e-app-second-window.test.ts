// A registered app's page that calls `window.open` with window features is asked about, and on Open the page is a
// window of its own under a bar with its address. An ordinary website's popup stays a tab.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-second-window.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { appManifest, grantApp, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { answerAndRead, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { tabIds, waitFor } from '../support/smoke-helpers.mjs'

const PAGE = (title: string): { type: string, body: string } => ({ type: 'text/html; charset=utf-8', body: `<!doctype html><title>${title}</title><body>${title}<script src="/main.js"></script>` })
const ROUTES = {
  '/': PAGE('app'),
  '/child': PAGE('child'),
  '/main.js': { type: 'text/javascript', body: 'window.heard = []; window.addEventListener("message", (event) => { window.heard.push(event.data) }); document.addEventListener("click", () => { window.child = window.open("/child", "_blank", "width=420,height=300") })' }
}
const FEATURES = 'width=420,height=300'

let app: AppServer
let other: AppServer
let site: AppServer
let shell: ElectronApplication
let chrome: Page
// A fresh address per case, so no visit is a reload of the page before.
let cases = 0

beforeAll(async () => {
  app = await startAppServer(ROUTES)
  other = await startAppServer(ROUTES)
  site = await startAppServer(ROUTES)
  const launched = await launchShell()
  shell = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(shell)
  await grantApp(shell, app.origin, appManifest('second-window', { fs: { quotaBytes: 1024 } }), [{ capability: 'fs', patterns: [] }])
}, 120_000)
afterAll(async () => {
  if (shell !== undefined) {
    expect(await noNativeDialogs(shell)).toEqual([])
    await closeElectron(shell)
  }
  await Promise.all([app, other, site].map(async (server) => { await server.close() }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const windowCount = async (): Promise<number> => await shell.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length)
const titles = async (): Promise<string[]> => await shell.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().map((win) => win.getTitle()))
const open = async (view: Page, url: string): Promise<void> => {
  await view.evaluate(([target, features]) => { (window as any).child = window.open(target, '_blank', features) }, [url, FEATURES] as const)
}
const childClosed = async (view: Page): Promise<boolean> => await view.evaluate(() => (window as any).child?.closed === true)
const heard = async (view: Page): Promise<unknown[]> => await view.evaluate(() => (window as any).heard)
const barPage = (): Page | undefined => shell.windows().find((page) => page.url().includes('page-window=1') && !page.isClosed())
const childPage = (url: string): Page | undefined => shell.windows().find((page) => page.url() === url && !page.isClosed())

it('[app:second-window-after-a-question] an app\'s window.open with features asks, and Open makes a window with the address above a page the opener can talk to', async () => {
  const view = await visit(shell, chrome, `${app.origin}/?case=${String(++cases)}`)
  const tabsBefore = (await tabIds(chrome)).length
  const windowsBefore = await windowCount()
  await open(view, '/child')
  await waitQuestion(shell)
  expect(await windowCount(), 'nothing is shown before the answer').toBe(windowsBefore)
  expect(await childClosed(view), 'the app holds a live window meanwhile').toBe(false)
  const said = await answerAndRead(shell, 'Open')
  expect(said.message).toBe('This Web3site wants to open a page in a new Window')
  // The panel draws the way out first, as for every question.
  expect([...said.buttons].sort()).toEqual(['Open', 'Refuse'])

  expect(await waitFor(async () => await windowCount() === windowsBefore + 1), 'a window opened').toBe(true)
  expect((await tabIds(chrome)).length, 'no tab was added').toBe(tabsBefore)
  expect(await waitFor(() => barPage() !== undefined), 'the new window has its bar').toBe(true)
  const bar = barPage() as Page
  const host = new URL(app.origin).host
  expect(await waitFor(async () => (await bar.inputValue('#address')).includes(host)), 'the bar writes the address').toBe(true)
  expect(await bar.isVisible('#address')).toBe(true)
  // Room for the host to be read at the size asked for.
  expect(await bar.evaluate(() => document.querySelector('#address')?.clientWidth ?? 0)).toBeGreaterThan(120)
  expect(await bar.isVisible('#tabrow'), 'no tab strip').toBe(false)
  expect(await bar.isVisible('#menu')).toBe(false)
  expect(await bar.getAttribute('#address', 'readonly')).not.toBeNull()
  expect(await waitFor(async () => (await titles()).includes(`child - ${host}`)), 'the title ends with the site').toBe(true)

  expect(await view.evaluate(() => (window as any).child.document.title)).toBe('child')
  const child = childPage(`${app.origin}/child`) as Page
  expect(await child.evaluate(() => typeof (window as any).orivon)).toBe('object')
  await view.evaluate(() => { (window as any).child.postMessage('from opener', location.origin) })
  await child.evaluate(() => { window.opener.postMessage('from child', location.origin) })
  expect(await waitFor(async () => (await heard(child)).includes('from opener'))).toBe(true)
  expect(await waitFor(async () => (await heard(view)).includes('from child'))).toBe(true)

  await view.evaluate(() => { (window as any).child.close() })
  expect(await waitFor(async () => await windowCount() === windowsBefore), 'close() closes the window').toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:second-window-refused-is-closed] Refuse opens nothing and the app sees the window closed', async () => {
  const view = await visit(shell, chrome, `${app.origin}/?case=${String(++cases)}`)
  const windowsBefore = await windowCount()
  const tabsBefore = (await tabIds(chrome)).length
  await open(view, '/child')
  await answerAndRead(shell, 'Refuse')
  expect(await waitFor(async () => await childClosed(view)), 'closed is true').toBe(true)
  expect(await windowCount()).toBe(windowsBefore)
  expect((await tabIds(chrome)).length).toBe(tabsBefore)
}, QA_TEST_TIMEOUT_MS)

it('[app:second-window-navigation-drops-orivon] an address on another site is made only after Open, and has no window.orivon', async () => {
  const view = await visit(shell, chrome, `${app.origin}/?case=${String(++cases)}`)
  const windowsBefore = await windowCount()
  await open(view, '/child')
  await answerAndRead(shell, 'Open')
  expect(await waitFor(() => childPage(`${app.origin}/child`) !== undefined)).toBe(true)
  const child = childPage(`${app.origin}/child`) as Page
  await child.evaluate((url) => { location.href = url }, `${other.origin}/child`)
  expect(await waitFor(() => childPage(`${other.origin}/child`) !== undefined), 'it left for the other site').toBe(true)
  // The view is rebuilt for a page that is not the app's, as a tab's is.
  const grantedCall = async (): Promise<string> => await (childPage(`${other.origin}/child`) as Page)
    .evaluate(async () => await (window as any).orivon?.fs?.readdir('.').then(() => 'answered', () => 'refused') ?? 'absent').catch(() => 'rebuilding')
  expect(await waitFor(async () => ['absent', 'refused'].includes(await grantedCall())), 'it gets nothing of the app\'s').toBe(true)
  const bar = barPage() as Page
  expect(await waitFor(async () => (await bar.inputValue('#address')).includes(new URL(other.origin).host)), 'the bar follows').toBe(true)
  await shell.evaluate(({ BaseWindow }) => { BaseWindow.getAllWindows().forEach((win) => { if (win.getTitle().startsWith('child - ')) win.close() }) })
  expect(await waitFor(async () => await windowCount() === windowsBefore)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:second-window-websites-keep-tabs] an ordinary website\'s window.open with features is a tab, with no question', async () => {
  const view = await visit(shell, chrome, `${site.origin}/`)
  const windowsBefore = await windowCount()
  const tabsBefore = (await tabIds(chrome)).length
  await view.click('body')
  expect(await waitFor(async () => (await tabIds(chrome)).length === tabsBefore + 1), 'a tab').toBe(true)
  expect(await windowCount()).toBe(windowsBefore)
}, QA_TEST_TIMEOUT_MS)
