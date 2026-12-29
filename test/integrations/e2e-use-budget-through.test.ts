// What a site may use of an integration's daily budget is asked in the site's own question and is the number the site is held to. The relay of
// test/apps/integrations/meter-site/ answers a code of its own and asks the metered group inside the calls it answers, so a site that asks for
// the relay's code draws a question with a box: the unit the relay spends, the relay by its name, a start that holds a site to what it was
// held to before the box existed. The number left there is the most the site spends through the relay in a day, whatever half of the relay's
// budget comes to; a limit the person sets on the relay still refuses every site once it is spent.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-budget-through.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, answeringWith, noNativeDialogs, readAmounts, readQuestion, stubNativeDialogs, typeAmount, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { openSite } from './code-support.js'
import { RELAY_CODE, callCode, launchMeter, relayEntry, setRelayLimit } from './meter-support.js'
import type { MeterRun } from './meter-support.js'
import { askUseTracked, readRows } from './use-support.js'

let run: MeterRun

beforeAll(async () => {
  run = await launchMeter({ relay: true })
  await stubNativeDialogs(run.app)
}, 240_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Each ask reports 60,000 tokens: the relay has no limit of its own until the person sets one, and a site is held to half of the default, 200,000 tokens, until its question sets a figure. */
const ASK = { report: 60_000, maxTokens: 10 }
const ANSWERED = { ok: true, value: { text: 'done', usage: { tokens: 60_000 } } }
const REFUSED = { ok: true, value: { text: 'refused: limit' } }

it('[app:use-budget-asked-through-integration] the question of a code an integration answers says what the site may spend through it in the unit the integration spends and by its name, the number left there is what the site is held to, and a start left alone holds it to half of the integration\'s budget', async () => {
  await run.reset()
  const limited = await openSite(run.app, run.chrome, 'through-limited')
  const asked = askUseTracked(limited.site, limited.view, [RELAY_CODE])
  const panel = await waitQuestion(run.app)
  await panel.waitForSelector('.q:not(.arming)')

  const rows = await readRows(panel)
  expect(rows.map((row) => row.tag), 'one row, for the code the relay answers').toEqual([RELAY_CODE])
  expect(await readAmounts(panel), 'the box starts from half of the relay\'s budget, and names the relay as it is installed').toEqual([{ choice: rows[0]?.id, before: 'Up to', value: '100,000', after: 'tokens a day through Relay node', disabled: false }])
  const question = await readQuestion(panel)
  expect(rows[0]?.detail, 'the row says who answers it, by name').toContain('Answered by Relay node')
  expect(JSON.stringify([question, rows, await readAmounts(panel)]), 'and no id of the relay is anywhere in the question').not.toMatch(/integration:|#relay/)
  expect(await typeAmount(panel, rows[0]?.id ?? '', '50,000'), 'the person lowers it').toBe('50,000')
  await answerQuestion(run.app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: RELAY_CODE }] })

  expect(await callCode(limited.site, limited.view, RELAY_CODE, 'relay', [ASK])).toEqual(ANSWERED)
  expect(await answeringWith(run.app, 'Keep the limit', callCode(limited.site, limited.view, RELAY_CODE, 'relay', [ASK])), 'sixty thousand is past the fifty the person set, though under half of the relay\'s day: the person keeps the figure when asked').toEqual(REFUSED)

  const untouched = await openSite(run.app, run.chrome, 'through-untouched')
  const second = askUseTracked(untouched.site, untouched.view, [RELAY_CODE])
  const again = await waitQuestion(run.app)
  await again.waitForSelector('.q:not(.arming)')
  expect((await readAmounts(again))[0]?.value, 'the start is the same for every site').toBe('100,000')
  await answerQuestion(run.app, 'Allow on this site')
  expect(await second.outcome).toMatchObject({ handles: [{ code: RELAY_CODE }] })
  expect(await callCode(untouched.site, untouched.view, RELAY_CODE, 'relay', [ASK])).toEqual(ANSWERED)
  expect(await callCode(untouched.site, untouched.view, RELAY_CODE, 'relay', [ASK]), 'under the hundred thousand it started from').toEqual(ANSWERED)
  expect(await answeringWith(run.app, 'Keep the limit', callCode(untouched.site, untouched.view, RELAY_CODE, 'relay', [ASK])), 'and refused once it has used them, the person keeping the figure when asked').toEqual(REFUSED)
  expect(await noNativeDialogs(run.app)).toEqual([])
  await limited.site.close()
  await untouched.site.close()
}, QA_TEST_TIMEOUT_MS)

it('[app:use-budget-asked-through-integration] a site that is asked again is not asked a second time, and a limit the person set on the integration still refuses a site that has room left in its figure', async () => {
  await run.reset()
  await setRelayLimit(await relayEntry(run), '200,000', '180,000 of 200,000 tokens used today')
  const wide = await openSite(run.app, run.chrome, 'through-wide')
  const asked = askUseTracked(wide.site, wide.view, [RELAY_CODE])
  const panel = await waitQuestion(run.app)
  await panel.waitForSelector('.q:not(.arming)')
  const rows = await readRows(panel)
  expect(await typeAmount(panel, rows[0]?.id ?? '', '1,000,000'), 'a figure above the integration\'s budget is a figure all the same').toBe('1,000,000')
  await answerQuestion(run.app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: RELAY_CODE }] })

  const again = await askUseTracked(wide.site, wide.view, [RELAY_CODE]).outcome
  expect(again, 'the second ask is answered from the grant, with no question').toMatchObject({ handles: [{ code: RELAY_CODE }] })
  expect(await callCode(wide.site, wide.view, RELAY_CODE, 'relay', [ASK]), 'the relay has twenty thousand of its limit left from the sites before, so this one is answered').toEqual(ANSWERED)
  expect(await callCode(wide.site, wide.view, RELAY_CODE, 'relay', [ASK]), 'the relay\'s day of two hundred thousand is spent, whatever the site\'s figure says').toEqual(REFUSED)
  await wide.site.close()
}, QA_TEST_TIMEOUT_MS)
