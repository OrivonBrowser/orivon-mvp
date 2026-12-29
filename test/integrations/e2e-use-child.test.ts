// `orivon.use` from an app's forked child, in the real shell. The child runs in a hidden page of its own, so it is no tab: its question
// must be drawn in the app's tab and wait there while another site is in front, never over that site. The app's page forks the child
// and goes to the background behind a second site; the child is told to ask; the second site's tab shows no question until the app's
// tab is brought forward, where the question names the app and the child is handed its handle once it is answered.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-child.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { fileURLToPath } from 'node:url'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { delay, evaluateRetrying, findChrome, HERMETIC_RESOLVER, tabIds, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { clickAddressBarRetrying, closeElectronApp, navigateToFixture, waitForAddressBarStable, waitForPageGlobal } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { bundleForApp, serveApp } from '../node-runtime/pinned-app.js'
import { startAppServer } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import type { Manifest } from '../../src/contracts/index.js'

const APP = 'https://child-ask-e2e.orivon.test'
const APP_TITLE = 'child ask fixture'
const OTHER_TITLE = 'other site fixture'
const page = (title: string, script = ''): Uint8Array => new TextEncoder().encode(`<!doctype html><html><head><title>${title}</title>${script}</head><body><h1>${title}</h1></body></html>`)
/** How long a question that must not appear is given to appear, counted from the child's ask having begun. */
const ABSENCE_SETTLE_MS = 2_500

const manifest = (id: string, assets: string[]): Manifest => ({ orivonApiVersion: 0, id: `app.orivon.${id}`, name: id, version: '1.0.0', entry: 'index.html', assets, capabilities: { fs: { quotaBytes: 1_048_576 } } })

/** Runs `childUse.<call>` in the app's tab from the main process, so it reaches the tab whether or not it is the one showing. */
async function inAppTab (app: ElectronApplication, call: string): Promise<unknown> {
  return await app.evaluate(async ({ webContents }, request) => {
    const tab = webContents.getAllWebContents().find((contents) => contents.getURL() === request.url)
    if (tab === undefined) throw new Error(`no tab shows ${request.url}`)
    return await tab.executeJavaScript(`globalThis.childUse.${request.call}`)
  }, { url: `${APP}/`, call })
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:use-from-a-forked-child] a forked child\'s orivon.use is asked in the app\'s own tab and waits there while another site is in front, never drawn over that site', async () => {
  const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  let other: AppServer | undefined
  try {
    await stubNativeDialogs(app)
    const served = await serveApp(app, APP, manifest('child-ask-e2e', ['app.js', 'ask-child.js']), 'fs', {
      '/index.html': page(APP_TITLE, '<script src="/app.js"></script>'),
      '/app.js': await bundleForApp(fileURLToPath(new URL('./child-use-page-entry.ts', import.meta.url))),
      '/ask-child.js': await bundleForApp(fileURLToPath(new URL('./child-use-ask-entry.ts', import.meta.url)), 'esm')
    })
    expect(served).toEqual({ granted: true, registered: true })
    other = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: `<!doctype html><title>${OTHER_TITLE}</title><body>${OTHER_TITLE}</body>` } })

    const viewA = await navigateToFixture(app, `${APP}/`, APP_TITLE)
    await waitForPageGlobal(viewA, 'childUse')
    expect(await evaluateRetrying(viewA, async () => await (globalThis as unknown as { childUse: { start: () => Promise<boolean> } }).childUse.start())).toBe(true)

    // The other site goes in front: a second tab, so the app's tab is behind it.
    const chrome = findChrome(app)
    await chrome.click('#new-tab')
    await waitFor(async () => (await tabIds(chrome)).length === 2)
    await waitForAddressBarStable(chrome)
    await clickAddressBarRetrying(chrome, `${other.origin}/`)
    const inFront = await waitForTab(chrome, { address: `${other.origin}/`, title: OTHER_TITLE })
    expect(inFront.ok, JSON.stringify(inFront)).toBe(true)
    const [appTab] = await tabIds(chrome)

    // The child asks while the app's tab is behind: nothing is drawn over the other site.
    await inAppTab(app, 'go()')
    expect(await waitFor(async () => await inAppTab(app, 'asking()') === true, 20_000)).toBe(true)
    await delay(ABSENCE_SETTLE_MS)
    expect(await questionGone(app)).toBe(true)

    // Bringing the app's tab forward shows the question, naming the app, and answering it hands the child its handle.
    await chrome.click(`.tab[data-id="${appTab}"]`)
    const panel = await waitQuestion(app)
    expect((await readQuestion(panel)).origin).toContain('child-ask-e2e')
    await answerQuestion(app, 'Allow on this site')
    expect(await waitFor(async () => await inAppTab(app, 'outcome()') === 'handle', 20_000)).toBe(true)
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectronApp(app)
    await other?.close()
  }
}, 180_000)
