// An app's progress, its badge and its developer-tools button, through the real shell (catalogue: Tabs). The tab is
// read from the strip's own DOM; the taskbar and dock are recorded by replacing the calls in the main process.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-tab-marks.test.ts
import { writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, it } from 'vitest'
import { appManifest, grantApp, pageCall, startAppServer, type AppServer } from './app-behaviour-support.js'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, readQuestion, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../support/smoke-helpers.mjs'

const HTML = 'text/html; charset=utf-8'
const APP_PAGE = '<!doctype html><title>marks app</title><body><button id="tools">t</button><iframe src="/frame"></iframe><script src="/app.js"></script></body>'
const APP_SCRIPT = `
window.__tools = []
document.getElementById('tools').onclick = function () { orivon.app.openDevTools().then(function (r) { window.__tools.push(r) }, function (e) { window.__tools.push('error:' + e.code) }) }
`

let appSite: AppServer
let website: AppServer

beforeAll(async () => {
  appSite = await startAppServer({ '/': { type: HTML, body: APP_PAGE }, '/app.js': { type: 'text/javascript', body: APP_SCRIPT }, '/frame': { type: HTML, body: '<!doctype html><title>frame</title>' } })
  website = await startAppServer({ '/': { type: HTML, body: '<!doctype html><title>website</title><body>website</body>' } })
})
afterAll(async () => {
  for (const server of [appSite, website]) await server.close()
  await assertNoElectronSurvivors()
})

interface Recorded { progress: Array<[number, string | undefined]>, badge: Array<number | undefined> }

const recordTaskbar = async (app: ElectronApplication): Promise<void> => {
  await app.evaluate(({ app: electronApp, BaseWindow }) => {
    const seen: Recorded = { progress: [], badge: [] }
    ;(globalThis as unknown as { __taskbar: Recorded }).__taskbar = seen
    BaseWindow.prototype.setProgressBar = function (value: number, options?: { mode?: string }) { seen.progress.push([value, options?.mode]) }
    electronApp.setBadgeCount = ((count?: number) => { seen.badge.push(count); return true }) as typeof electronApp.setBadgeCount
    // Windows has no count: each window's taskbar entry gets a picture, described by the count.
    BaseWindow.prototype.setOverlayIcon = function (_icon: unknown, description: string) { seen.badge.push(description === '' ? 0 : Number.parseInt(description, 10)) }
  })
}
const taskbar = async (app: ElectronApplication): Promise<Recorded> => await app.evaluate(() => (globalThis as unknown as { __taskbar: Recorded }).__taskbar)

interface Marks { width: string | null, busy: boolean, count: string | null, label: string }
const marksOnTab = async (chrome: Page): Promise<Marks> => await chrome.evaluate(() => {
  const tab = document.querySelector('.tab.active') as HTMLElement
  return {
    width: tab.querySelector<HTMLElement>('.tab-progress > span')?.style.width ?? null,
    busy: tab.querySelector('.tab-progress.busy') !== null,
    count: tab.querySelector('.tab-count')?.textContent ?? null,
    label: tab.getAttribute('aria-label') ?? ''
  }
})

type Settled = string
/** One `orivon.app.*` or badge call in the page, answering 'ok' or the refusal's code or name. */
const act = async (view: Page, server: AppServer, what: string, value?: unknown): Promise<Settled> => await pageCall(server, view, async (name: string, arg: unknown) => {
  const page = window as unknown as { orivon: { app: Record<string, (v?: unknown) => Promise<unknown>> }, navigator: Record<string, (v?: unknown) => Promise<unknown>> }
  try {
    const target = name.endsWith('AppBadge') ? page.navigator : page.orivon.app
    const result = await (target[name] as (v?: unknown) => Promise<unknown>).apply(target, arg === null && name === 'setAppBadge' ? [] : [arg])
    return result === undefined ? 'ok' : String(result)
  } catch (error) {
    return String((error as { code?: string, name?: string }).code ?? (error as Error).name)
  }
}, what, value ?? null)

it('[app:tab-progress] [app:tab-badge] [app:app-opens-developer-tools] an app marks its own tab and the taskbar, and opens developer tools from a click', async () => {
  const { app, chrome } = await launchShell({
    seedProfile: async (dir: string) => {
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'notification-decisions.json'), JSON.stringify({ version: 1, origins: { [appSite.origin]: 'allow' } }))
    }
  })
  try {
    await runPhase('an app marks its tab', async (check) => {
      await recordTaskbar(app)
      await grantApp(app, appSite.origin, appManifest('tab-marks', { fs: { quotaBytes: 1024 } }), [{ capability: 'fs', patterns: [] }])
      const view = await visit(app, chrome, `${appSite.origin}/`)

      check('[app:tab-progress] a fraction draws a line that long, says it in the tab\'s name, and fills the taskbar bar',
        await act(view, appSite, 'setProgress', 0.5) === 'ok' && await waitFor(async () => (await marksOnTab(chrome)).width === '50%') &&
        (await marksOnTab(chrome)).label.includes('50% done') && await waitFor(async () => (await taskbar(app)).progress.at(-1)?.[0] === 0.5),
        JSON.stringify([await marksOnTab(chrome), await taskbar(app)]))
      check('[app:tab-progress] busy draws the moving line and the bar of unknown length',
        await act(view, appSite, 'setProgress', 'busy') === 'ok' && await waitFor(async () => (await marksOnTab(chrome)).busy) &&
        await waitFor(async () => (await taskbar(app)).progress.at(-1)?.[1] === 'indeterminate'), JSON.stringify(await taskbar(app)))
      check('[app:tab-progress] any other value rejects invalid', await act(view, appSite, 'setProgress', 2) === 'invalid')

      const before = (await taskbar(app)).progress.length
      await pageCall(appSite, view, async () => {
        const { app: orivonApp } = (window as unknown as { orivon: { app: { setProgress: (v: number) => Promise<void> } } }).orivon
        await Promise.all(Array.from({ length: 500 }, async (_, i) => { await orivonApp.setProgress(i / 500) }))
      })
      await delay(ABSENCE_SETTLE_MS)
      check('[app:tab-progress] five hundred calls at once cost a few taskbar updates', (await taskbar(app)).progress.length - before <= 4, JSON.stringify((await taskbar(app)).progress.slice(before)))

      check('[app:tab-badge] a count over 99 reads 99+ on the tab, and reaches the dock for a site allowed to notify',
        await act(view, appSite, 'setAppBadge', 120) === 'ok' && await waitFor(async () => (await marksOnTab(chrome)).count === '99+') &&
        await waitFor(async () => (await taskbar(app)).badge.at(-1) === 120), JSON.stringify([await marksOnTab(chrome), await taskbar(app)]))
      check('[app:tab-badge] no count is a dot', await act(view, appSite, 'setAppBadge') === 'ok' && await waitFor(async () => (await marksOnTab(chrome)).count === ''))
      check('[app:tab-badge] a negative count is a TypeError', await act(view, appSite, 'setAppBadge', -1) === 'TypeError')
      await act(view, appSite, 'setAppBadge', 3)
      await waitFor(async () => (await marksOnTab(chrome)).count === '3')
      check('[app:tab-badge] clearAppBadge takes it away, from the dock too',
        await act(view, appSite, 'clearAppBadge') === 'ok' && await waitFor(async () => (await marksOnTab(chrome)).count === null) &&
        await waitFor(async () => (await taskbar(app)).badge.at(-1) === 0), JSON.stringify(await taskbar(app)))

      check('[app:tab-progress] a frame of the app has no orivon to mark the tab with',
        await pageCall(appSite, view, () => typeof (document.querySelector('iframe')?.contentWindow as unknown as { orivon?: unknown }).orivon) === 'undefined')

      await act(view, appSite, 'setAppBadge', 2)
      await waitFor(async () => (await marksOnTab(chrome)).count === '2')
      await view.reload()
      check('[app:tab-progress] [app:tab-badge] a reload takes the line, the count and the taskbar bar away',
        await waitFor(async () => { const m = await marksOnTab(chrome); return m.width === null && !m.busy && m.count === null }) &&
        await waitFor(async () => (await taskbar(app)).progress.at(-1)?.[0] === -1), JSON.stringify([await marksOnTab(chrome), await taskbar(app)]))

      const toolsOpen = async (): Promise<boolean> => await app.evaluate(({ webContents }, origin) =>
        webContents.getAllWebContents().some((wc) => wc.getURL().startsWith(origin) && wc.isDevToolsOpened()), appSite.origin)
      await view.waitForSelector('#tools')
      check('[app:app-opens-developer-tools] without a click nothing opens', await act(view, appSite, 'openDevTools') === 'false' && !await toolsOpen())
      await view.click('#tools')
      const question = await readQuestion(await waitQuestion(app))
      check('[app:app-opens-developer-tools] from a click the person is asked first, as for F12 on an app', question.message.includes('developer tools'), JSON.stringify(question))
      await answerQuestion(app, 'Open developer tools')
      check('[app:app-opens-developer-tools] on yes they open and the call resolves true',
        await waitFor(toolsOpen) && await waitFor(async () => (await view.evaluate(() => (window as unknown as { __tools: unknown[] }).__tools)).at(-1) === true),
        JSON.stringify(await view.evaluate(() => (window as unknown as { __tools: unknown[] }).__tools)))
    })

    await runPhase('a website marks nothing', async (check) => {
      const view = await visit(app, chrome, `${website.origin}/`)
      check('a website\'s setProgress is refused and draws nothing', await act(view, website, 'setProgress', 0.5) === 'denied' && (await marksOnTab(chrome)).width === null)
      check('a website keeps the engine\'s own setAppBadge', await view.evaluate(() => String(navigator.setAppBadge).includes('[native code]')))
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 3)
