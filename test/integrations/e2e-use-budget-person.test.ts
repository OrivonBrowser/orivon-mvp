// The person sees and sets the daily budget of a metered group where it is granted and where it is held. A site that asks for the metered
// group of test/apps/integrations/meter-site/ draws a question with the budget in the meter's unit and a box to change it before Allow;
// the number the person leaves there is the budget the site spends against. The Web3sites section of Settings shows the day's use
// against the budget and the calls refused, and a number set there is the budget from the next call on. The report counts the budgets
// set for each kind of holder and names neither the holder nor a number.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-budget-person.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, answeringWith, noNativeDialogs, questionGone, readAmounts, readQuestion, stubNativeDialogs, typeAmount, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, waitFor } from '../support/smoke-helpers.mjs'
import { readReportPreview } from '../support/report-preview.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { METER_CODE, callMeter, launchMeter } from './meter-support.js'
import type { MeterRun } from './meter-support.js'
import { openSite } from './code-support.js'
import { askUseTracked, readRows } from './use-support.js'

let run: MeterRun

beforeAll(async () => {
  run = await launchMeter()
  await stubNativeDialogs(run.app)
}, 240_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const BUDGET_SPENT = { ok: false, code: 'limit', reason: 'budget' }
const SIXTY = { report: 60, maxTokens: 60 }
const LIMIT = 'li.budget[data-budget="METER_0_1@meters.eth|spend"]'

it('[app:use-budget-asked-in-question] the question for a metered group says the budget in the meter\'s unit with a box to change it, keeps a number outside the bounds out, and the number left there is the budget the site spends against', async () => {
  await run.reset()
  const { site, view } = await openSite(run.app, run.chrome, 'meter-asker')
  const asked = askUseTracked(site, view, [METER_CODE])
  const panel = await waitQuestion(run.app)
  await panel.waitForSelector('.q:not(.arming)')

  const rows = await readRows(panel)
  expect(rows.map((row) => [row.tag, row.words])).toEqual([[METER_CODE, 'Spend tokens']])
  expect(await readAmounts(panel), 'the default is what the question starts from').toEqual([{ choice: rows[0]?.id, before: 'Up to', value: '200,000', after: 'tokens a day', disabled: false }])
  expect((await readQuestion(panel)).buttons).toContain('Allow on this site')

  expect(await typeAmount(panel, rows[0]?.id ?? '', '5,000,000,000'), 'a number over the ceiling is put back to it').toBe('1,000,000,000')
  expect(await typeAmount(panel, rows[0]?.id ?? '', '0'), 'and one under the floor to the floor').toBe('1')
  expect(await typeAmount(panel, rows[0]?.id ?? '', '50.000'), 'a dot that groups thousands is read as thousands, as the comma is').toBe('50,000')

  const box = panel.locator('.q-amount-input')
  const allow = panel.locator('.q .btn-row .btn', { hasText: 'Allow on this site' })
  expect(await typeAmount(panel, rows[0]?.id ?? '', 'lots'), 'text that is no number stays as typed, and is not put back to the default').toBe('lots')
  expect(await box.getAttribute('aria-invalid')).toBe('true')
  expect(await panel.locator('.q-amount-problem').textContent(), 'the box says what it wants').toBe('Enter a whole number from 1 to 1,000,000,000.')
  expect(await allow.getAttribute('aria-disabled'), 'the button that grants says it waits, and why').toBe('true')
  expect(await allow.getAttribute('title')).toBe('Enter a whole number from 1 to 1,000,000,000.')
  await panel.waitForSelector('.q:not(.arming)')
  const at = await allow.boundingBox()
  await panel.mouse.click((at?.x ?? 0) + (at?.width ?? 0) / 2, (at?.y ?? 0) + (at?.height ?? 0) / 2)
  await panel.waitForFunction(() => document.activeElement?.classList.contains('q-amount-input') === true)
  await new Promise((resolve) => setTimeout(resolve, ABSENCE_SETTLE_MS))
  expect(await questionGone(run.app), 'a press on it grants nothing: the question is still there, with the keyboard back in the box').toBe(false)
  expect(await box.inputValue(), 'with the text as it was typed').toBe('lots')
  expect(await typeAmount(panel, rows[0]?.id ?? '', '100'), 'the person lowers it').toBe('100')
  expect(await allow.getAttribute('aria-disabled'), 'and the button is ready again').toBeNull()
  await answerQuestion(run.app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: METER_CODE }] })

  expect(await callMeter(site, view, 'spend', [SIXTY])).toMatchObject({ ok: true })
  expect(await callMeter(site, view, 'spend', [SIXTY]), 'sixty is under the hundred the person set, so this one is answered although it takes the day past it').toMatchObject({ ok: true })
  expect(await answeringWith(run.app, 'Keep the limit', callMeter(site, view, 'spend', [SIXTY])), 'the budget the person set, not the default, is what was spent: the site is asked, and the person keeps it').toEqual(BUDGET_SPENT)
  expect((await run.state()).asked, 'the provider was asked for the two answered calls and for no refused one').toEqual(['spend', 'spend'])
  expect(await noNativeDialogs(run.app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:use-budget-held-in-settings] the Web3sites section shows the day\'s use against the budget and the calls refused, a number outside the bounds is not sent, and the number set there is the budget from the next call on', async () => {
  await run.reset()
  const { site, view } = await run.consumer('meter-raiser', 100)
  expect(await callMeter(site, view, 'spend', [SIXTY])).toMatchObject({ ok: true })
  expect(await callMeter(site, view, 'spend', [SIXTY])).toMatchObject({ ok: true })
  expect(await answeringWith(run.app, 'Keep the limit', callMeter(site, view, 'spend', [SIXTY])), 'the person keeps the limit when asked').toEqual(BUDGET_SPENT)

  const settings = await openSettings(run.app, run.chrome, '/apps')
  const row = await openWeb3site(settings, 'Behaviour meter-raiser')
  const limit = row.locator(LIMIT)
  await limit.waitFor()
  expect(await limit.locator('.budget-words').textContent()).toBe('Metered tokens (spend)')
  expect(await limit.locator('.budget-use').textContent()).toBe('120 of 100 tokens used today')
  expect(await limit.locator('.budget-refused').textContent()).toBe('1 call refused today for the limit')
  expect(await limit.locator('.budget-input').inputValue()).toBe('100')

  const box = limit.locator('.budget-input')
  const set = limit.getByRole('button', { name: /^Set the daily limit/ })
  await box.fill('0')
  await expect.poll(async () => await limit.locator('.budget-hint').isVisible()).toBe(true)
  expect(await set.isDisabled(), 'a number outside the bounds cannot be sent').toBe(true)
  await box.fill('2,000,000,000')
  expect(await set.isDisabled()).toBe(true)

  await box.fill('1,000')
  expect(await set.isDisabled()).toBe(false)
  await set.click()
  await waitFor(async () => (await limit.locator('.budget-use').textContent()) === '120 of 1,000 tokens used today')
  expect(await limit.locator('.budget-use').textContent(), 'applied at once, read back from main').toBe('120 of 1,000 tokens used today')

  expect(await callMeter(site, view, 'spend', [SIXTY]), 'the next call passes under the raised budget').toMatchObject({ ok: true })
  expect(await noNativeDialogs(run.app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('orivon://report states how many budgets were set for each kind of holder, and names neither the holder nor a number', async () => {
  await run.chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  expect(await waitFor(() => run.app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed()))).toBe(true)
  const page = run.app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
  await page.waitForSelector('#report-what')
  let browser: { budgetChanges?: unknown } | undefined
  expect(await waitFor(async () => {
    const { report } = await readReportPreview<{ diagnostics?: { browser?: { budgetChanges?: unknown } } | null }>(page)
    browser = report?.diagnostics?.browser
    return browser?.budgetChanges !== undefined
  })).toBe(true)
  const changes = browser?.budgetChanges as Array<Record<string, unknown>>
  expect(changes.map((entry) => Object.keys(entry).sort()), 'a kind and a count, nothing else').toEqual(changes.map(() => ['changes', 'kind']))
  expect(changes.find((entry) => entry['kind'] === 'site'), 'the budgets set in the question, by the grant and in Settings are counted for sites').toMatchObject({ kind: 'site', changes: expect.any(Number) as number })
  expect(JSON.stringify(changes)).not.toMatch(/127\.0\.0\.1|meter-/)
}, QA_TEST_TIMEOUT_MS)
