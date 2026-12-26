// `NAMES_0_1` from a real page in the real shell, answered by the `.og` package's row: a site looks up a `.og` name through the same code as a `.eth` name, and the row
// answers it when the build's fixtures lack it. The test build's fixture names stand for the chain: their records say `fixture` and are never proven.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/og/e2e/e2e-use-names-og.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { askUseTracked, callCode, registerBareSite, startAppServer } from '../../../../test/integrations/use-support.js'
import type { AppServer } from '../../../../test/integrations/use-support.js'

/** What a test build's resolver holds: a name of the `.og` namespace with a text record. */
const FIXTURES = {
  'shop.og': { 'content.https': 'https://example.net/shop' }
}

/** The row the fixtures stand in for: the first of the package's two, which the second is asked after. */
const OG_ROW = 'https://og.orivon.eth#og'

let app: ElectronApplication
let chrome: Page
const servers: AppServer[] = []

beforeAll(async () => {
  const launched = await launchShell({ env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify(FIXTURES), ORIVON_TEST_NAMES_IN_PLACE_OF: OG_ROW } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A site that has been let look up names: its own origin, asked and allowed through the real question. */
async function allowedSite (id: string): Promise<{ site: AppServer, view: Page }> {
  const site = await startAppServer()
  servers.push(site)
  await registerBareSite(app, site.origin, id)
  const view = await visit(app, chrome, `${site.origin}/`)
  const asked = askUseTracked(site, view, ['NAMES_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: 'NAMES_0_1', functions: ['resolve'] }] })
  return { site, view }
}

it('a site looks up a .og name through the same code as a .eth name, which the .og package\'s row answers when the build\'s fixtures lack it, and fails in the browser\'s words when no node proves', async () => {
  const { site, view } = await allowedSite('names-og')
  expect(await callCode(site, view, 'NAMES_0_1', 'resolve', ['shop.og'])).toEqual({
    value: { ownerDefault: null, records: [{ type: 'https', value: 'https://example.net/shop' }], provenance: { by: 'fixture', proven: false } }
  })
  // Nothing in the fixtures holds this one, so the package's page is asked, and it reads Ethereum only through a node that proves its answer: none does in a test build.
  expect(await callCode(site, view, 'NAMES_0_1', 'resolve', ['nobody.og'])).toEqual({ error: 'unavailable' })
  expect(await callCode(site, view, 'NAMES_0_1', 'resolve', ['not a name!'])).toEqual({ error: 'invalid' })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
