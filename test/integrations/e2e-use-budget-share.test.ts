// An installed integration that spends a metered group for the sites that call it has no daily budget of its own until the person sets one, and a
// site that calls it is held to a figure of its own either way. The relay of test/apps/integrations/meter-site/ asks the metered group inside the calls it
// answers, so each ask serves the site that called the relay; the sites here hold the relay's `ask` with no figure of their own (a dev grant is no answer
// to the question that asks one, e2e-use-budget-through.test.ts is), so a site is held to half of the browser's default budget, 100,000 tokens, whatever
// the relay's budget is. With the limit the person set on the relay (200,000), a site that has spent half through the relay is refused the next ask with
// the words of a spent day, another site is still answered, the relay's own ask answers until the total is spent, and the total refuses every site once it is.
// With the limit taken off, the same sites are still held to their share, and neither the total nor the relay's own ask is ever refused.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-budget-share.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { DEFAULT_DAILY_BUDGET } from '../../src/broker/grants/code-grant-storage.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { entryPath, openIntegrations } from '../support/integrations-page-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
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

const RELAY_ENTRY = entryPath('https://meters.eth#relay')
const ROW = '#section-budgets li.budget'

/** The relay's entry in Integrations, loaded afresh so that it draws the day's use as it stands. */
async function relayPage (): Promise<Page> {
  const page = await openIntegrations(run.app, run.chrome, RELAY_ENTRY)
  await page.reload()
  await page.waitForLoadState('load')
  await page.waitForSelector(ROW)
  return page
}

const useOf = async (page: Page): Promise<string> => (await page.locator(`${ROW} .budget-use`).textContent()) ?? ''

/** Sets the relay's daily limit on its entry, or takes it off with an empty box, and waits for the row to say so. */
async function setLimit (page: Page, text: string, shows: string): Promise<void> {
  const row = page.locator(ROW)
  await row.locator('.budget-input').fill(text)
  const set = row.getByRole('button', { name: /^Set the daily limit/ })
  await waitFor(async () => await set.isEnabled())
  await set.click()
  expect(await waitFor(async () => (await useOf(page)) === shows, 30_000), `the row reads ${shows}`).toBe(true)
}

/** Each ask reports 60,000 tokens: two of them cross half of the default budget, three cross the whole. */
const ASK = { report: 60_000, maxTokens: 10 }
const ANSWERED = { ok: true, value: { text: 'done', usage: { tokens: 60_000 } } }
const REFUSED = { ok: true, value: { text: 'refused: limit' } }

it('[app:use-budget-integration-share-per-site] with a limit the person set, a site that has spent half of an integration\'s daily budget through it is refused the next ask, another site and the integration\'s own ask are still answered, and the total refuses every site once it is spent', async () => {
  await run.reset()
  const entry = await relayPage()
  expect(await useOf(entry), 'the relay holds no limit until one is set').toBe('0 tokens used today (no limit)')
  await setLimit(entry, '200,000', '0 of 200,000 tokens used today')
  const first = await run.asker('share-first')
  const relay = async (who: { site: typeof first.site, view: typeof first.view }) => await callCode(who.site, who.view, RELAY_CODE, 'relay', [ASK])
  expect(DEFAULT_DAILY_BUDGET, 'the limit the person set is the default, whose half is a hundred thousand').toBe(200_000)

  expect(await relay(first), 'a site holding nothing of the metered group is answered by the relay that does').toEqual(ANSWERED)
  expect(await relay(first), 'sixty thousand is under a hundred thousand, so this ask is answered although it takes the site past its share').toEqual(ANSWERED)
  expect(await relay(first), 'the site has spent its share of the relay\'s day').toEqual(REFUSED)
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
  expect((await run.state()).asked, 'the meter was asked for four answers and for none after the day was spent').toEqual(['spend', 'spend', 'spend', 'spend'])

  const page = await relayPage()
  expect(await useOf(page), 'the integration\'s page shows its total').toBe('240,000 of 200,000 tokens used today')
  expect(await page.locator('#section-budgets').textContent(), 'and names no site that spent it').not.toMatch(/share-(first|second|third)|127\.0\.0\.1/)
  for (const who of [first, second, third]) expect(unhandled(who.view)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:use-budget-integration-with-no-limit-holds-a-site-to-its-share] with no limit on the integration a site is still held to half of the default budget through it, and neither the integration\'s own ask nor another site is ever refused for the total', async () => {
  await run.reset()
  const entry = await relayPage()
  await setLimit(entry, '', '240,000 tokens used today (no limit)')
  const first = await run.asker('nolimit-first')
  const relay = async (who: { site: typeof first.site, view: typeof first.view }) => await callCode(who.site, who.view, RELAY_CODE, 'relay', [ASK])

  expect(await relay(first), 'a site is answered under its share').toEqual(ANSWERED)
  expect(await relay(first), 'and past it, once, as sixty thousand is under a hundred thousand').toEqual(ANSWERED)
  expect(await relay(first), 'the site has spent its share, though the relay has no limit').toEqual(REFUSED)
  expect(await relay(first), 'and stays refused').toEqual(REFUSED)
  expect((await run.state()).asked, 'the meter was asked for the two answered asks only').toEqual(['spend', 'spend'])

  const second = await run.asker('nolimit-second')
  expect(await relay(second), 'another site has a share of its own').toEqual(ANSWERED)
  for (let call = 0; call < 3; call += 1) expect(await run.relayOwn(ASK), 'the relay\'s own ask is answered, past 200,000 tokens in the day').toEqual({ text: 'done', usage: { tokens: 60_000 } })
  expect(await relay(second), 'the second site is under its share and the day of the relay is not capped').toEqual(ANSWERED)
  expect((await run.state()).asked, 'the meter was asked for every answered ask and for none refused').toEqual(Array.from({ length: 7 }, () => 'spend'))

  const page = await relayPage()
  expect(await useOf(page), 'the integration\'s page shows its total with no limit').toBe('660,000 tokens used today (no limit)')
  expect(await page.locator('#section-budgets').textContent(), 'and names no site that spent it').not.toMatch(/nolimit-(first|second)|127\.0\.0\.1/)
  for (const who of [first, second]) expect(unhandled(who.view)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
