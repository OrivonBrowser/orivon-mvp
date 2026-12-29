// A metered group's grant carries a daily budget that the browser counts and enforces. The standard and the page that answers it are the
// fixture of test/apps/integrations/meter-site/ (one group, `spend`, metered in tokens); each asker is a bare site of its own, granted the
// group under a budget as an Allow would, so each starts the day with nothing spent. A call counts what the provider reports it used, else
// what the request bounds it at and the input it carries, and a stream cancelled or cut off counts that in full; a call that finds the day's
// budget spent is refused `limit` with the reason `budget` and never reaches the page that answers; a call under way when the budget is crossed finishes.
// A site open in a tab is first asked whether to raise the limit (test/integrations/e2e-site-model-limit-question.test.ts), so here every such question
// is answered Keep the limit, which refuses the call as before.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-budget.test.ts
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answerEveryQuestion } from '../support/question-support.js'
import { cancelRun, ended, runWhen, startRun, unhandled } from './stream-support.js'
import { METER_CODE, callMeter, launchMeter, providerWhen, streamMeter } from './meter-support.js'
import type { MeterRun } from './meter-support.js'

let run: MeterRun
let keeping: ReturnType<typeof answerEveryQuestion>

beforeAll(async () => {
  run = await launchMeter()
  keeping = answerEveryQuestion(run.app)
}, 240_000)

afterAll(async () => {
  keeping?.stop()
  expect(keeping?.seen.map((question) => question.title), 'the only questions the specs let through were the limit question').toEqual((keeping?.seen ?? []).map(() => 'A site reached its daily limit'))
  await run?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const BUDGET_SPENT = { ok: false, code: 'limit', reason: 'budget' }

it('[app:use-budget-refuses-spent-day] a site spends the daily budget of a metered group over several calls, the call that crosses it is answered, the next fails limit with the reason budget without reaching the provider, a function the group does not meter still answers, and another site has a day of its own', async () => {
  await run.reset()
  const spender = await run.consumer('meter-spender', 100)
  const request = { report: 30, maxTokens: 60 }

  for (let call = 0; call < 3; call++) {
    expect(await callMeter(spender.site, spender.view, 'spend', [request])).toEqual({ ok: true, value: { text: 'done', usage: { tokens: 30 } } })
  }
  expect(await callMeter(spender.site, spender.view, 'spend', [request]), 'ninety is under the budget, so this call is answered although it takes the day past it').toMatchObject({ ok: true })

  expect(await callMeter(spender.site, spender.view, 'spend', [request])).toEqual(BUDGET_SPENT)
  expect(await callMeter(spender.site, spender.view, 'spend', [request]), 'and stays refused').toEqual(BUDGET_SPENT)
  expect((await run.state()).asked, 'the provider was asked for the four answered calls and for no refused one').toEqual(['spend', 'spend', 'spend', 'spend'])

  expect(await callMeter(spender.site, spender.view, 'free', []), 'a function the group does not meter is not refused').toEqual({ ok: true, value: 1 })

  const other = await run.consumer('meter-other', 100)
  expect(await callMeter(other.site, other.view, 'spend', [request]), 'another site has a day of its own').toMatchObject({ ok: true })
  expect(unhandled(spender.view)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:use-budget-counts-bound-without-usage] a call whose answer says nothing of what it used counts the most its request allowed, so the budget runs out all the same', async () => {
  await run.reset()
  const quiet = await run.consumer('meter-quiet', 100)

  expect(await callMeter(quiet.site, quiet.view, 'silent', [{ maxTokens: 60 }])).toEqual({ ok: true, value: { text: 'done' } })
  expect(await callMeter(quiet.site, quiet.view, 'silent', [{ maxTokens: 60 }]), 'the first counted its bound of sixty and a few bytes of request, under the budget, so this one is answered').toMatchObject({ ok: true })
  expect(await callMeter(quiet.site, quiet.view, 'silent', [{ maxTokens: 60 }]), 'twice that is not').toEqual(BUDGET_SPENT)
  expect((await run.state()).asked).toEqual(['silent', 'silent'])
}, QA_TEST_TIMEOUT_MS)

it('[app:use-budget-stream-counts-reported-usage] a stream counts the usage its final value reports, not the bound of its request, and a stream that finds the budget spent fails limit with the reason budget before the provider is asked', async () => {
  await run.reset()
  const reader = await run.consumer('meter-reader', 100)
  const request = { report: 40, maxTokens: 80, items: 3, everyMs: 10 }

  for (let call = 0; call < 3; call++) {
    const read = await streamMeter(reader.site, reader.view, 'stream', [request])
    expect(read.items).toEqual(['word 0', 'word 1', 'word 2'])
    expect(read.outcome).toEqual({ ok: true, value: { usage: { tokens: 40 } } })
  }
  const refused = await streamMeter(reader.site, reader.view, 'stream', [request])
  expect(refused).toEqual({ items: [], outcome: BUDGET_SPENT })
  expect((await run.state()).asked, 'counting the bound of each stream would have refused the third').toEqual(['stream', 'stream', 'stream'])
  expect(unhandled(reader.view)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:use-budget-cancelled-stream-counts-in-full] a stream the page cancels counts what its request allowed, whatever it had read, so the next call finds the budget spent', async () => {
  await run.reset()
  const canceller = await run.consumer('meter-canceller', 70)

  await startRun(canceller.site, canceller.view, 'cancelled', METER_CODE, 'stream', [{ report: 5, maxTokens: 80, items: 1000, everyMs: 50 }], { watchResult: true })
  await runWhen(canceller.site, canceller.view, 'cancelled', (seen) => seen.items.length >= 2)
  await cancelRun(canceller.site, canceller.view, 'cancelled')
  const cancelled = await runWhen(canceller.site, canceller.view, 'cancelled', (seen) => ended(seen) && seen.result !== 'pending')
  expect(cancelled.result).toEqual({ ok: false, code: 'closed' })
  await providerWhen(run, (state) => state.cancelled.includes('stream'))

  expect(await callMeter(canceller.site, canceller.view, 'spend', [{ report: 1, maxTokens: 10 }]), 'two words are far under seventy, the eighty it could have used and the request it carried are not').toEqual(BUDGET_SPENT)
  expect((await run.state()).asked, 'the provider was asked for the stream and for nothing after it').toEqual(['stream'])
  expect(unhandled(canceller.view)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

/** Starts a stream that reads one word of a request with the given pad and cancels it, as the page of `who` does; the provider is told to stop. */
async function cancelAfterFirstWord (who: { site: AppServer, view: Page }, pad: string | undefined, cancelled: number): Promise<void> {
  const request = { report: 5, maxTokens: 1, items: 1000, everyMs: 50, ...(pad === undefined ? {} : { pad }) }
  await startRun(who.site, who.view, 'cancelled', METER_CODE, 'stream', [request], { watchResult: true })
  await runWhen(who.site, who.view, 'cancelled', (seen) => seen.items.length >= 1)
  await cancelRun(who.site, who.view, 'cancelled')
  const finished = await runWhen(who.site, who.view, 'cancelled', (seen) => ended(seen) && seen.result !== 'pending')
  expect(finished.result).toEqual({ ok: false, code: 'closed' })
  await providerWhen(run, (state) => state.cancelled.length >= cancelled)
}

it('[app:use-budget-cancelled-call-counts-its-input] a call that names one token of output and carries a large request, cancelled after its first item, counts the request it carried, so the next call finds the budget spent; the same call with a small request does not', async () => {
  await run.reset()
  const large = await run.consumer('meter-large', 50_000)
  await cancelAfterFirstWord(large, 'x'.repeat(60_000), 1)
  expect(await callMeter(large.site, large.view, 'spend', [{ report: 1, maxTokens: 10 }]), 'one token of output and sixty thousand bytes of request are over fifty thousand').toEqual(BUDGET_SPENT)
  expect(unhandled(large.view)).toEqual([])

  const small = await run.consumer('meter-small', 50_000)
  await cancelAfterFirstWord(small, undefined, 2)
  expect(await callMeter(small.site, small.view, 'spend', [{ report: 1, maxTokens: 10 }]), 'the same call with no request to speak of is nowhere near it').toMatchObject({ ok: true })
  expect((await run.state()).asked, 'the provider was asked for the two streams and for the one call that was not refused').toEqual(['stream', 'stream', 'spend'])
  expect(unhandled(small.view)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
