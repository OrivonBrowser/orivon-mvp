// A page of a scheme a protocol integration serves, loaded again by the browser, in the real shell. The page is kept with `no-cache` and its entity
// tag, so every later load asks the host whether it is still the page, and the host answers without asking the row:
//   - the policy the row's answer narrowed the core's with (`script-src 'none'`) holds on the load that follows, as on the first;
//   - once the person makes another row the scheme's, a reload and the address typed again show that row's page, though it gives the same identity: a tag
//     one row gave validates nothing another row serves.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-protocol-revalidation.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, findViewShowing, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { startInstall } from './install-seam-support.js'
import { installedOutcomes, NAME_A, NAME_B, ORIGIN_A, ORIGIN_B, protocolRows, SITE_A, SITE_B } from './protocol-support.js'
import { readPage, shownPage } from './protocol-serving-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 8 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 4 + 600_000
const HELLO = 'https://hello.fixproto.orivon'
const FROM_B = { hello: { index: { status: 200, type: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>from B</title><p>The second row\'s page.</p>' } } }

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The title of a frame that loads `path` of the page's own origin, once it has loaded: the page the host answered, whichever response the browser built it from. */
const frameTitle = async (view: Page, path: string): Promise<string | null> => await view.evaluate(async (target) => await new Promise<string | null>((resolve) => {
  const frame = document.createElement('iframe')
  frame.onload = () => { resolve(frame.contentDocument?.title ?? null) }
  frame.src = target
  document.body.append(frame)
}), path)

it('[app:protocol-revalidated-page-stays-its-rows-own] a page a row serves keeps the policy the row narrowed when it is revalidated, and is never validated against what another row served', async () => {
  await runPhase('protocol-revalidation', async (check) => {
    const rig = await startRig({
      a: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.a.example', protocolId: 'fix', protocolName: NAME_A })),
      b: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.b.example', protocolId: 'second', protocolName: NAME_B, table: FROM_B }))
    }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE_A]: 'a', [SITE_B]: 'b' }, owners: ownedByPublisher(SITE_A, SITE_B) })
      const running = app
      const chrome = findChrome(app) as Page
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // ---- 1. the first row serves the page, and the policy its answer narrowed holds on every load of it ----
      await startInstall(app, ORIGIN_A)
      await waitQuestion(app, 90_000)
      await answerQuestion(app, 'Add to browser')
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 1, 90_000)).toBe(true)
      await clickAddressBarRetrying(chrome, 'fixproto://hello/')
      const first = await shownPage(app, chrome, `${HELLO}/`)
      check(`the first row serves the page (${JSON.stringify(first?.title)})`, first?.title === 'hello')
      const view = findViewShowing(app, chrome, `${HELLO}/`) as Page
      const titles = [await frameTitle(view, '/narrowed'), await frameTitle(view, '/narrowed'), await frameTitle(view, '/narrowed')]
      check(`a page whose answer forbids scripts runs none on its first load, nor on the loads the browser revalidates (${JSON.stringify(titles)})`, titles.every((title) => title === 'narrowed'))

      // ---- 2. another row becomes the scheme's: its page is shown, not the first row's from the browser's cache ----
      await startInstall(app, ORIGIN_B)
      await waitQuestion(app, 90_000)
      await answerQuestion(app, 'Add to browser')
      await waitQuestion(app, 90_000)
      await answerQuestion(app, `Open with ${NAME_B} (${SITE_B})`)
      // The one chosen takes the scheme's place in the person's order.
      check(`the second row is now the scheme's row, in the first's place (${JSON.stringify(protocolRows(userData))})`, await waitFor(() => JSON.stringify(protocolRows(userData)) === JSON.stringify([[NAME_B, 'fixproto', 'on'], [NAME_A, 'fixproto', 'idle']]), 60_000))
      const shown = findViewShowing(app, chrome, `${HELLO}/`) as Page
      await shown.reload()
      await shown.waitForLoadState('load')
      const reloaded = await readPage(shown)
      check(`a reload of the page shows the second row's (${JSON.stringify(reloaded.title)})`, reloaded.title === 'from B')
      await clickAddressBarRetrying(chrome, 'fixproto://hello/')
      check('and so does the address typed again', await waitFor(async () => (await readPage(findViewShowing(app as ElectronApplication, chrome, `${HELLO}/`) as Page)).title === 'from B', 30_000))
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
