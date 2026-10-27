// What a person is offered after allowing a site a standard that nothing in this browser provides, from a real page in the real
// shell: the page is answered `null` for the code and is never held up by the sheet; the sheet names the site, the module and
// the code, offers to look in Explore (a new tab searching for the code) or to leave it, and ends when Cancel is pressed or the
// page leaves. BTC_NET_0_1 and BTC_PRICE_0_1 are modules this browser describes and has no provider for.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-missing-provider.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { tabIds, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { askUseTracked, registerBareSite, startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

const SHEET_END = 'Your browser has none yet.'
const EXPLORE_SEARCH = (code: string): string => `https://explore.orivonstack.eth/#/search?q=${code}`

let app: ElectronApplication
let chrome: Page
let elsewhere: AppServer
const servers: AppServer[] = []

beforeAll(async () => {
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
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

/** The panel once it shows a missing-provider sheet, not the question that came before it. */
async function waitSheet (): Promise<Page> {
  let panel: Page | undefined
  const found = await waitFor(async () => {
    try {
      panel = await waitQuestion(app, 3_000)
      return (await readQuestion(panel)).title.endsWith(SHEET_END)
    } catch {
      return false
    }
  })
  expect(found, 'a missing-provider sheet is on screen').toBe(true)
  await (panel as Page).waitForSelector('.q:not(.arming)')
  return panel as Page
}

const optionDetails = async (panel: Page): Promise<string[]> => await panel.locator('.q .q-option-detail').allTextContents()

it('[app:use-null-without-provider] a code nothing provides is null for the page after Allow, and the sheet that follows never holds the answer back', async () => {
  const { site, view } = await newSite('missing-null')
  const asked = askUseTracked(site, view, ['BTC_NET_0_1', 'WEB3_SCORE_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')

  // The page has its answer while no sheet has been answered: the sheet cannot be what the answer waited for.
  expect(await asked.outcome).toMatchObject({ handles: [null, { code: 'WEB3_SCORE_0_1', functions: ['websiteScore'] }] })
  const panel = await waitSheet()
  expect(asked.settled()).toBe(true)

  // One sheet, for the code nothing provides: the code Web3 Score answers is not asked about.
  const said = await readQuestion(panel)
  expect(said.title).toMatch(/needs Bitcoin network \(BTC_NET_0_1\)\. Your browser has none yet\.$/)
  expect(said.origin).toContain('127.0.0.1')
  expect(said.options).toEqual(['Look for one in Explore', 'Not now'])
  expect(said.picked).toBe('Not now')
  expect(await optionDetails(panel)).toEqual(['Opens Explore in a new tab, searching for BTC_NET_0_1.'])
  expect(said.buttons).toEqual(['Cancel', 'Continue'])

  // Not now, selected, opens nothing: the tabs are the ones there were.
  const before = await tabIds(chrome)
  await answerQuestion(app, 'Continue')
  expect(await waitFor(async () => await questionGone(app))).toBe(true)
  expect(await tabIds(chrome)).toEqual(before)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('Look for one in Explore opens a new tab in front that searches Explore for the code, and leaves the site\'s tab where it was', async () => {
  const { site, view } = await newSite('missing-explore')
  const asked = askUseTracked(site, view, ['BTC_NET_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toEqual({ handles: [null] })

  const panel = await waitSheet()
  const before = await tabIds(chrome)
  await panel.locator('.q-option[data-option="explore"]').click()
  expect((await readQuestion(panel)).picked).toBe('Look for one in Explore')
  await answerQuestion(app, 'Continue')

  expect((await waitForTab(chrome, { address: EXPLORE_SEARCH('BTC_NET_0_1') })).ok).toBe(true)
  const after = await tabIds(chrome)
  expect(after).toHaveLength(before.length + 1)
  expect(before.every((id: string) => after.includes(id))).toBe(true)
  expect(await waitFor(async () => await questionGone(app))).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('asks one sheet for each code nothing provides, in turn, and Cancel ends the rest', async () => {
  const { site, view } = await newSite('missing-series')
  const asked = askUseTracked(site, view, ['BTC_NET_0_1', 'BTC_PRICE_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toEqual({ handles: [null, null] })

  const first = await waitSheet()
  expect((await readQuestion(first)).title).toContain('Bitcoin network (BTC_NET_0_1)')
  await answerQuestion(app, 'Continue')
  const second = await waitFor(async () => {
    try { return (await readQuestion(await waitQuestion(app, 3_000))).title.includes('Bitcoin price (BTC_PRICE_0_1)') } catch { return false }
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
  const asked = askUseTracked(site, view, ['BTC_NET_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow on this site')
  expect(await asked.outcome).toEqual({ handles: [null] })
  await waitSheet()

  await visit(app, chrome, `${elsewhere.origin}/`)
  expect(await waitFor(async () => await questionGone(app))).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
