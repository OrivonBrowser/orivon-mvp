// An installed integration that spends a metered group for the sites that call it holds a daily budget of its own, and one site cannot spend
// all of it. The relay of test/apps/integrations/meter-site/ asks the metered group inside the calls it answers, so each ask serves the site
// that called the relay; the sites here hold the relay's `ask` with no figure of their own (a dev grant is no answer to the question that asks one,
// e2e-use-budget-through.test.ts is), so the only budget in play is the relay's, the default of 200,000 tokens, and a site is held to half of it.
// A site that has spent half through the relay is refused the next ask with the words of a spent day, another site is still answered, the relay's
// own ask answers until the total is spent, and the total refuses every site once it is.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-budget-share.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { DEFAULT_DAILY_BUDGET } from '../../src/broker/grants/code-grant-storage.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { entryPath, openIntegrations } from '../support/integrations-page-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answeringWith, questionGone } from '../support/question-support.js'
import { unhandled } from './stream-support.js'
import { RELAY_CODE, callCode, launchMeter } from './meter-support.js'
import type { MeterRun } from './meter-support.js'

let run: MeterRun

beforeAll(async () => {
  run = await launchMeter({ relay: true })
}, 240_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Each ask reports 60,000 tokens: two of them cross half of the default budget, three cross the whole. */
const ASK = { report: 60_000, maxTokens: 10 }
const ANSWERED = { ok: true, value: { text: 'done', usage: { tokens: 60_000 } } }
const REFUSED = { ok: true, value: { text: 'refused: limit' } }

it('[app:use-budget-integration-share-per-site] a site that has spent half of an integration\'s daily budget through it is refused the next ask, another site and the integration\'s own ask are still answered, and the total refuses every site once it is spent', async () => {
  await run.reset()
  const first = await run.asker('share-first')
  const relay = async (who: { site: typeof first.site, view: typeof first.view }) => await callCode(who.site, who.view, RELAY_CODE, 'relay', [ASK])
  expect(DEFAULT_DAILY_BUDGET, 'the relay was given the default, whose half is a hundred thousand').toBe(200_000)

  expect(await relay(first), 'a site holding nothing of the metered group is answered by the relay that does').toEqual(ANSWERED)
  expect(await relay(first), 'sixty thousand is under a hundred thousand, so this ask is answered although it takes the site past its share').toEqual(ANSWERED)
  expect(await answeringWith(run.app, 'Keep the limit', relay(first)), 'the site has spent its share of the relay\'s day: the person is asked about the site\'s figure and keeps it').toEqual(REFUSED)
  expect(await relay(first), 'and stays refused').toEqual(REFUSED)
  expect((await run.state()).asked, 'the meter was asked for the two answered asks and for no refused one').toEqual(['spend', 'spend'])

  const second = await run.asker('share-second')
  expect(await relay(second), 'another site has a share of its own').toEqual(ANSWERED)
  expect(await run.relayOwn(ASK), 'the relay\'s own ask has no share to spend, and answers until the total is').toEqual({ text: 'done', usage: { tokens: 60_000 } })
  expect((await run.state()).asked).toEqual(['spend', 'spend', 'spend', 'spend'])

  expect(await relay(second), 'the second site is under its share, but the day of the relay is spent').toEqual(REFUSED)
  const third = await run.asker('share-third')
  expect(await relay(third), 'and so is a site that spent nothing').toEqual(REFUSED)
  expect(await run.relayOwn(ASK), 'and the relay\'s own ask').toEqual({ text: 'refused: limit' })
  expect(await questionGone(run.app), 'the total is the relay\'s own budget: nothing of it was put to the person').toBe(true)
  expect((await run.state()).asked, 'the meter was asked for four answers and for none after the day was spent').toEqual(['spend', 'spend', 'spend', 'spend'])

  const page = await openIntegrations(run.app, run.chrome, entryPath('https://meters.eth#relay'))
  await page.waitForSelector('#section-budgets li.budget')
  expect(await page.locator('#section-budgets li.budget .budget-use').textContent(), 'the integration\'s page shows its total').toBe('240,000 of 200,000 tokens used today')
  expect(await page.locator('#section-budgets').textContent(), 'and names no site that spent it').not.toMatch(/share-(first|second|third)|127\.0\.0\.1/)
  for (const who of [first, second, third]) expect(unhandled(who.view)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
