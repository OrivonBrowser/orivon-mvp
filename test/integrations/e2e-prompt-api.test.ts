// `LanguageModel`, the web's Prompt API, from the real shell: a Web3site written for it runs over LLM_0_1 and learns nothing it would not learn through
// `orivon.use`. The fixture of test/apps/integrations/scripted-model/ provides the models (two scripted ones, a router-ordered pair with no network),
// and each site is a loopback origin registered as a Web3site (an ordinary website's is e2e-prompt-api-website.test.ts). A creation that needs the page's transient user activation is made in the handler of a
// real click; everything else is a script the page loaded.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-prompt-api.test.ts
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answerQuestion, answeringWith, questionGone, readAmounts, readQuestion, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { readReportPreview } from '../support/report-preview.js'
import { openSite, readRows } from './code-support.js'
import { MODEL_CODE, ORIGIN, launchModels, modelWhen } from './model-support.js'
import type { ModelRun } from './model-support.js'
import { arm, created, languageModelIn, lm, press, settled, waitInactive } from './prompt-api-support.js'
import type { Shape, Usage } from './prompt-api-support.js'
import { callCode } from './use-support.js'

let run: ModelRun

beforeAll(async () => {
  run = await launchModels()
}, 240_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const BUDGET_WORDS = "This site's daily limit for the AI model is spent."

/** A site that already holds `respond`, as an Allow leaves it. */
const granted = async (id: string, budget?: number): Promise<Awaited<ReturnType<typeof openSite>>> =>
  await openSite(run.app, run.chrome, id, [{ code: MODEL_CODE, groups: ['respond'], ...(budget === undefined ? {} : { budgets: { respond: budget } }) }])

/** The requests the first scripted model recorded, once there are `count` of them. */
const seen = async (count: number): Promise<Awaited<ReturnType<ModelRun['state']>>['requests']> =>
  (await modelWhen(run, 'a', (state) => state.requests.length >= count)).requests

it('[app:prompt-api-is-defined-in-a-secure-top-frame] LanguageModel is a property of the page of a Web3site\'s tab, writable and configurable like the web\'s own, with the members the specification names, and is not the browser\'s in a frame of that page', async () => {
  const { site, view } = await openSite(run.app, run.chrome, 'prompt-shape')
  try {
    expect(await languageModelIn(view)).toBe('browser')
    const shape = await lm<Shape>(site, view, 'shape')
    expect(shape).toMatchObject({ ok: true, value: { type: 'function', descriptor: { writable: true, configurable: true, enumerable: false } } })
    const known = shape.ok ? shape.value : { statics: [], members: [] }
    expect(known.statics).toEqual(expect.arrayContaining(['availability', 'create']))
    expect(known.members).toEqual(expect.arrayContaining(['prompt', 'promptStreaming', 'append', 'clone', 'destroy', 'measureInputUsage']))

    await pageCall(site, view, () => {
      const frame = document.createElement('iframe')
      frame.id = 'child'
      frame.src = '/'
      document.body.appendChild(frame)
      return true
    })
    expect(await waitFor(() => view.frames().some((frame) => frame !== view.mainFrame() && frame.url().startsWith(site.origin)))).toBe(true)
    const child = view.frames().find((frame) => frame !== view.mainFrame() && frame.url().startsWith(site.origin)) as ReturnType<Page['frames']>[number]
    await child.waitForLoadState('load')
    expect(await languageModelIn(child), 'a frame of the page has no more than orivon gives it').not.toBe('browser')
    expect(await child.evaluate(() => typeof (window as unknown as { orivon?: unknown }).orivon)).toBe('undefined')
  } finally {
    await site.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:prompt-api-availability-is-one-constant-before-a-grant] availability() answers the same word before the site holds a grant whatever the options and whatever is connected, asks nothing and reaches no model; a kind of input no model here takes is refused alike', async () => {
  await run.reset()
  const { site, view } = await openSite(run.app, run.chrome, 'prompt-before')
  try {
    const answers = [
      await lm(site, view, 'availability'),
      await lm(site, view, 'availability', { options: {} }),
      await lm(site, view, 'availability', { options: { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] } }),
      await lm(site, view, 'availability', { options: { temperature: 0.2, topK: 3 } })
    ]
    expect(answers).toEqual(answers.map(() => ({ ok: true, value: 'downloadable' })))
    expect(await lm(site, view, 'availability', { options: { expectedInputs: [{ type: 'audio' }] } }), 'audio is something no model of this browser takes, however the person is connected').toEqual({ ok: true, value: 'unavailable' })
    expect(await questionGone(run.app), 'asking whether it could be used opens no question').toBe(true)
    const state = await run.state('a')
    expect(state.started, 'and reaches no model, so it shows nothing of which the person has').toEqual([])
    expect(state.requests).toEqual([])
  } finally {
    await site.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:prompt-api-create-asks-with-a-click-and-opens-a-session] create() without the page\'s activation rejects as the specification says and asks nothing; created in the handler of a click it asks the browser\'s own question with the daily budget row, and the person\'s yes opens a session that prompt and promptStreaming answer from, the conversation held by the session', async () => {
  await run.reset()
  const { site, view } = await openSite(run.app, run.chrome, 'prompt-create')
  try {
    expect(await lm(site, view, 'create', { inactive: true }), 'no click, no question').toMatchObject({ ok: false, name: 'NotAllowedError', message: expect.stringMatching(/click or key press/) as string })
    expect(await questionGone(run.app)).toBe(true)
    expect(await lm(site, view, 'create', { inactive: true, options: { expectedInputs: [{ type: 'audio' }] } }), 'a kind of input nothing takes is refused before anything is asked').toMatchObject({ ok: false, name: 'NotSupportedError' })
    expect(await questionGone(run.app)).toBe(true)

    await arm(site, view, { initialPrompts: [{ role: 'system', content: 'Be brief.' }], temperature: 0.5, topK: 3 })
    await waitInactive(view)
    await press(view)
    const panel = await waitQuestion(run.app)
    expect((await readRows(panel)).map((row) => row.words), 'the question the site would be asked through orivon.use').toContain('Use your AI model')
    expect((await readAmounts(panel)).map((amount) => [amount.before, amount.after]), 'with the daily budget in tokens').toEqual([['Up to', 'tokens a day']])
    expect(await created(view), 'the click is waiting on the person').toMatchObject({ state: 'pending', active: true })
    await answerQuestion(run.app, 'Allow on this site')
    expect(await settled(view)).toMatchObject({ state: 'done', ok: true })

    expect(await lm(site, view, 'prompt', { input: 'script:plain' })).toEqual({ ok: true, value: 'Hello, world' })
    const first = (await seen(1))[0]
    expect(first).toMatchObject({ model: 'scripted-small', messages: 1, last: 'script:plain', instructions: 'Be brief.'.length })
    expect(await lm(site, view, 'prompt', { input: 'script:plain' })).toEqual({ ok: true, value: 'Hello, world' })
    expect((await seen(2))[1], 'the second prompt carries the conversation the session holds: the first prompt, its answer and the second prompt').toMatchObject({ messages: 3 })

    const streamed = await lm<string[]>(site, view, 'stream', { input: 'script:plain' })
    expect(streamed.ok && streamed.value.join('')).toBe('Hello, world')
    expect(streamed.ok && streamed.value.every((piece) => piece.length > 0)).toBe(true)
    expect((await seen(3))[2]).toMatchObject({ messages: 5 })

    expect(await lm(site, view, 'create', { inactive: true }), 'with the grant held a session opens with no click and no question').toEqual({ ok: true, value: true })
    expect(await questionGone(run.app)).toBe(true)
  } finally {
    await site.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:prompt-api-create-declined-rejects] when the person answers Not now to the question a click asked, create() rejects with NotAllowedError and no word of the connection, and no model is asked', async () => {
  await run.reset()
  const { site, view } = await openSite(run.app, run.chrome, 'prompt-declined')
  try {
    await arm(site, view, {})
    await waitInactive(view)
    await press(view)
    const panel = await waitQuestion(run.app)
    expect((await readQuestion(panel)).buttons).toContain('Not now')
    await answerQuestion(run.app, 'Not now')
    const outcome = await settled(view)
    expect(outcome).toMatchObject({ state: 'done', ok: false, name: 'NotAllowedError' })
    expect(outcome.message).not.toMatch(/scripted|claude|anthropic|openai|plan|key/i)
    expect(await lm(site, view, 'create', { inactive: true }), 'asking again with no click does not ask again').toMatchObject({ ok: false, name: 'NotAllowedError' })
    expect((await run.state('a')).requests).toEqual([])
  } finally {
    await site.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:prompt-api-session-keeps-the-conversation-and-its-quota] a session\'s input quota is the chosen model\'s context, its usage grows with what it holds, append adds without a request, clone copies the history, and destroy aborts what runs and refuses more', async () => {
  await run.reset()
  const { site, view } = await granted('prompt-session')
  try {
    const listed = await callCode(site, view, MODEL_CODE, 'models', []) as { value: Array<{ contextTokens: number }> }
    expect(await lm(site, view, 'create', { options: { initialPrompts: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'hi there' }, { role: 'assistant', content: 'hello' }] } })).toEqual({ ok: true, value: true })
    const first = await lm<Usage>(site, view, 'usage', { measure: 'word '.repeat(100) })
    expect(first).toMatchObject({ ok: true, value: { quota: listed.value[0]?.contextTokens, legacyQuota: listed.value[0]?.contextTokens } })
    const start = first.ok ? first.value : { usage: -1, measured: -1 }
    expect(start.usage, 'the initial prompts count against the quota').toBeGreaterThan(0)
    expect(start.measured, 'a hundred words measure as more than the one that was held').toBeGreaterThan(start.usage)

    expect(await lm(site, view, 'append', { input: [{ role: 'user', content: 'remember the number seven' }] })).toEqual({ ok: true, value: true })
    const appended = await lm<Usage>(site, view, 'usage')
    expect(appended.ok && appended.value.usage).toBeGreaterThan(start.usage)
    expect((await run.state('a')).requests, 'append sends nothing and asks nothing').toEqual([])

    expect(await lm(site, view, 'clone', { into: 'copy' })).toEqual({ ok: true, value: true })
    expect(await lm<Usage>(site, view, 'usage', { session: 'copy' }), 'a clone holds the same history').toMatchObject({ ok: true, value: { usage: appended.ok ? appended.value.usage : -1 } })
    expect(await lm(site, view, 'prompt', { session: 'copy', input: 'script:plain' })).toEqual({ ok: true, value: 'Hello, world' })
    expect((await seen(1))[0], 'the clone sent the history it copied and its own prompt (the two user turns that meet are one message)').toMatchObject({ messages: 3, instructions: 'Be brief.'.length })
    const original = await lm<Usage>(site, view, 'usage')
    expect(original.ok && original.value.usage, 'and the original did not take what the clone did').toBe(appended.ok ? appended.value.usage : -1)

    expect(await lm(site, view, 'prompt', { input: 'script:plain' }), 'the turn before the one that hangs, so its prompt is a message of its own').toEqual({ ok: true, value: 'Hello, world' })
    expect(await lm(site, view, 'start', { input: 'script:hang', run: 'hanging' })).toEqual({ ok: true, value: true })
    await modelWhen(run, 'a', (state) => state.requests.length >= 3)
    expect(await lm(site, view, 'destroy')).toEqual({ ok: true, value: true })
    expect(await lm(site, view, 'finish', { run: 'hanging' }), 'destroy aborts what runs').toMatchObject({ ok: false, name: 'AbortError' })
    expect((await modelWhen(run, 'a', (state) => state.cancelled.includes('respond'))).cancelled, 'and the browser withdrew the call').toContain('respond')
    expect(await lm(site, view, 'prompt', { input: 'script:plain' }), 'a destroyed session refuses more').toMatchObject({ ok: false, name: 'InvalidStateError' })
    expect(await lm(site, view, 'append', { input: 'x' })).toMatchObject({ ok: false, name: 'InvalidStateError' })
    expect((await run.state('a')).requests, 'and sends nothing').toHaveLength(3)
    expect(await lm(site, view, 'prompt', { session: 'copy', input: 'script:plain' }), 'the clone is a session of its own').toEqual({ ok: true, value: 'Hello, world' })
  } finally {
    await site.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:prompt-api-too-long-input-rejects-before-anything-is-sent] an input that does not fit the session\'s quota rejects with QuotaExceededError saying what was needed and what there is, at creation and at a prompt, and reaches no model; the session answers a shorter prompt after', async () => {
  await run.reset()
  const { site, view } = await granted('prompt-long')
  try {
    const long = 'word '.repeat(10_000)
    expect(await lm(site, view, 'create', { options: { initialPrompts: [{ role: 'user', content: long }] } }), 'initial prompts that do not fit').toMatchObject({ ok: false, name: 'QuotaExceededError' })
    expect(await lm(site, view, 'create')).toEqual({ ok: true, value: true })
    const usage = await lm<Usage>(site, view, 'usage', { measure: long })
    const quota = usage.ok ? usage.value.quota : 0
    expect(usage.ok && usage.value.measured, 'the page can measure it').toBeGreaterThan(quota)
    const refused = await lm(site, view, 'prompt', { input: long })
    expect(refused).toMatchObject({ ok: false, name: 'QuotaExceededError' })
    const numbers = refused as { requested?: number, quota?: number }
    if (numbers.requested !== undefined) expect(numbers).toMatchObject({ requested: expect.any(Number) as number, quota })
    expect((await run.state('a')).requests, 'nothing was sent').toEqual([])
    expect(await lm(site, view, 'prompt', { input: 'script:plain' })).toEqual({ ok: true, value: 'Hello, world' })
    expect((await seen(1))[0]).toMatchObject({ messages: 1 })
  } finally {
    await site.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:prompt-api-spent-budget-rejects-in-words-without-a-number] when the site\'s daily budget is spent, prompt rejects with words that say the site\'s daily limit is spent and give no number, the model is not asked, and a refusal of the connections reaches the page in the browser\'s words and names none', async () => {
  await run.reset()
  const { site, view } = await granted('prompt-budget', 3)
  try {
    expect(await lm(site, view, 'create')).toEqual({ ok: true, value: true })
    expect(await lm(site, view, 'prompt', { input: 'script:plain' }), 'the call that takes the day past the budget is answered').toEqual({ ok: true, value: 'Hello, world' })
    const spent = await answeringWith(run.app, 'Keep the limit', lm(site, view, 'prompt', { input: 'script:plain' }))
    expect(spent).toEqual({ ok: false, name: 'NotAllowedError', message: BUDGET_WORDS })
    expect(JSON.stringify(spent), 'neither the budget nor what was used').not.toMatch(/\d/)
    const streamed = await lm(site, view, 'stream', { input: 'script:plain' })
    expect(streamed).toEqual({ ok: false, name: 'NotAllowedError', message: BUDGET_WORDS })
    expect((await run.state('a')).requests, 'a refused call reaches no model').toHaveLength(1)
  } finally {
    await site.close()
  }

  const other = await granted('prompt-refused')
  try {
    expect(await lm(other.site, other.view, 'create')).toEqual({ ok: true, value: true })
    await run.setMode('a', 'refuse')
    await run.setMode('b', 'refuse')
    const refused = await lm(other.site, other.view, 'prompt', { input: 'script:plain' })
    expect(refused).toMatchObject({ ok: false, name: 'UnknownError' })
    expect(JSON.stringify(refused), 'no connection, plan, program or key is named').not.toMatch(/scripted|model a|claude|anthropic|openai|plan|api key|subscription/i)
    await run.setMode('a', 'serve')
    await run.setMode('b', 'serve')
    expect(await lm(other.site, other.view, 'prompt', { input: 'script:plain' }), 'the session answers again once a connection does').toEqual({ ok: true, value: 'Hello, world' })
  } finally {
    await other.site.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('orivon://report states how many sessions were made through LanguageModel and how its prompts ended, in counts, and names neither a site nor a word asked or answered', async () => {
  await run.chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  expect(await waitFor(() => run.app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed()))).toBe(true)
  const page = run.app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
  await page.waitForSelector('#report-what')
  interface Tally { sessions: number, refused: { declined: number, needsClick: number }, prompts: Record<string, number> }
  let reading: (Tally & { websites: Tally }) | undefined
  let text = ''
  expect(await waitFor(async () => {
    const read = await readReportPreview<{ diagnostics?: { browser?: { promptApi?: typeof reading } } | null }>(page)
    text = read.text
    reading = read.report?.diagnostics?.browser?.promptApi
    return reading !== undefined
  })).toBe(true)
  expect(Object.keys(reading ?? {}).sort()).toEqual(['prompts', 'refused', 'sessions', 'websites'])
  expect(Object.keys(reading?.prompts ?? {}).sort()).toEqual(['aborted', 'answered', 'budget', 'failed', 'quota'])
  expect(reading?.sessions).toBeGreaterThanOrEqual(5)
  expect(reading?.refused.declined, 'Not now, once').toBeGreaterThanOrEqual(1)
  expect(reading?.refused.needsClick, 'a creation with no click').toBeGreaterThanOrEqual(1)
  expect(reading?.websites, 'every site here is a Web3site: nothing is counted for websites').toEqual({ sessions: 0, refused: { declined: 0, needsClick: 0 }, prompts: { answered: 0, quota: 0, budget: 0, failed: 0, aborted: 0 } })
  expect(reading?.prompts).toMatchObject({ answered: expect.any(Number) as number, quota: expect.any(Number) as number, budget: expect.any(Number) as number, failed: expect.any(Number) as number, aborted: expect.any(Number) as number })
  expect((reading?.prompts?.['answered'] ?? 0)).toBeGreaterThanOrEqual(6)
  expect((reading?.prompts?.['quota'] ?? 0)).toBeGreaterThanOrEqual(1)
  expect((reading?.prompts?.['budget'] ?? 0)).toBeGreaterThanOrEqual(2)
  expect((reading?.prompts?.['failed'] ?? 0)).toBeGreaterThanOrEqual(1)
  expect((reading?.prompts?.['aborted'] ?? 0)).toBeGreaterThanOrEqual(1)
  expect(JSON.stringify(reading), 'no site, and nothing asked or answered').not.toMatch(/127\.0\.0\.1|prompt-|script:|Hello, world|word word|scripted-/)
  expect(text, 'no word of a conversation anywhere in the report').not.toMatch(/script:plain|Hello, world|word word|remember the number/)
}, QA_TEST_TIMEOUT_MS)

// Last: it turns both scripted models off for the rest of the launch.
it('[app:prompt-api-availability-is-the-same-without-a-connection] the word availability() answers before a grant is the same once nothing is connected to answer, and a site that holds the grant is then told no more than it is before it', async () => {
  for (const id of ['a', 'b']) {
    const off = await run.app.evaluate((_electron, row) => (globalThis as unknown as { __orivonDevIntegrations?: { switchOff: (id: string, key: string) => boolean } }).__orivonDevIntegrations?.switchOff(row, 'LLM_0_1') ?? null, `${ORIGIN}#${id}`)
    expect(off, `the scripted model ${id} was switched off`).toBe(true)
  }
  const bare = await openSite(run.app, run.chrome, 'prompt-nothing')
  try {
    expect(await lm(bare.site, bare.view, 'availability')).toEqual({ ok: true, value: 'downloadable' })
    expect(await questionGone(run.app)).toBe(true)
  } finally {
    await bare.site.close()
  }
  const holder = await granted('prompt-nothing-granted')
  try {
    const word = await lm(holder.site, holder.view, 'availability')
    expect(word).toEqual({ ok: true, value: expect.stringMatching(/^(downloadable|unavailable)$/) as string })
    expect(await questionGone(run.app)).toBe(true)
  } finally {
    await holder.site.close()
  }
}, QA_TEST_TIMEOUT_MS)
