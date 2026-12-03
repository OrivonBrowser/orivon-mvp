// The day's use of a metered group on the Uses page of the site info popover, and the daily budget changed there, from the real shell. A site that holds the
// person's AI model, a website or a Web3site, has under the group's switch the tokens its `respond` used today against its budget, in the words of the Web3sites
// section of Settings, and a box with Set that changes the budget from the next call on. A group given only this time shows the use and no box. The popup's
// request names no site, a number outside the bounds is never sent, and a website's budget is never no limit. The scripted models of
// test/apps/integrations/scripted-model/ answer; each site is a loopback origin, the website one never registered.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-site-info-budget.test.ts
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { startAppServer } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { answerQuestion, answeringWith, noNativeDialogs, waitQuestion } from '../support/question-support.js'
import { popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { openSettings } from '../support/web3sites-kept-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { askUseTracked, openSite } from './code-support.js'
import { MODEL_CODE, launchModels } from './model-support.js'
import type { ModelRun } from './model-support.js'
import { asking, siteRespond } from './site-models-support.js'
import type { SiteAnswer } from './site-models-support.js'
import { closeSiteInfo, openSiteInfo } from './use-support.js'

let run: ModelRun
const servers: AppServer[] = []

beforeAll(async () => {
  run = await launchModels()
}, 240_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close().catch(() => {}) }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const MODEL_ROW = `.use-row[data-code="${MODEL_CODE}"][data-group="respond"]`
const grouped = (count: number): string => count.toLocaleString('en-US')

/** An ordinary website: a loopback origin that was never registered, opened in the active tab. */
async function website (): Promise<{ site: AppServer, view: Page }> {
  const site = await startAppServer()
  servers.push(site)
  return { site, view: await visit(run.app, run.chrome, `${site.origin}/`) }
}

/** The website asks for the model and the person answers; the handle is then the page's. */
async function allowModel (site: AppServer, view: Page, answer: 'Allow on this site' | 'Only this time'): Promise<void> {
  const asked = askUseTracked(site, view, [MODEL_CODE])
  await waitQuestion(run.app)
  await answerQuestion(run.app, answer)
  expect(await asked.outcome).toMatchObject({ handles: [{ code: MODEL_CODE }] })
}

/** The tokens one answer reported using. */
function tokensOf (answer: SiteAnswer): number {
  const usage = answer.final?.['usage'] as { inputTokens: number, outputTokens: number }
  return usage.inputTokens + usage.outputTokens
}

async function respond (site: AppServer, view: Page): Promise<SiteAnswer> {
  return await siteRespond(site, view, asking('script:plain'))
}

/** The popover on its Uses page; one the shell closes as the page settles after a first visit is opened again. */
async function openUses (): Promise<Page> {
  for (let attempt = 0; ; attempt++) {
    try {
      const popup = await openSiteInfo(run.app, run.chrome)
      await popup.click('#uses-summary', { timeout: 8_000 })
      await popup.waitForSelector('#uses-list', { timeout: 8_000 })
      return popup
    } catch (error) {
      if (attempt >= 3) throw error
      await waitFor(async () => !(await popoverShown(run.app, '/site-info/')), 3_000)
    }
  }
}

interface Seen {
  readonly words: string
  readonly use: string
  readonly refused: string | null
  readonly note: string | null
  readonly box: string | null
  readonly after: string | null
  readonly setDisabled: boolean | null
  readonly hint: boolean | null
}

/** What the person reads under the AI model's row of the Uses page. */
async function seen (popup: Page): Promise<Seen> {
  return await popup.locator(MODEL_ROW).evaluate((row) => {
    const text = (selector: string): string | null => row.querySelector(selector)?.textContent ?? null
    const input = row.querySelector<HTMLInputElement>('.budget-input')
    const set = row.querySelector<HTMLButtonElement>('.budget-set .btn')
    const hint = row.querySelector<HTMLElement>('.budget-hint')
    return {
      words: text('.use-words') ?? '',
      use: text('.budget-use') ?? '',
      refused: text('.budget-refused'),
      note: text('.budget-note'),
      box: input === null ? null : input.value,
      after: text('.budget-after'),
      setDisabled: set === null ? null : set.disabled,
      hint: hint === null ? null : !hint.hidden
    }
  })
}

/** Types into the box and presses Set, then waits for the row to say the day's use against the budget main holds. */
async function setBudgetTo (popup: Page, typed: string, expectedUse: string): Promise<void> {
  await popup.fill(`${MODEL_ROW} .budget-input`, typed)
  await popup.click(`${MODEL_ROW} .budget-set .btn`)
  await popup.waitForFunction(({ selector, text }) => document.querySelector(selector)?.textContent === text, { selector: `${MODEL_ROW} .budget-use`, text: expectedUse })
}

/** What a request the popup's own page makes comes back as: whether main set it, and the budget of the row in the info it sends. */
async function sentBudget (popup: Page, code: string, group: string, dailyBudget: unknown): Promise<{ ok: boolean, budget: unknown }> {
  return await popup.evaluate(async (request) => {
    const bridge = (window as unknown as { orivonSiteInfo: { useBudget: (code: string, group: string, dailyBudget: unknown) => Promise<{ ok: boolean, info: { uses: Array<{ code: string, group: string, budget?: { budget: unknown } }> } } | null> } }).orivonSiteInfo
    const reply = await bridge.useBudget(request.code, request.group, request.dailyBudget)
    return { ok: reply?.ok === true, budget: reply?.info.uses.find((row) => row.code === request.code && row.group === request.group)?.budget?.budget }
  }, { code, group, dailyBudget })
}

it('[app:use-budget-set-from-uses-page] a website that holds the AI model has the day\'s use against its budget under its switch on the Uses page, in the words of Settings, and a lower budget set there refuses its next call and a higher one answers it', async () => {
  await run.reset()
  const { site, view } = await website()
  await allowModel(site, view, 'Allow on this site')
  const answered = await respond(site, view)
  expect(answered.error).toBeNull()
  const used = tokensOf(answered)
  expect(used).toBeGreaterThan(0)

  const popup = await openUses()
  expect(await seen(popup)).toEqual({ words: 'AI model (respond)', use: `${grouped(used)} of 200,000 tokens used today`, refused: null, note: null, box: '200,000', after: 'tokens a day', setDisabled: true, hint: false })
  expect(await popup.locator(`${MODEL_ROW} .budget-words`).count(), 'the row\'s own words name the group, so the budget does not say them again').toBe(0)
  expect(await popup.locator(`${MODEL_ROW} .budget-input`).getAttribute('aria-label'), 'a screen reader still hears which group the box is for').toBe('Daily limit of AI model (respond), in tokens')

  await setBudgetTo(popup, '5', `${grouped(used)} of 5 tokens used today`)
  expect((await seen(popup)).box, 'the box shows the budget main holds').toBe('5')
  const refused = await answeringWith(run.app, 'Keep the limit', respond(site, view))
  expect(refused.error, 'the day is spent under the lower budget').toMatchObject({ code: 'limit' })
  await closeSiteInfo(run.app, popup)

  const reopened = await openUses()
  expect(await seen(reopened)).toMatchObject({ use: `${grouped(used)} of 5 tokens used today`, refused: '1 call refused today for the limit', box: '5' })
  await setBudgetTo(reopened, '1,000,000', `${grouped(used)} of 1,000,000 tokens used today`)
  await closeSiteInfo(run.app, reopened)
  expect((await respond(site, view)).error, 'the higher budget lets the next call through').toBeNull()
  expect(await noNativeDialogs(run.app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:use-budget-set-from-uses-page] a number outside the bounds is never sent, a cleared box sets nothing, and a request that names no limit, a group the site does not hold or a bad value changes nothing', async () => {
  await run.reset()
  const { site, view } = await website()
  await allowModel(site, view, 'Allow on this site')
  const popup = await openUses()

  for (const typed of ['0', '1,000,000,001', '12.5', 'lots', '']) {
    await popup.fill(`${MODEL_ROW} .budget-input`, typed)
    const row = await seen(popup)
    expect(row.setDisabled, `Set waits while the box holds ${JSON.stringify(typed)}`).toBe(true)
    expect(row.hint, `the bounds are said for ${JSON.stringify(typed)}`).toBe(typed.trim() !== '')
  }
  expect((await seen(popup)).use).toBe('0 of 200,000 tokens used today')

  for (const dailyBudget of [null, 0, 1_000_000_001, 12.5, '5000', 'no limit']) {
    expect(await sentBudget(popup, MODEL_CODE, 'respond', dailyBudget), `a budget of ${JSON.stringify(dailyBudget)}`).toEqual({ ok: false, budget: 200_000 })
  }
  expect(await sentBudget(popup, MODEL_CODE, 'models', 50_000), 'a group the site does not hold').toMatchObject({ ok: false })
  expect(await sentBudget(popup, 'WEB3_SCORE_0_1', 'read', 50_000), 'a code the site does not hold').toMatchObject({ ok: false })
  expect(await sentBudget(popup, 'not a code', 'respond', 50_000), 'a code that is none').toMatchObject({ ok: false })
  expect(await sentBudget(popup, MODEL_CODE, 'respond', 50_000), 'a whole number inside the bounds').toEqual({ ok: true, budget: 50_000 })
  await closeSiteInfo(run.app, popup)
}, QA_TEST_TIMEOUT_MS)

it('[app:use-budget-uses-page-once] a group given only this time shows the day\'s use and says nothing is kept, with no box, and a request to change it changes nothing', async () => {
  await run.reset()
  const { site, view } = await website()
  await allowModel(site, view, 'Only this time')
  const answered = await respond(site, view)
  expect(answered.error).toBeNull()

  const popup = await openUses()
  expect(await seen(popup)).toEqual({ words: 'AI model (respond)', use: `${grouped(tokensOf(answered))} of 200,000 tokens used today`, refused: null, note: 'Only this time, so this limit is not kept.', box: null, after: null, setDisabled: null, hint: null })
  expect(await popup.locator(`${MODEL_ROW} .use-once`).textContent(), 'the row says it lasts this visit only').toBe('Only this time')
  expect(await sentBudget(popup, MODEL_CODE, 'respond', 50_000)).toEqual({ ok: false, budget: 200_000 })
  await closeSiteInfo(run.app, popup)
}, QA_TEST_TIMEOUT_MS)

it('[app:use-budget-set-from-uses-page] a Web3site shows the same row, the budget set there is the one Settings shows, and another site\'s budget stays', async () => {
  await run.reset()
  const grants = [{ code: MODEL_CODE, groups: ['respond'], budgets: { respond: 20_000 } }]
  const other = await openSite(run.app, run.chrome, 'budget-uses-other', grants)
  servers.push(other.site)
  const mine = await openSite(run.app, run.chrome, 'budget-uses-mine', grants)
  servers.push(mine.site)

  const popup = await openUses()
  expect(await seen(popup)).toMatchObject({ words: 'AI model (respond)', use: '0 of 20,000 tokens used today', box: '20,000', note: null })
  await setBudgetTo(popup, '30,000', '0 of 30,000 tokens used today')
  await closeSiteInfo(run.app, popup)

  const settings = await openSettings(run.app, run.chrome, '/apps')
  const own = await openWeb3site(settings, 'Behaviour budget-uses-mine')
  expect(await own.locator('li.budget[data-budget="LLM_0_1|respond"] .budget-use').textContent(), 'Settings reads the budget the popup set').toBe('0 of 30,000 tokens used today')
  const untouched = await openWeb3site(settings, 'Behaviour budget-uses-other')
  expect(await untouched.locator('li.budget[data-budget="LLM_0_1|respond"] .budget-use').textContent(), 'the other site keeps its own').toBe('0 of 20,000 tokens used today')
}, QA_TEST_TIMEOUT_MS * 2)
