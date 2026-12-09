// A package's own page calls the codes of the declaration that draws it, in the real shell. The site of test/apps/integrations/package-gui-site/ offers one package whose manifest names the
// declaration `viewer` as the one that draws its page (`package.guiHost`). `viewer` uses the quote code that the node `quote` answers, and provides a second code it does not use. The
// browser draws the package's page in the sealed session of `viewer` and gives it `orivonIntegration.use` under `viewer`'s grants and nothing else of `viewer`'s surface: the page is answered
// for the quote code, is refused the other code (which a provider answers, so only the declaration's `uses` is what keeps it out) and reaches no provider of it, and holds no `provide`, `net`,
// `secrets` or `condition`. `viewer`'s own page, beside it, holds `provide`.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-package-gui-calls.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { DRAWING_DECLARATION, otherCodeOf, PACKAGE_PAGE, packageCallsSiteFiles, quoteCodeOf } from '../apps/integrations/package-gui-site/site.mjs'
import { seam } from '../integrations/install-seam-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { drawnPage, openPackagePage } from '../support/package-gui-support.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { pageValue, withDeclaredTree } from '../web3/first-visit-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 2 + 300_000

const HOST = 'pkgcalls.eth'
const PACKAGE = 'com.example.pkgcalls'
const ORIGIN = `https://${HOST}`
const PAGE_URL = `${ORIGIN}/${PACKAGE_PAGE}`
const VIEWER_URL = `${ORIGIN}/viewer.html`

/** What the package's page wrote of what it was given: the handle it got (or the error) for each code, and the surface it holds. */
interface Asked { readonly handle?: string[] | null, readonly value?: { readonly usd: string }, readonly error?: string }
interface PageState { readonly surface: string[], readonly has: Record<string, boolean>, readonly orivon: string, readonly quote: Asked | null, readonly other: Asked | null, readonly done: boolean }

let rig: Rig
let app: ElectronApplication
let chrome: Page

beforeAll(async () => {
  rig = await startRig({ calls: await withDeclaredTree(packageCallsSiteFiles(HOST, { id: PACKAGE })) }, {})
  app = await launchPhase(rig, { names: { [HOST]: 'calls' }, owners: ownedByPublisher(HOST) })
  chrome = findChrome(app)
  await stubNativeDialogs(app)
}, 240_000)

afterAll(async () => {
  if (app !== undefined) await closeElectron(app).catch(() => {})
  await rig?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function install (ids: readonly string[]): Promise<void> {
  const done = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ids)
  expect(done.outcome, `${ids.join(' and ')} of ${HOST} are installed`).toBe('installed')
}

it('[app:package-gui-calls-the-codes-its-drawing-declaration-holds] a package page that its declaration draws is answered for the code the declaration uses, refused the code it does not, and holds no provide, net, secrets or condition', async () => {
  await install(['quote-standard', 'other-standard'])
  await install(['quote', DRAWING_DECLARATION])

  await openPackagePage(app, chrome, PACKAGE)
  expect(await waitFor(() => drawnPage(app, PAGE_URL) !== undefined, 60_000), 'the package\'s own page is drawn').toBe(true)
  const page = drawnPage(app, PAGE_URL) as Page
  const read = async (): Promise<PageState | undefined> => await page.evaluate(() => (window as unknown as { __state?: PageState }).__state).catch(() => undefined)
  expect(await waitFor(async () => (await read())?.done === true, 60_000), 'the page settled both asks').toBe(true)
  const state = await read() as PageState

  // The surface: the declaration's `use` and the version, and none of what only the declaration's own page holds.
  expect(state.surface).toEqual(['use', 'version'])
  expect(state.has, 'no provide, net, secrets, condition or any other member of the declaration\'s own surface').toEqual({ provide: false, net: false, secrets: false, condition: false, refusal: false, limit: false, router: false, agent: false, provideTunnel: false, onForget: false, testValue: false })
  expect(state.orivon, 'the page is no app: it holds no `window.orivon`').toBe('undefined')

  // The code the declaration uses is answered through its grants.
  expect(state.quote?.handle, `${quoteCodeOf(HOST)} is answered with a handle that holds the standard's function`).toEqual(['price'])
  expect(state.quote?.value?.usd, 'and a call on the handle reaches the node and is answered').toBe('12.50')

  // A code the declaration does not use is refused, though a provider answers it, and that provider is not reached.
  expect(state.other, `${otherCodeOf(HOST)} is refused as a call of the declaration's own page for it would be: denied, with no handle`).toEqual({ error: 'denied' })
  expect(await pageValue(app, VIEWER_URL, 'window.__pings'), 'the provider of the refused code was never called').toBe(0)

  // The declaration's own page, which draws this one, holds what the package's page does not.
  expect(await pageValue(app, VIEWER_URL, 'typeof window.orivonIntegration.provide'), 'the declaration\'s own page can provide').toBe('function')
  expect(await pageValue(app, VIEWER_URL, 'JSON.stringify(window.__surface)')).toContain('"provide"')
  expect((await noNativeDialogs(app)).length, 'no native message box was opened').toBe(0)
}, TEST_TIMEOUT_MS)
