// A Web3site whose daily limit of LLM_0_1 is spent asks the person before anything is refused. The call it just made waits, and a question over the tab the
// site is in says which site, how much of the AI model it used and what that stops, and offers to keep the limit or raise it by a number the person may change.
// A raise goes through the setter the Web3sites section of Settings uses and the call goes on to the model; keeping the limit refuses it as before, and the
// site is not asked again that day. The report counts the questions and each answer and names no site.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-site-model-limit-question.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, pressQuestionLink, questionGone, readAmounts, readQuestion, stubNativeDialogs, typeFixedAmount, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, waitFor } from '../support/smoke-helpers.mjs'
import { readReportPreview } from '../support/report-preview.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { openSite } from './code-support.js'
import { MODEL_CODE, launchModels, modelWhen } from './model-support.js'
import type { ModelRun } from './model-support.js'

let run: ModelRun

beforeAll(async () => {
  run = await launchModels()
  await stubNativeDialogs(run.app)
}, 240_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** What a page's read of one `respond` came to: how many items it read, and the final value or the code and reason of the error that ended it. */
type Ended = { readonly items: number, readonly outcome: { readonly ok: true } | { readonly ok: false, readonly code: string, readonly reason: string | null } }

/** The page's own `respond`, read to its end. It does not settle while the call waits for the person. */
async function respond (site: AppServer, view: Page, words: string): Promise<Ended> {
  return await pageCall(site, view, async (code: string, said: string) => {
    type Stream = AsyncIterable<unknown> & { result: Promise<unknown> }
    const orivon = (window as unknown as { orivon: { use: (code: string) => Promise<Record<string, (...args: unknown[]) => Stream> | null> } }).orivon
    let items = 0
    try {
      const handle = await orivon.use(code)
      if (handle === null) return { items, outcome: { ok: false as const, code: 'no-handle', reason: null } }
      const stream = handle['respond']!({ input: [{ role: 'user', parts: [{ type: 'text', text: said }] }] })
      for await (const item of stream) { if (item !== undefined) items += 1 }
      await stream.result
      return { items, outcome: { ok: true as const } }
    } catch (error) {
      const raised = error as { code?: string, platformCode?: string }
      return { items, outcome: { ok: false as const, code: raised.code ?? String(error), reason: raised.platformCode ?? null } }
    }
  }, MODEL_CODE, words)
}

const SPENT: Ended = { items: 0, outcome: { ok: false, code: 'limit', reason: 'budget' } }
const ANSWERED = { outcome: { ok: true } }
const LIMIT = 'li.budget[data-budget="LLM_0_1|respond"]'
const GROUPS = [{ code: MODEL_CODE, groups: ['respond'], budgets: { respond: 3 } }]

const numberOf = (shown: string): number => Number(shown.replace(/,/g, ''))

/** Whether `work` is still waiting once the settle time has passed. */
async function stillWaiting (work: Promise<unknown>): Promise<boolean> {
  return await Promise.race([work.then(() => false), new Promise<boolean>((resolve) => setTimeout(() => { resolve(true) }, ABSENCE_SETTLE_MS))])
}

it('[app:site-model-limit-settings-link] the question has a link that opens the Web3sites section of Settings in a tab of its own and leaves the question waiting in the site\'s tab for the person to answer', async () => {
  await run.reset()
  const { site, view } = await openSite(run.app, run.chrome, 'model-limit-linker', GROUPS)
  try {
    expect(await respond(site, view, 'hello')).toMatchObject(ANSWERED)
    const waiting = respond(site, view, 'hello again')
    const panel = await waitQuestion(run.app)
    await panel.waitForSelector('.q:not(.arming)')
    const siteTab = await run.chrome.evaluate(() => Array.from(document.querySelectorAll('.tab')).findIndex((tab) => tab.classList.contains('active')))
    await pressQuestionLink(panel)
    expect(await waitFor(() => run.app.windows().some((window) => window.url().startsWith('orivon://settings') && window.url().includes('web3sites-permissions') && !window.isClosed()))).toBe(true)
    expect(await stillWaiting(waiting), 'opening Settings answers nothing').toBe(true)
    await run.chrome.evaluate((index) => { document.querySelectorAll<HTMLElement>('.tab')[index]?.click() }, siteTab)
    expect(await waitFor(async () => await run.chrome.evaluate((index) => document.querySelectorAll('.tab')[index]?.classList.contains('active') === true, siteTab)), 'the person goes back to the site').toBe(true)
    await answerQuestion(run.app, 'Keep the limit')
    expect(await waiting, 'the question was still there, and keeping the limit refuses the call').toEqual(SPENT)
    expect(await noNativeDialogs(run.app)).toEqual([])
  } finally {
    await site.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:site-model-limit-raise] a site that used its daily limit of the AI model waits for the person over its tab, which says the site, the limit and what it stops; raising the limit sends the waiting call on to the model and shows the new figure in Settings, and the site is not asked again while it has room', async () => {
  await run.reset()
  const { site, view } = await openSite(run.app, run.chrome, 'model-limit-raiser', GROUPS)
  try {
    expect(await respond(site, view, 'hello')).toMatchObject(ANSWERED)
    expect(await questionGone(run.app), 'a call under the limit asks nothing').toBe(true)

    const waiting = respond(site, view, 'hello again')
    const panel = await waitQuestion(run.app)
    await panel.waitForSelector('.q:not(.arming)')
    const said = await readQuestion(panel)
    expect(said.title).toBe('A site reached its daily limit')
    expect(said.message).toBe(`${site.origin} has used today's limit of 3 tokens of your AI model.`)
    expect(said.detail.split('\n')).toEqual(['It can do no more of this today unless you raise the limit.', 'The call it just made is waiting for your answer. If you keep the limit, it is refused.'])
    expect(said.choices).toEqual(['Use your AI model'])
    expect(said.buttons).toEqual(['Keep the limit', 'Raise the limit'])
    expect(said.link).toBe('Open this site in Settings')
    expect(said.warning, 'a Web3site is not drawn in the warning style').toBe(false)
    expect(await stillWaiting(waiting), 'the call waits for the answer').toBe(true)
    const alsoWaiting = respond(site, view, 'hello too')
    expect(await stillWaiting(alsoWaiting), 'so does a call that arrives while the question is open, for the same answer').toBe(true)
    expect((await run.state('a')).requests, 'and neither has reached a model').toHaveLength(1)

    const [box] = await readAmounts(panel)
    expect(box).toMatchObject({ before: 'New limit', after: 'tokens a day', disabled: false })
    const floor = numberOf(box?.value ?? '0') / 2
    expect(floor, 'the box starts at twice what the site used').toBeGreaterThanOrEqual(3)
    expect(await typeFixedAmount(panel, '1'), 'a number the site has already used is put back to the first one above it').toBe((floor + 1).toLocaleString('en-US'))
    expect(await typeFixedAmount(panel, '5,000')).toBe('5,000')
    await answerQuestion(run.app, 'Raise the limit')

    expect(await waiting, 'the call went on as if it had never been refused').toMatchObject(ANSWERED)
    expect(await alsoWaiting, 'and so did the other').toMatchObject(ANSWERED)
    expect((await modelWhen(run, 'a', (state) => state.requests.length >= 3)).requests.map((request) => request.last).sort()).toEqual(['hello', 'hello again', 'hello too'])
    expect(await respond(site, view, 'and once more'), 'under the new limit').toMatchObject(ANSWERED)
    expect(await questionGone(run.app), 'no second question').toBe(true)

    const settings = await openSettings(run.app, run.chrome, '/apps')
    // The Settings tab of the link test is still open and reads the day as it stood when the page last loaded.
    await settings.reload()
    await settings.waitForSelector('.layout')
    const row = await openWeb3site(settings, 'Behaviour model-limit-raiser')
    const limit = row.locator(LIMIT)
    await limit.waitFor()
    expect(await limit.locator('.budget-use').textContent(), 'the figure the question set is the one Settings holds').toMatch(/ of 5,000 tokens used today$/)
    expect(await limit.locator('.budget-input').inputValue()).toBe('5,000')
    expect(await limit.locator('.budget-refused').count(), 'the call that was asked about was not refused').toBe(0)
    expect(await noNativeDialogs(run.app)).toEqual([])
  } finally {
    await site.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:site-model-limit-keep] keeping the limit refuses the waiting call as before with the code limit and the reason budget, reaches no model, and the site is refused at once for the rest of the day with no second question', async () => {
  await run.reset()
  const { site, view } = await openSite(run.app, run.chrome, 'model-limit-keeper', GROUPS)
  try {
    expect(await respond(site, view, 'hello')).toMatchObject(ANSWERED)
    const waiting = respond(site, view, 'hello again')
    await waitQuestion(run.app)
    await answerQuestion(run.app, 'Keep the limit')
    expect(await waiting).toEqual(SPENT)

    expect(await respond(site, view, 'once more'), 'refused at once: the call ended, so no question was waited on').toEqual(SPENT)
    await new Promise((resolve) => setTimeout(resolve, ABSENCE_SETTLE_MS))
    expect(await questionGone(run.app), 'the person is not asked twice in a day').toBe(true)
    expect((await run.state('a')).requests.map((request) => request.last), 'only the call under the limit reached a model').toEqual(['hello'])

    const settings = await openSettings(run.app, run.chrome, '/apps')
    const row = await openWeb3site(settings, 'Behaviour model-limit-keeper')
    const limit = row.locator(LIMIT)
    await limit.waitFor()
    expect(await limit.locator('.budget-input').inputValue(), 'the limit is as it was').toBe('3')
    expect(await limit.locator('.budget-refused').textContent(), 'both refused calls are counted, as before').toBe('2 calls refused today for the limit')
    expect(await noNativeDialogs(run.app)).toEqual([])
  } finally {
    await site.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:site-model-limit-keep] an Escape on the question answers as Keep the limit does: the call is refused, and the site is not asked again that day', async () => {
  await run.reset()
  const { site, view } = await openSite(run.app, run.chrome, 'model-limit-escaper', GROUPS)
  try {
    expect(await respond(site, view, 'hello')).toMatchObject(ANSWERED)
    const waiting = respond(site, view, 'hello again')
    const panel = await waitQuestion(run.app)
    await panel.waitForSelector('.q:not(.arming)')
    // The panel closes on the key, so the page the press went to is gone before the press reports back.
    await panel.keyboard.press('Escape').catch(() => undefined)
    expect(await waiting).toEqual(SPENT)
    expect(await respond(site, view, 'once more'), 'refused at once').toEqual(SPENT)
    await new Promise((resolve) => setTimeout(resolve, ABSENCE_SETTLE_MS))
    expect(await questionGone(run.app), 'an Escape is the person\'s answer, so they are not asked twice in a day').toBe(true)
    expect(await noNativeDialogs(run.app)).toEqual([])
  } finally {
    await site.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:site-model-limit-keep] a new page in the tab answers nothing: the question goes, the limit is not kept, and the next call of the site asks again', async () => {
  await run.reset()
  const { site, view } = await openSite(run.app, run.chrome, 'model-limit-leaver', GROUPS)
  try {
    expect(await respond(site, view, 'hello')).toMatchObject(ANSWERED)
    // The page that made this call is the one that goes, so what it reads is never heard of.
    void respond(site, view, 'hello again').catch(() => undefined)
    await waitQuestion(run.app)
    await view.goto(`${site.origin}/again`)
    expect(await waitFor(async () => await questionGone(run.app)), 'the question was about the page that left').toBe(true)
    const next = respond(site, view, 'hello once more')
    await waitQuestion(run.app)
    await answerQuestion(run.app, 'Keep the limit')
    expect(await next, 'the person is asked again, and keeping it refuses the call').toEqual(SPENT)
    expect((await run.state('a')).requests.map((request) => request.last), 'only the call under the limit reached a model').toEqual(['hello'])
    expect(await noNativeDialogs(run.app)).toEqual([])
  } finally {
    await site.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:site-model-limit-report-counts] orivon://report states how many limit questions were shown and how each ended, and the calls that went on after a raise, and names no site', async () => {
  await run.chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  expect(await waitFor(() => run.app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed()))).toBe(true)
  const page = run.app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
  await page.waitForSelector('#report-what')
  let counts: Record<string, number> | undefined
  expect(await waitFor(async () => {
    const { report } = await readReportPreview<{ diagnostics?: { browser?: { siteLimits?: Record<string, number> } } | null }>(page)
    counts = report?.diagnostics?.browser?.siteLimits
    return counts !== undefined
  })).toBe(true)
  expect(Object.keys(counts ?? {}), 'a count for each thing that can happen, nothing else').toEqual(['shown', 'kept', 'raised', 'settings', 'closed', 'notApplied', 'wentOn'])
  expect(counts, 'six questions: one raised, four kept (one on a pressed link, one by Escape), one that went with its page').toEqual({ shown: 6, kept: 4, raised: 1, settings: 1, closed: 1, notApplied: 0, wentOn: 2 })
  expect(JSON.stringify(counts)).not.toMatch(/127\.0\.0\.1|model-limit/)
}, QA_TEST_TIMEOUT_MS)
