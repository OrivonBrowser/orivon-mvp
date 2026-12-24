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
// A host of 70 characters whose end is what has to stay readable, resolved to the app server.
const LONG_HOST = 'accounts.example.com.sign-in.secure.session.verify.account.other.localhost'
let longOrigin: string
let shell: ElectronApplication
let chrome: Page
// A fresh address per case, so no visit is a reload of the page before.
let cases = 0

beforeAll(async () => {
  app = await startAppServer(ROUTES)
  other = await startAppServer(ROUTES)
  site = await startAppServer(ROUTES)
  const port = new URL(app.origin).port
  longOrigin = `http://${LONG_HOST}:${port}`
  const launched = await launchShell({ args: [`--host-resolver-rules=MAP ${LONG_HOST} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`] })
  shell = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(shell)
  for (const origin of [app.origin, longOrigin]) await grantApp(shell, origin, appManifest('second-window', { fs: { quotaBytes: 1024 } }), [{ capability: 'fs', patterns: [] }])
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
  // A call sent in the last moments of the old page may never settle in Playwright, so each one is given up on and made again.
  const grantedCall = async (): Promise<string> => await Promise.race([
    (childPage(`${other.origin}/child`) as Page).evaluate(async () => await (window as any).orivon?.fs?.readdir('.').then(() => 'answered', () => 'refused') ?? 'absent').catch(() => 'rebuilding'),
    new Promise<string>((resolve) => { setTimeout(() => { resolve('rebuilding') }, 2_000) })
  ])
  expect(await waitFor(async () => ['absent', 'refused'].includes(await grantedCall())), 'it gets nothing of the app\'s').toBe(true)
  const bar = barPage() as Page
  expect(await waitFor(async () => (await bar.inputValue('#address')).includes(new URL(other.origin).host)), 'the bar follows').toBe(true)
  const titled = `child - ${new URL(other.origin).host}`
  expect(await waitFor(async () => (await titles()).includes(titled)), 'the title follows').toBe(true)
  await shell.evaluate(({ BaseWindow }, title) => { BaseWindow.getAllWindows().find((win) => win.getTitle() === title)?.close() }, titled)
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

/** The drawn host, the room it has, and the parts of an ordinary bar that a page window leaves out. */
const readBar = async (bar: Page): Promise<{ shown: string, fits: boolean, others: string[] }> => await bar.evaluate(() => {
  const span = document.querySelector<HTMLElement>('.address-popup-host > span')
  if (span === null) return { shown: '', fits: false, others: [] }
  const box = span.parentElement as HTMLElement
  const ids = ['#back', '#reload', '#bookmark-toggle', '#site-permissions-btn', '#tunnel-btn', '#zoom-chip', '#networks-btn', '#menu', '#extensions-menu-btn', '#side-panel', '#tabrow']
  const visible = ids.filter((id) => { const el = document.querySelector(id); return el !== null && el.getClientRects().length > 0 })
  return { shown: span.textContent ?? '', fits: span.getBoundingClientRect().right <= box.getBoundingClientRect().right + 0.5, others: visible }
})

it('[app:second-window-address-keeps-its-end] at the smallest width of each system a long host loses its start, never its end', async () => {
  const view = await visit(shell, chrome, `${longOrigin}/`)
  const windowsBefore = await windowCount()
  await open(view, '/child')
  await answerAndRead(shell, 'Open')
  expect(await waitFor(() => barPage() !== undefined)).toBe(true)
  const bar = barPage() as Page
  const end = `${LONG_HOST.slice(-20)}:${new URL(app.origin).port}`
  expect(await waitFor(async () => (await readBar(bar)).shown.endsWith(end)), 'drawn').toBe(true)
  const smallest = await shell.evaluate(({ BaseWindow }) => {
    const win = BaseWindow.getAllWindows().find((one) => one.getTitle().startsWith('child - '))
    if (win === undefined) return undefined
    const [width, height] = win.getMinimumSize() as [number, number]
    win.setBounds({ ...win.getBounds(), width, height })
    return width
  })
  expect(smallest).toBeDefined()
  for (const platform of ['linux', 'win32', 'darwin']) {
    await bar.evaluate((name) => { document.documentElement.dataset['platform'] = name }, platform)
    await bar.evaluate(async () => { await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))) })
    await bar.screenshot({ path: `qa-artifacts/latest/page-window-bar-${platform}.png` })
    const read = await readBar(bar)
    expect(read.fits, `${platform}: the text is inside its room: ${read.shown}`).toBe(true)
    expect(read.shown.endsWith(`other.localhost:${new URL(app.origin).port}`), `${platform}: the end is whole: ${read.shown}`).toBe(true)
    expect(read.shown.startsWith('…') || read.shown.startsWith('accounts.'), `${platform}: a cut is marked at the start: ${read.shown}`).toBe(true)
    expect(read.others, `${platform}: nothing else in the bar`).toEqual([])
  }
  // A width that cannot hold the whole host, whatever the minimum for this one is.
  await bar.evaluate(() => { (document.querySelector('.address-field') as HTMLElement).style.maxWidth = '200px' })
  expect(await waitFor(async () => { const read = await readBar(bar); return read.shown.startsWith('…') && read.fits && read.shown.endsWith(`localhost:${new URL(app.origin).port}`) }), 'cut at the start').toBe(true)
  await bar.screenshot({ path: 'qa-artifacts/latest/page-window-bar-cut.png' })
  await view.evaluate(() => { (window as any).child.close() })
  expect(await waitFor(async () => await windowCount() === windowsBefore)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:second-window-stays-on-screen] resizeTo and moveTo keep the window on the screen and no smaller than it can be', async () => {
  const view = await visit(shell, chrome, `${app.origin}/?case=${String(++cases)}`)
  const windowsBefore = await windowCount()
  await open(view, '/child')
  await answerAndRead(shell, 'Open')
  expect(await waitFor(() => childPage(`${app.origin}/child`) !== undefined)).toBe(true)
  const child = childPage(`${app.origin}/child`) as Page
  const inside = async (): Promise<boolean> => await shell.evaluate(({ BaseWindow, screen }) => {
    const win = BaseWindow.getAllWindows().find((one) => one.getTitle().startsWith('child - '))
    if (win === undefined) return false
    const b = win.getBounds()
    const a = screen.getDisplayMatching(b).bounds
    const [minWidth, minHeight] = win.getMinimumSize() as [number, number]
    return b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height && b.width >= minWidth && b.height >= minHeight
  })
  for (const [name, args] of [['resizeTo', [1, 1]], ['moveTo', [-5000, -5000]], ['resizeTo', [50_000, 50_000]], ['moveTo', [50_000, 50_000]]] as const) {
    await child.evaluate(([call, [a, b]]) => { (window as any)[call](a, b) }, [name, args] as const)
    await child.evaluate(async () => { await new Promise((resolve) => setTimeout(resolve, 200)) })
    expect(await inside(), `${name}(${args.join()})`).toBe(true)
  }
  await view.evaluate(() => { (window as any).child.close() })
  expect(await waitFor(async () => await windowCount() === windowsBefore)).toBe(true)
  // The page it held is not among the closed tabs.
  const tabs = (await tabIds(chrome)).length
  await shell.evaluate(({ Menu }) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => items.flatMap((item) => [item, ...(item.submenu?.items ?? [])]).find((item) => item.label.startsWith('Reopen Closed'))
    find(Menu.getApplicationMenu()?.items ?? [])?.click()
  })
  await view.evaluate(async () => { await new Promise((resolve) => setTimeout(resolve, 500)) })
  expect((await tabIds(chrome)).length, 'nothing came back').toBe(tabs)
  expect(await windowCount()).toBe(windowsBefore)
}, QA_TEST_TIMEOUT_MS)

it('[app:second-window-held-closes-with-its-opener] the opener moving on closes the page that was waiting', async () => {
  const view = await visit(shell, chrome, `${app.origin}/?case=${String(++cases)}`)
  const windowsBefore = await windowCount()
  await open(view, '/child')
  await waitQuestion(shell)
  await view.evaluate((url) => { setTimeout(() => { location.href = url }, 0) }, `${site.origin}/`)
  expect(await waitFor(() => childPage(`${app.origin}/child`) === undefined), 'the held page is gone').toBe(true)
  expect(await windowCount()).toBe(windowsBefore)
}, QA_TEST_TIMEOUT_MS)
