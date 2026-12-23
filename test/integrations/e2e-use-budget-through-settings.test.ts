// The person sees and changes what a site may spend through an integration after the question. The relay of test/apps/integrations/meter-site/
// answers a code of its own and asks the metered group inside the calls it answers. A site that holds the relay's code is listed in Settings >
// Web3sites with a line under "Daily limits": the metered group through the relay by its installed name, the day's use the site made through it
// against the figure it is held to, and a box with Set. A site whose question was left at its start is shown the share it is held to and told so;
// a number set there applies from the next call, keeps the day's use, and is never no limit. The report states the use against the figure and
// names neither the site nor the relay.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-budget-through-settings.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Locator, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, answeringWith, noNativeDialogs, stubNativeDialogs, typeAmount, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { openWeb3site } from '../support/web3sites-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { openSite } from './code-support.js'
import { METER_CODE, RELAY_CODE, callCode, launchMeter, relayEntry, relayUse, setRelayLimit } from './meter-support.js'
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

/** Each ask reports 60,000 tokens: the relay has no limit until the person sets one, and a site is held to half of the default, 200,000 tokens, until a figure is set for it. */
const ASK = { report: 60_000, maxTokens: 10 }
const ANSWERED = { ok: true, value: { text: 'done', usage: { tokens: 60_000 } } }
const REFUSED = { ok: true, value: { text: 'refused: limit' } }

/** The line the site's panel draws for the metered group the relay spends. */
const LINE = `li.budget[data-budget="${METER_CODE}|spend|through"]`
const WORDS = 'Metered tokens (spend) through Relay node'
const UNSET = 'You have not set a limit for this site: it is held to half of the integration\'s daily limit.'
const UNSET_NO_LIMIT = 'You have not set a limit for this site, and the integration has none: it is held to half of the default daily limit.'

const useOf = async (line: Locator): Promise<string> => (await line.locator('.budget-use').textContent()) ?? ''

const activeTab = async (): Promise<number> => await run.chrome.evaluate(() => Array.from(document.querySelectorAll('.tab')).findIndex((tab) => tab.classList.contains('active')))

async function showTab (index: number): Promise<void> {
  await run.chrome.evaluate((at) => { document.querySelectorAll<HTMLElement>('.tab')[at]?.click() }, index)
  expect(await waitFor(async () => await activeTab() === index), `tab ${String(index)} is in front`).toBe(true)
}

/**
 * A call past a site's spent limit asks the person over the site's own tab, and a tab that is not in front keeps its question until the person comes
 * back to it: the site's tab is brought to the front for the call and the person keeps the limit, then the tab that was in front returns.
 */
async function refusedKeeping<T> (siteTab: number, call: () => Promise<T>): Promise<T> {
  const was = await activeTab()
  await showTab(siteTab)
  try {
    return await answeringWith(run.app, 'Keep the limit', call())
  } finally {
    await showTab(was)
  }
}

/** Opens the panel of `site` in Settings and returns its line through the relay. */
async function lineOf (id: string): Promise<{ settings: Page, line: Locator }> {
  const settings = await openSettings(run.app, run.chrome, '/apps')
  const row = await openWeb3site(settings, id)
  const line = row.locator(LINE)
  await line.waitFor()
  return { settings, line }
}

/** Types `text` into the line's box and presses Set, then waits for the line to read back `use`. */
async function setFigure (line: Locator, text: string, use: string): Promise<void> {
  await line.locator('.budget-input').fill(text)
  await line.getByRole('button', { name: /^Set the daily limit/ }).click()
  expect(await waitFor(async () => await useOf(line) === use), `the line reads ${use} once main has answered`).toBe(true)
}

it('[app:use-budget-through-integration-in-settings] the panel of a site lists what it used through the relay against the figure it set in its question, names the relay as it is installed, and a figure set there applies from the next call and keeps the day\'s use', async () => {
  await run.reset()
  const { site, view } = await openSite(run.app, run.chrome, 'panel-figure')
  const siteTab = await activeTab()
  const asked = askUseTracked(site, view, [RELAY_CODE])
  const panel = await waitQuestion(run.app)
  await panel.waitForSelector('.q:not(.arming)')
  const rows = await readRows(panel)
  expect(await typeAmount(panel, rows[0]?.id ?? '', '50,000')).toBe('50,000')
  await answerQuestion(run.app, 'Allow on this site')
  expect(await asked.outcome).toMatchObject({ handles: [{ code: RELAY_CODE }] })
  expect(await callCode(site, view, RELAY_CODE, 'relay', [ASK])).toEqual(ANSWERED)
  expect(await refusedKeeping(siteTab, () => callCode(site, view, RELAY_CODE, 'relay', [ASK])), 'sixty thousand is past the fifty the person set, the person keeping it when asked').toEqual(REFUSED)

  const { settings, line } = await lineOf('panel-figure')
  expect(await line.locator('.budget-words').textContent(), 'the metered group through the relay by the name it is installed under').toBe(WORDS)
  expect(await useOf(line), 'the use the site made through it, against the figure the person set').toBe('60,000 of 50,000 tokens used today')
  expect(await line.locator('.budget-note').count(), 'the person set it, so nothing says otherwise').toBe(0)
  expect(await line.locator('.budget-input').inputValue()).toBe('50,000')
  expect(await line.locator('.budget-after').textContent()).toBe('tokens a day')
  expect(await line.locator('.budget-input').getAttribute('placeholder'), 'the box cannot be emptied for no limit').toBeNull()
  expect(await line.textContent(), 'no id of the relay is on the line').not.toMatch(/integration:|#relay|relay\.html/)

  await line.locator('.budget-input').fill('0')
  await expect.poll(async () => await line.locator('.budget-hint').isVisible()).toBe(true)
  const set = line.getByRole('button', { name: /^Set the daily limit/ })
  expect(await set.isDisabled(), 'a number under the floor is never sent').toBe(true)
  await line.locator('.budget-input').fill('')
  expect(await set.isDisabled(), 'an empty box is no answer on this line, and no limit is not one').toBe(true)
  await line.locator('.budget-input').fill('2,000,000,000')
  expect(await set.isDisabled()).toBe(true)

  await setFigure(line, '100,000', '60,000 of 100,000 tokens used today')
  expect(await callCode(site, view, RELAY_CODE, 'relay', [ASK]), 'raised, the next call is answered').toEqual(ANSWERED)
  expect(await refusedKeeping(siteTab, () => callCode(site, view, RELAY_CODE, 'relay', [ASK])), 'and refused once the new figure is used, the person keeping it when asked').toEqual(REFUSED)

  await setFigure(line, '10,000', '120,000 of 10,000 tokens used today')
  expect(await refusedKeeping(siteTab, () => callCode(site, view, RELAY_CODE, 'relay', [ASK])), 'lowered below the day\'s use, the next call is refused at once, the person keeping the new figure when asked').toEqual(REFUSED)

  const forged = await settings.evaluate(async (request) => {
    const bridge = (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal
    const base = { type: 'setBudgetThrough', origin: request.origin, code: request.code, group: 'spend' }
    return [
      await bridge.request('apps', { ...base, dailyBudget: null }),
      await bridge.request('apps', { ...base, dailyBudget: 'no limit' }),
      await bridge.request('apps', { ...base, dailyBudget: 0 }),
      await bridge.request('apps', { ...base, group: 'other', dailyBudget: 5000 }),
      await bridge.request('apps', { ...base, origin: 'https://nobody.example', dailyBudget: 5000 })
    ]
  }, { origin: site.origin, code: METER_CODE })
  expect(forged, 'no limit in either form, a figure under the floor, a group no line is drawn for and a site that holds nothing are all refused by main').toEqual(Array.from({ length: 5 }, () => ({ ok: false })))
  expect(await useOf(line), 'and the figure is as it was').toBe('120,000 of 10,000 tokens used today')
  expect(await noNativeDialogs(run.app)).toEqual([])
  await site.close()
}, QA_TEST_TIMEOUT_MS)

it('[app:use-budget-through-integration-in-settings] [app:site-model-limit-keep] a site whose figure nobody set is shown the share it is held to and told so, and setting a number there replaces the share', async () => {
  await run.reset()
  const { site, view } = await run.asker('panel-share')
  const siteTab = await activeTab()
  expect(await callCode(site, view, RELAY_CODE, 'relay', [ASK])).toEqual(ANSWERED)

  const { line } = await lineOf('panel-share')
  expect(await line.locator('.budget-words').textContent()).toBe(WORDS)
  expect(await useOf(line), 'half of the default, as the relay has no limit').toBe('60,000 of 100,000 tokens used today')
  expect(await line.locator('.budget-note').textContent(), 'the line does not claim a number the person never set, and says the relay has no limit').toBe(UNSET_NO_LIMIT)
  expect(await line.locator('.budget-input').inputValue()).toBe('100,000')
  expect(await line.getByRole('button', { name: /^Set the daily limit/ }).isDisabled(), 'the share is not a change').toBe(true)

  const entry = await relayEntry(run)
  const spent = /^([\d,]+) /.exec(await relayUse(entry))?.[1] ?? ''
  await setRelayLimit(entry, '400,000', `${spent} of 400,000 tokens used today`)
  const limited = await lineOf('panel-share')
  expect(await useOf(limited.line), 'with a limit on the relay, half of it').toBe('60,000 of 200,000 tokens used today')
  expect(await limited.line.locator('.budget-note').textContent(), 'and the line says the share is of the integration\'s limit').toBe(UNSET)
  expect(await limited.line.locator('.budget-input').inputValue()).toBe('200,000')
  await setRelayLimit(await relayEntry(run), '', `${spent} tokens used today (no limit)`)

  const back = await lineOf('panel-share')
  expect(await useOf(back.line), 'and the share is half of the default again once the limit is taken off').toBe('60,000 of 100,000 tokens used today')
  await setFigure(back.line, '30,000', '60,000 of 30,000 tokens used today')
  expect(await back.line.locator('.budget-note').count(), 'now it is a number the person set').toBe(0)
  // Settings is in front, so the site's own tab keeps its question out of sight and nobody answers it: the wait ends a moment before the deadline in the
  // budget refusal, never `timeout`, and nothing is kept for the day, so the next call asks again.
  expect(await callCode(site, view, RELAY_CODE, 'relay', [ASK]), 'a question nobody answers ends in the budget refusal').toEqual(REFUSED)
  expect(await refusedKeeping(siteTab, () => callCode(site, view, RELAY_CODE, 'relay', [ASK])), 'the figure holds from the next call, the person keeping it when asked').toEqual(REFUSED)
  await site.close()
}, QA_TEST_TIMEOUT_MS)

it('orivon://report states a site\'s use through the relay against its figure, whether the person set it, and names neither the site nor the relay', async () => {
  await run.reset()
  const { site, view } = await run.asker('panel-report')
  expect(await callCode(site, view, RELAY_CODE, 'relay', [ASK]), 'the relay has room left in its day, so a site held to the share is answered').toEqual(ANSWERED)

  await run.chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  expect(await waitFor(() => run.app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed()))).toBe(true)
  const page = run.app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
  await page.waitForSelector('#report-what')
  let metered: Array<Record<string, unknown>> = []
  expect(await waitFor(async () => {
    const text = await page.locator('#report-preview').textContent() ?? ''
    if (text === '') return false // The report is written a moment after its page shows.
    const report = JSON.parse(text) as { diagnostics?: { browser?: { metered?: Array<Record<string, unknown>> } } | null }
    metered = report.diagnostics?.browser?.metered ?? []
    return metered.some((reading) => reading['kind'] === 'site-through-integration' && reading['figure'] === 'unasked')
  })).toBe(true)
  const through = metered.filter((reading) => reading['kind'] === 'site-through-integration')
  expect(through.map((reading) => reading['figure']).sort(), 'two sites set a figure, one never did').toEqual(['set', 'set', 'unasked'])
  expect(through.find((reading) => reading['figure'] === 'unasked'), 'the share of the default, as the relay has no limit, and what the site used').toEqual({ kind: 'site-through-integration', code: METER_CODE, group: 'spend', used: 60_000, budget: 100_000, refused: 0, figure: 'unasked' })
  expect(through.map((reading) => Object.keys(reading).sort()), 'numbers, a kind and whether the figure was set, nothing else').toEqual(through.map(() => ['budget', 'code', 'figure', 'group', 'kind', 'refused', 'used']))
  expect(JSON.stringify(metered)).not.toMatch(/127\.0\.0\.1|panel-|relay|integration:/i)
  await site.close()
}, QA_TEST_TIMEOUT_MS)
