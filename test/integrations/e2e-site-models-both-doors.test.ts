// A Web3site that uses the person's AI models through both of its doors, in the real shell: `orivon.use('LLM_0_1')` and the web's `LanguageModel` are two
// ways in to one grant, so they spend one daily budget. The scripted models of test/apps/integrations/scripted-model/ answer each call with a usage the
// spec names; a call that finds the day's budget spent is refused at either door with the same fact (the code `limit` and the reason `budget`, or the
// Prompt API's `NotAllowedError` in words that say the site's daily limit is spent), and the refused call reaches no model. Settings shows the day's use
// against the budget and the calls refused, whichever door they came through, and the page is told none of the connections that answered.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-site-models-both-doors.test.ts
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answeringWith } from '../support/question-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { queueScripts } from '../../src/packages/agent/e2e/builtin-agent-task-support.js'
import type { Script } from '../../src/packages/agent/e2e/builtin-agent-task-support.js'
import { openSite } from './code-support.js'
import { MODEL_CODE, launchModels } from './model-support.js'
import type { ModelRun } from './model-support.js'
import { lm } from './prompt-api-support.js'
import { FORBIDDEN_WORDS } from './site-models-support.js'

/** The tokens one scripted answer reports having used, and the daily budget a site is given: two answers cross it, a third finds it spent. */
const USED = 10
const BUDGET = 15
const BUDGET_WORDS = "This site's daily limit for the AI model is spent."

let run: ModelRun

beforeAll(async () => {
  run = await launchModels()
}, 240_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** An answer of `text` that reports having used `USED` tokens. */
const answer = (text: string): Script => ({ steps: [{ text }], stop: 'end', usage: { inputTokens: USED / 2, outputTokens: USED / 2 } })

/** What the page saw of one `respond` of its handle: the text it read, and the error that ended it with its code, its reason and its words. */
interface Door { readonly text: string, readonly error: { readonly code: string, readonly reason: string | null, readonly message: string } | null }

/** One request of the page's `orivon.use('LLM_0_1')` handle, read to its end as a Web3site's own script reads it. */
async function viaUse (site: AppServer, view: Page, prompt: string): Promise<Door> {
  return await pageCall(site, view, async (code: string, asked: string): Promise<Door> => {
    type Stream = AsyncIterable<{ type?: string, text?: string }> & { result: Promise<unknown> }
    const handle = await (window as unknown as { orivon: { use: (code: string) => Promise<Record<string, (...args: unknown[]) => Stream> | null> } }).orivon.use(code)
    if (handle === null) throw new Error(`no handle for ${code}`)
    let text = ''
    let error: Door['error'] = null
    const failed = (thrown: unknown): Door['error'] => {
      const found = thrown as { code?: string, platformCode?: string, message?: string }
      return { code: found.code ?? 'none', reason: found.platformCode ?? null, message: found.message ?? String(thrown) }
    }
    try {
      const stream = handle['respond']!({ input: [{ role: 'user', parts: [{ type: 'text', text: asked }] }] })
      try {
        for await (const item of stream) if (item.type === 'text') text += item.text ?? ''
      } catch (thrown) {
        error = failed(thrown)
      }
      await stream.result.catch((thrown: unknown) => { error ??= failed(thrown) })
    } catch (thrown) {
      error = failed(thrown)
    }
    return { text, error }
  }, MODEL_CODE, prompt)
}

/** One prompt of a `LanguageModel` session the page holds, as its script makes it. */
async function viaPrompt (site: AppServer, view: Page, input: string): Promise<{ text: string, refused: string | null }> {
  const outcome = await lm<string>(site, view, 'prompt', { input })
  return outcome.ok ? { text: outcome.value, refused: null } : { text: '', refused: `${outcome.name}: ${outcome.message}` }
}

/** A site holding `respond` under the budget, in the tab in front, with a `LanguageModel` session already made. */
async function budgeted (id: string): Promise<{ site: AppServer, view: Page }> {
  const opened = await openSite(run.app, run.chrome, id, [{ code: MODEL_CODE, groups: ['respond'], budgets: { respond: BUDGET } }])
  expect(await lm(opened.site, opened.view, 'create')).toEqual({ ok: true, value: true })
  return opened
}

const asked = async (): Promise<number> => (await run.state('a')).requests.length + (await run.state('b')).requests.length

it('[app:site-models-two-doors-spend-one-budget] a Web3site that asks the person\'s models through orivon.use and through LanguageModel spends one daily budget, whichever door it came in by, and is refused at both with the same fact once it is spent', async () => {
  await run.reset()
  await queueScripts(run, [answer('From the handle.'), answer('From the session.'), answer('Never asked.')])
  const { site, view } = await budgeted('both-doors-use-first')
  try {
    const first = await viaUse(site, view, 'Say hello through the handle')
    expect(first, 'the first call is under the budget').toEqual({ text: 'From the handle.', error: null })
    const second = await viaPrompt(site, view, 'Say hello through the session')
    expect(second, 'the second finds ten of fifteen spent, so it is answered although it takes the day past the budget').toEqual({ text: 'From the session.', refused: null })

    const byUse = await answeringWith(run.app, 'Keep the limit', viaUse(site, view, 'Once more through the handle'))
    expect(byUse.text).toBe('')
    expect(byUse.error, 'the handle is told the code and the reason, and no number').toEqual({ code: 'limit', reason: 'budget', message: 'the daily budget for this is spent' })
    const byPrompt = await viaPrompt(site, view, 'Once more through the session')
    expect(byPrompt, 'the session is told in the Prompt API\'s own kind of error, in words with no number').toEqual({ text: '', refused: `NotAllowedError: ${BUDGET_WORDS}` })

    expect(await asked(), 'two answers were asked of a model and the two refused calls reached none').toBe(2)
    expect(JSON.stringify([byUse.error, byPrompt.refused]), 'neither refusal names a connection, a plan or a key').not.toMatch(FORBIDDEN_WORDS)
    expect(JSON.stringify([byUse.error, byPrompt.refused])).not.toMatch(/\d/)
  } finally {
    await site.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:site-models-two-doors-spend-one-budget] the order of the doors does not matter, and another site has a day of its own', async () => {
  await run.reset()
  await queueScripts(run, [answer('From the session.'), answer('From the handle.'), answer('From another site.')])
  const first = await budgeted('both-doors-prompt-first')
  try {
    expect(await viaPrompt(first.site, first.view, 'Say hello through the session')).toEqual({ text: 'From the session.', refused: null })
    expect(await viaUse(first.site, first.view, 'Say hello through the handle')).toEqual({ text: 'From the handle.', error: null })
    expect(await answeringWith(run.app, 'Keep the limit', viaPrompt(first.site, first.view, 'Again through the session'))).toEqual({ text: '', refused: `NotAllowedError: ${BUDGET_WORDS}` })
    expect((await viaUse(first.site, first.view, 'Again through the handle')).error).toMatchObject({ code: 'limit', reason: 'budget' })
    expect(await asked()).toBe(2)
  } finally {
    await first.site.close()
  }

  const other = await budgeted('both-doors-other')
  try {
    expect(await viaUse(other.site, other.view, 'A day of its own'), 'what the first site spent is not this one\'s').toEqual({ text: 'From another site.', error: null })
  } finally {
    await other.site.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:site-models-two-doors-spend-one-budget] Settings shows the day\'s use against the budget and the calls refused, counted from both doors, and none of the models that answered', async () => {
  const settings = await openSettings(run.app, run.chrome, '/apps')
  const row = await openWeb3site(settings, 'Behaviour both-doors-use-first')
  const limit = row.locator('li.budget[data-budget="LLM_0_1|respond"]')
  await limit.waitFor()
  expect(await limit.locator('.budget-use').textContent(), 'two answers of ten tokens, one by each door').toBe(`${String(USED * 2)} of ${String(BUDGET)} tokens used today`)
  expect(await limit.locator('.budget-refused').textContent(), 'one call refused at each door').toBe('2 calls refused today for the limit')
  expect(await settings.locator('li.w3s-site').allTextContents().then((texts) => texts.join(' '))).not.toMatch(/scripted|anthropic|subscription/i)
}, QA_TEST_TIMEOUT_MS)
