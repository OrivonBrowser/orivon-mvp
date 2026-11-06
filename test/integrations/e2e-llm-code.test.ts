// LLM_0_1, the code through which a language model answers a conversation, from the real shell. The fixture of
// test/apps/integrations/scripted-model/ installs two scripted models (a router-ordered pair that provide it with no network) and an
// integration, `asker`, that declares the code in its `uses`. A page of a bare site calls the asker; the asker reads `respond` on its own
// behalf with `for await`, items in order and then the final value. The router falls back to the second model before the first item and never
// after, and a Web3site that asks for the code is offered `respond` under a daily budget.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-llm-code.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { SCRIPTED_MODELS } from '../apps/integrations/scripted-model/site.mjs'
import { grantCode, openSite, readRows } from './code-support.js'
import { askUseTracked, callCode } from './use-support.js'
import { ended, runWhen, startRun } from './stream-support.js'
import { ASK_CODE, MODEL_CODE, launchModels, modelWhen } from './model-support.js'
import type { ModelRun } from './model-support.js'

let run: ModelRun
let asker: Awaited<ReturnType<ModelRun['consumer']>>

beforeAll(async () => {
  run = await launchModels()
  asker = await run.consumer('model-asker')
}, 240_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const tokens = (characters: number): number => Math.max(1, Math.ceil(characters / 4))
const text = (value: string): Record<string, unknown> => ({ type: 'text', text: value })

it('[app:llm-0-1-streams-an-answer-to-an-integration] an integration that declares LLM_0_1 in its uses holds models and respond, reads the answer of respond with for await, the items in the order they came and then the final value, and the whole request reaches the provider', async () => {
  await run.reset()
  expect(await callCode(asker.site, asker.view, ASK_CODE, 'holds', [])).toEqual({ value: '["models","respond"]' })
  const listed = JSON.parse((await callCode(asker.site, asker.view, ASK_CODE, 'describeModels', []) as { value: string }).value) as Array<Record<string, unknown>>
  expect(listed.map((model) => model.id)).toEqual([...SCRIPTED_MODELS])
  expect(listed[1]).toEqual({ id: 'scripted-large', name: 'Scripted large', contextTokens: 200000, outputTokens: 8192, tools: true, images: true })

  const plain = await run.chat(asker, 'script:plain')
  expect(plain.items).toEqual([text('Hello'), text(', '), text('world')])
  expect(plain.final).toEqual({ stopReason: 'end', usage: { inputTokens: tokens('script:plain'.length + 'Answer briefly.'.length), outputTokens: tokens(12) } })
  expect(plain.error).toBeNull()

  const tool = await run.chat(asker, 'script:tool', { tool: true })
  expect(tool.items).toEqual([{ type: 'reasoning', text: 'I should look that up.' }, { type: 'toolCall', id: 'call-1', name: 'get_time', arguments: '{}' }])
  expect(tool.final?.stopReason).toBe('tool')

  expect((await run.chat(asker, 'script:usage')).items.filter((item) => item.type === 'usage')).toHaveLength(2)
  expect((await run.chat(asker, 'script:usage')).final).toEqual({ stopReason: 'end', usage: { inputTokens: 5, outputTokens: 2 } })
  expect((await run.chat(asker, 'script:length')).final?.stopReason).toBe('length')
  const refused = await run.chat(asker, 'script:refused')
  expect(refused.items).toEqual([])
  expect(refused.final?.stopReason).toBe('refused')
  const slow = await run.chat(asker, 'script:slow')
  expect(slow.items).toEqual([text('First'), text(' second')])

  const image = await run.chat(asker, 'script:plain', { image: true, conversationId: 'conversation-1' })
  expect(image.final?.stopReason).toBe('end')

  const seen = (await modelWhen(run, 'a', (state) => state.requests.length >= 8)).requests
  expect(seen.map((request) => request.last)).toEqual(['script:plain', 'script:tool', 'script:usage', 'script:usage', 'script:length', 'script:refused', 'script:slow', 'script:plain'])
  expect(seen[1]).toMatchObject({ model: 'scripted-large', messages: 1, tools: ['get_time'], images: 0, instructions: 15, conversationId: null })
  expect(seen[7]).toMatchObject({ images: 1, conversationId: 'conversation-1' })
  expect((await run.state('b')).started, 'the second model was never asked while the first answered').toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:llm-0-1-falls-back-before-the-first-item] when the model first in the person\'s order fails before an item the next one answers, and when it fails after an item the integration keeps what it read, sees the failure, and no other model is asked', async () => {
  await run.reset()
  await run.setMode('a', 'refuse')
  const before = await run.chat(asker, 'script:plain')
  expect(before.items, 'one answer, from the second model').toEqual([text('Hello'), text(', '), text('world')])
  expect(before.final?.stopReason).toBe('end')
  expect(before.error).toBeNull()
  const b = await modelWhen(run, 'b', (state) => state.left.length === 1)
  expect(b.started).toEqual(['respond'])
  expect((await modelWhen(run, 'a', (state) => state.left.length === 1)).left, 'the first model was asked and gave its stream back').toEqual(['respond'])

  await run.reset()
  await run.setMode('a', 'drop')
  const after = await run.chat(asker, 'script:plain')
  expect(after.items, 'the item the first model sent stays read').toEqual([text('Start')])
  expect(after.final).toBeNull()
  expect(after.error).toBe('unavailable')
  await modelWhen(run, 'a', (state) => state.left.length === 1)
  expect((await run.state('b')).started, 'a stream already begun is never taken over').toEqual([])

  await run.setMode('a', 'serve')
  const unknown = await run.chat(asker, 'script:plain', { model: 'nobody' })
  expect(unknown).toEqual({ items: [], final: null, error: 'unavailable' })
  await run.reset()
  const small = await run.chat(asker, 'script:plain', { model: 'scripted-small', image: true })
  expect(small.items, 'a request the first model cannot take is not told to the asker as invalid: the second model, which reads images, answers').toEqual([text('Hello'), text(', '), text('world')])
  expect(small.error).toBeNull()
  expect((await modelWhen(run, 'a', (state) => state.left.length === 1)).requests, 'the first model refused it before recording it').toEqual([])
  expect((await modelWhen(run, 'b', (state) => state.left.length === 1)).requests[0]).toMatchObject({ model: 'scripted-small', images: 1 })
  await run.reset()
  expect((await run.chat(asker, 'script:plain', { model: 'scripted-small' })).final?.stopReason).toBe('end')
  expect((await run.state('b')).started, 'the first model answered a request it can take').toEqual([])
}, QA_TEST_TIMEOUT_MS)

// Last: the site that asks is opened in the tab in front, and the pages before it are gone from it.
it('[app:llm-0-1-respond-is-offered-to-a-site-under-a-budget] a Web3site that asks for LLM_0_1 is offered the Use your AI model row, is given a handle holding models and respond once the person allows it, reads an answer of respond to its end, and finds the next one refused limit once the daily budget of its grant is spent, while the integration of the same browser keeps its own use', async () => {
  expect(await callCode(asker.site, asker.view, ASK_CODE, 'holds', [])).toEqual({ value: '["models","respond"]' })
  const { site, view } = await openSite(run.app, run.chrome, 'model-site')
  try {
    const asked = askUseTracked(site, view, [MODEL_CODE])
    const panel = await waitQuestion(run.app)
    expect((await readRows(panel)).map((row) => row.words)).toContain('Use your AI model')
    await answerQuestion(run.app, 'Allow on this site')
    const outcome = await asked.outcome
    expect(outcome).toMatchObject({ handles: [{ code: MODEL_CODE }] })
    expect('handles' in outcome ? outcome.handles[0]?.functions.slice().sort() : null).toEqual(['models', 'respond'])
    expect(await callCode(site, view, MODEL_CODE, 'models', [])).toMatchObject({ value: expect.any(Array) })
  } finally {
    await site.close()
  }

  const spender = await openSite(run.app, run.chrome, 'model-spender', [{ code: MODEL_CODE, groups: ['respond'], budgets: { respond: 3 } }])
  try {
    const request = [{ role: 'user', parts: [{ type: 'text', text: 'hello' }] }]
    await startRun(spender.site, spender.view, 'first', MODEL_CODE, 'respond', [{ input: request }], { watchResult: true })
    const first = await runWhen(spender.site, spender.view, 'first', (seen) => ended(seen) && seen.result !== 'pending')
    expect(first.loop).toBe('done')
    expect(first.result).toMatchObject({ ok: true, value: { stopReason: 'end' } })
    await startRun(spender.site, spender.view, 'second', MODEL_CODE, 'respond', [{ input: request }], { watchResult: true })
    const second = await runWhen(spender.site, spender.view, 'second', (seen) => ended(seen) && seen.result !== 'pending')
    expect(second.items, 'a refused call reaches no model').toEqual([])
    expect(second.result).toEqual({ ok: false, code: 'limit' })
  } finally {
    await spender.site.close()
  }
  expect(await callCode(asker.site, asker.view, ASK_CODE, 'holds', [])).toEqual({ value: '["models","respond"]' })
}, QA_TEST_TIMEOUT_MS)
