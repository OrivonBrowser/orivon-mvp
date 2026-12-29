// What a person is offered after allowing a site a standard that nothing in this browser provides, from a real page in the real
// shell: the page is answered `null` for the code and is never held up by the sheet; the sheet names the site, the module and
// the code, offers to look with the search engine that finds providers (a new tab searching for the code) or to leave it, and ends when Cancel is pressed or the
// page leaves. ETH_NET_0_1 and GNOSIS_NET_0_1 are modules this browser describes; every row that answers either is switched off first, so nothing provides them.
// The sheet's search option names the engine the build lists as the one that finds a provider by its code, which is not the first Web3 engine, and opens that engine's address for the code.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-missing-provider.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { tabIds, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { shippedEngines } from './shipped-engines-support.js'
import { askUseTracked, leaveUnprovided, registerBareSite, startAppServer, waitMissingProviderSheet } from './use-support.js'
import type { AppServer } from './use-support.js'

/** Two standards that no row answers once the rows of the build for them are switched off, with the title each module gives. */
const FIRST = { code: 'ETH_NET_0_1', title: 'Ethereum network' }
const SECOND = { code: 'GNOSIS_NET_0_1', title: 'Gnosis network' }
const SECOND_TITLE_END = `${SECOND.title} (${SECOND.code})`

/** The engine the build lists as the one that finds a provider by its code: the one the sheet offers to look in, wherever it stands in the person's order. */
let engine: { readonly name: string, readonly url: string }
/** The bar shows an address bare, with no scheme, while nothing is known of where its page lives: the engine's address with the code in place of the query. */
const searchFor = (code: string): string => engine.url.replace('%s', code).replace(/^[a-z][a-z0-9+.-]*:\/\//, '')

let app: ElectronApplication
let chrome: Page
let elsewhere: AppServer
const servers: AppServer[] = []

beforeAll(async () => {
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  await leaveUnprovided(app, [FIRST.code, SECOND.code])
  const listed = (await shippedEngines()).filter((each) => each.mode === 'web3').find((each) => each.findsProviders)
  if (listed === undefined) throw new Error('the build lists no Web3 search engine that finds providers')
  engine = listed
  elsewhere = await startAppServer()
  servers.push(elsewhere)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A fresh site: its own origin, so its answers never reach another test. */
async function newSite (id: string): Promise<{ site: AppServer, view: Page }> {
  const site = await startAppServer()
  servers.push(site)
  await registerBareSite(app, site.origin, id)
  return { site, view: await visit(app, chrome, `${site.origin}/`) }
}

const optionDetails = async (panel: Page): Promise<string[]> => await panel.locator('.q .q-option-detail').allTextContents()

it('[app:use-null-without-provider] a code nothing provides is null for the page after Allow, and the sheet that follows never holds the answer back', async () => {
  const { site, view } = await newSite('missing-null')
  const asked = askUseTracked(site, view, [FIRST.code, 'WEB3_SCORE_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')

  // The page has its answer while no sheet has been answered: the sheet cannot be what the answer waited for.
  expect(await asked.outcome).toMatchObject({ handles: [null, { code: 'WEB3_SCORE_0_1', functions: ['websiteScore'] }] })
  const panel = await waitMissingProviderSheet(app)
  expect(asked.settled()).toBe(true)

  // One sheet, for the code nothing provides: the code the browser itself answers is not asked about.
  const said = await readQuestion(panel)
  expect(said.title).toMatch(new RegExp(`needs ${FIRST.title} \\(${FIRST.code}\\)\\. Your browser has none yet\\.$`))
  expect(said.origin).toContain('127.0.0.1')
  expect(said.options).toEqual([`Look for one in ${engine.name}`, 'Not now'])
  expect(said.picked).toBe('Not now')
  expect(await optionDetails(panel)).toEqual([`Opens ${engine.name} in a new tab, searching for ${FIRST.code}.`])
  expect(said.buttons).toEqual(['Cancel', 'Continue'])

  // Not now, selected, opens nothing: the tabs are the ones there were.
  const before = await tabIds(chrome)
  await answerQuestion(app, 'Continue')
  expect(await waitFor(async () => await questionGone(app))).toBe(true)
  expect(await tabIds(chrome)).toEqual(before)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('Look for one in the search engine opens a new tab in front that searches it for the code, and leaves the site\'s tab where it was', async () => {
  const { site, view } = await newSite('missing-search')
  const asked = askUseTracked(site, view, [FIRST.code])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toEqual({ handles: [null] })

  const panel = await waitMissingProviderSheet(app)
  const before = await tabIds(chrome)
  await panel.locator('.q-option[data-option="look"]').click()
  expect((await readQuestion(panel)).picked).toBe(`Look for one in ${engine.name}`)
  await answerQuestion(app, 'Continue')

  expect((await waitForTab(chrome, { address: searchFor(FIRST.code) })).ok).toBe(true)
  const after = await tabIds(chrome)
  expect(after).toHaveLength(before.length + 1)
  expect(before.every((id: string) => after.includes(id))).toBe(true)
  expect(await waitFor(async () => await questionGone(app))).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('asks one sheet for each code nothing provides, in turn, and Cancel ends the rest', async () => {
  const { site, view } = await newSite('missing-series')
  const asked = askUseTracked(site, view, [FIRST.code, SECOND.code])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toEqual({ handles: [null, null] })

  const first = await waitMissingProviderSheet(app)
  expect((await readQuestion(first)).title).toContain(`${FIRST.title} (${FIRST.code})`)
  await answerQuestion(app, 'Continue')
  const second = await waitFor(async () => {
    try { return (await readQuestion(await waitQuestion(app, 3_000))).title.includes(SECOND_TITLE_END) } catch { return false }
  })
  expect(second).toBe(true)
  const before = await tabIds(chrome)
  await answerQuestion(app, 'Cancel')
  expect(await waitFor(async () => await questionGone(app))).toBe(true)
  expect(await tabIds(chrome)).toEqual(before)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('takes the sheet away with the page that was asked: a tab that leaves the site is not asked about it', async () => {
  const { site, view } = await newSite('missing-leaves')
  const asked = askUseTracked(site, view, [FIRST.code])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toEqual({ handles: [null] })
  await waitMissingProviderSheet(app)

  await visit(app, chrome, `${elsewhere.origin}/`)
  expect(await waitFor(async () => await questionGone(app))).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
