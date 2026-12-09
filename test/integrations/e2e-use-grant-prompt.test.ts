// `orivon.use` from a real page in the real shell: a site's first ask opens the question in its tab and the page waits where it
// is until the person answers; Only this time lasts the visit; a Not now ends all asking for the visit, and Escape records nothing.
// A loopback origin is registered as a Web3site through the developer-only hook (it holds no grant), and the page's own script
// calls `orivon.use`; the question is answered with the real buttons of the real panel.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-grant-prompt.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, switchRow, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { askUse, askUseTracked, leaveUnprovided, readRows, registerBareSite, startAppServer, waitMissingProviderSheet } from './use-support.js'
import type { AppServer } from './use-support.js'

const NO_PROVIDER = 'No provider yet. You can choose one after allowing.'
/** A standard of two groups that no row answers once the rows of the build for it are switched off. */
const UNPROVIDED = 'ETH_NET_0_1'
/** How long a question that must not appear is given to appear. */
const ABSENCE_SETTLE_MS = 600

let app: ElectronApplication
let chrome: Page
let elsewhere: AppServer
const servers: AppServer[] = []

beforeAll(async () => {
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  await leaveUnprovided(app, [UNPROVIDED])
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

/** The tab goes to another origin and comes back: the visit to the site has ended, and the next is a new one. */
async function leaveAndReturn (site: AppServer): Promise<Page> {
  await visit(app, chrome, `${elsewhere.origin}/`)
  return await visit(app, chrome, `${site.origin}/`)
}

it('[app:use-asks-before-answering] the first orivon.use opens a question in the tab, the page waits for the answer, and the answer decides what it gets', async () => {
  const { site, view } = await newSite('use-asks')
  const asked = askUseTracked(site, view, [UNPROVIDED, 'WEB3_SCORE_0_1'])
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')

  // Nothing is learned from the page's side while the person decides: the call has neither resolved nor rejected.
  await delay(ABSENCE_SETTLE_MS)
  expect(asked.settled()).toBe(false)

  const said = await readQuestion(panel)
  expect(said.origin).toContain('127.0.0.1')
  expect(said.title).toMatch(/wants to use things from your browser$/)
  expect([...said.buttons].sort()).toEqual(['Allow on this site', 'Not now', 'Only this time'])
  const rows = await readRows(panel)
  expect(rows.map((row) => row.tag)).toEqual([UNPROVIDED, UNPROVIDED, 'WEB3_SCORE_0_1'])
  expect(rows.map((row) => row.on)).toEqual([true, true, true])
  expect(rows.map((row) => row.id)).toEqual(['r0', 'r1', 'r2'])
  // A code nothing answers shows the same kind of row, and says so to the person; the page is told nothing of it.
  expect(rows[0]?.detail?.startsWith(`${NO_PROVIDER}\nWhat it learns: `)).toBe(true)
  expect(rows[1]?.detail?.startsWith(NO_PROVIDER)).toBe(true)
  expect(rows[2]?.detail).toMatch(/^Answered by Your Web3 Score provider \(the Web3 Score providers you have on\) · Integration /)
  for (const row of rows) expect(row.risk).toMatch(/^(Low|Medium|High|Severe)$/)
  expect(rows.every((row) => row.detail?.includes('\nWhat it learns: '))).toBe(true)

  await switchRow(panel, 'r1', false)
  await answerQuestion(app, 'Allow on this site')
  const outcome = await asked.outcome
  expect(outcome).toMatchObject({ handles: [null, { code: 'WEB3_SCORE_0_1', functions: ['websiteScore'] }] })
  // The group of the unprovided code left on has nobody to answer it, so the sheet for it follows the answer; it is put away here (its own spec is e2e-use-missing-provider).
  await waitMissingProviderSheet(app)
  await answerQuestion(app, 'Cancel')
  expect(await waitFor(async () => await questionGone(app))).toBe(true)

  // What was left on is granted and remembered: the same ask is answered without a question.
  const again = await askUse(site, view, ['WEB3_SCORE_0_1'])
  expect(again).toMatchObject({ handles: [{ code: 'WEB3_SCORE_0_1' }] })
  expect(await questionGone(app)).toBe(true)

  // The group left off is declined for the visit: asking for it again draws no question, and the page gets the answer it had.
  expect(await askUse(site, view, [UNPROVIDED])).toMatchObject({ handles: [null] })
  expect(await questionGone(app)).toBe(true)

  // The next visit asks about it again, and only that one; the page learns nothing before the answer.
  const next = await leaveAndReturn(site)
  const leftOff = askUseTracked(site, next, [UNPROVIDED])
  const second = await waitQuestion(app)
  await second.waitForSelector('.q:not(.arming)')
  const secondRows = await readRows(second)
  expect(secondRows.map((row) => row.tag)).toEqual([UNPROVIDED])
  expect(secondRows[0]?.words).toBe(rows[1]?.words)
  expect(leftOff.settled()).toBe(false)
  await answerQuestion(app, 'Not now')
  expect(await leftOff.outcome).toEqual({ error: 'denied' })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:use-only-this-time] Only this time answers for the visit and asks again at the next', async () => {
  const { site, view } = await newSite('use-this-time')
  const asked = askUseTracked(site, view, ['WEB3_SCORE_0_1'])
  await waitQuestion(app)
  await answerQuestion(app, 'Only this time')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: 'WEB3_SCORE_0_1' }] })

  // Within the visit the answer stands, with no question.
  expect(await askUse(site, view, ['WEB3_SCORE_0_1'])).toMatchObject({ handles: [{ code: 'WEB3_SCORE_0_1' }] })
  expect(await questionGone(app)).toBe(true)

  // The visit ends when the tab leaves the site: a new visit is asked again, and nothing was kept.
  const next = await leaveAndReturn(site)
  const second = askUseTracked(site, next, ['WEB3_SCORE_0_1'])
  const panel = await waitQuestion(app)
  expect((await readRows(panel)).map((row) => row.tag)).toEqual(['WEB3_SCORE_0_1'])
  await answerQuestion(app, 'Not now')
  expect(await second.outcome).toEqual({ error: 'denied' })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:use-refused-after-not-now] Not now rejects denied once and then asks nothing more of the visit; Escape records nothing', async () => {
  const { site, view } = await newSite('use-not-now')
  const first = askUseTracked(site, view, [UNPROVIDED])
  await waitQuestion(app)
  await answerQuestion(app, 'Not now')
  expect(await first.outcome).toEqual({ error: 'denied' })

  // Any code, asked again in the same visit: no question, no rejection, and nothing granted is null.
  expect(await askUse(site, view, ['WEB3_SCORE_0_1', UNPROVIDED])).toEqual({ handles: [null, null] })
  await delay(ABSENCE_SETTLE_MS)
  expect(await questionGone(app)).toBe(true)

  // A new visit asks again. Escape closes the question without an answer: the page is told it was closed, not denied,
  // and nothing is recorded, so the same ask is put again.
  const next = await leaveAndReturn(site)
  const escaped = askUseTracked(site, next, [UNPROVIDED])
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  await panel.keyboard.press('Escape').catch(() => undefined)
  const outcome = await escaped.outcome
  expect(outcome).toEqual({ error: 'closed' })
  expect(await waitFor(async () => await questionGone(app))).toBe(true)

  const retried = askUseTracked(site, next, [UNPROVIDED])
  await waitQuestion(app)
  await answerQuestion(app, 'Not now')
  expect(await retried.outcome).toEqual({ error: 'denied' })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
