// What a site reads when a call of `LLM_0_1` is refused, whatever the connection said: the error code, in words that name no provider, no plan, no program
// and not this computer. Every failure kind a connection can end with, before the first item and after it, the budget spent, and a model nobody offers.
import { describe, expect, it } from 'vitest'
import { fail } from '../../../../broker/errors.js'
import { FAILURE_KINDS, failureError } from '../../model-providers/failure-kinds.js'
import { CONNECTION, build, fakeRunner, message } from '../../model-providers/tests/provider-support.js'
import type { FakeRunner } from '../../model-providers/tests/provider-support.js'
import { END, HELLO, MODEL, SITE, answers, failsAfterFirst, failsFirst, fake, model, modelsOf, respondOf, rig } from './face-support.js'
import type { Read } from './face-support.js'

/** What the words a site reads must not hold: the names of the services, of the plans and programs behind them, and of where they run. */
const NAMES = /openai|anthropic|claude|chatgpt|gpt|gemini|google|\bxai\b|grok|openrouter|ollama|llama|\bplans?\b|subscription|\bmax\b|program|this computer|local|\bkey\b|sign-in|signed|balance|quota|credit|usage limit|resets|connection|service|server/i

const GPT_5 = model('gpt-5', { known: { id: 'gpt-5', name: 'GPT-5' } })

const BAD_NEWS = [
  'Claude usage limit reached|resets at 5pm on your Max plan',
  'You have reached the usage limit of your ChatGPT plan',
  'The Claude Code program on this computer could not start',
  'Ollama at 127.0.0.1:11434 refused the connection',
  'Incorrect API key provided for your OpenAI account'
]

function wordsOf (read: Read | undefined): string {
  const error = read?.error
  return error === undefined ? '' : `${error.code}: ${error.message} ${error.platformCode ?? ''}`
}

describe('what a site reads when a connection fails', () => {
  it('names nothing for any failure kind, before the first item', async () => {
    for (const kind of FAILURE_KINDS) {
      const only = fake({ id: 'model-aaaaaaaaaaaa', billing: 'subscription', models: [GPT_5], respond: failsFirst(failureError(kind)) })
      const read = await respondOf(rig([only]), { model: 'gpt-5' })
      expect(read.error, kind).toBeDefined()
      expect(wordsOf(read), kind).not.toMatch(NAMES)
      expect(only.asked.filter((each) => each.fn === 'respond'), kind).toHaveLength(1)
    }
  })

  it('names nothing for any failure kind, after the first item', async () => {
    for (const kind of FAILURE_KINDS) {
      const only = fake({ id: 'model-aaaaaaaaaaaa', billing: 'subscription', models: [GPT_5], respond: failsAfterFirst(failureError(kind)) })
      const read = await respondOf(rig([only]), { model: 'gpt-5' })
      expect(read.items, kind).toEqual([HELLO[0]])
      expect(read.error, kind).toBeDefined()
      expect(wordsOf(read), kind).not.toMatch(NAMES)
    }
  })

  it('names nothing of what a connection said in its own words, for any code it can fail with', async () => {
    for (const code of ['unavailable', 'timeout', 'denied', 'limit', 'invalid', 'closed', 'internal'] as const) {
      for (const said of BAD_NEWS) {
        for (const respond of [failsFirst(fail(code, said, undefined, 'usage-limit')), failsAfterFirst(fail(code, said, undefined, 'usage-limit')), failsFirst(new Error(said))]) {
          const only = fake({ id: 'model-aaaaaaaaaaaa', billing: 'subscription', models: [GPT_5], respond })
          const read = await respondOf(rig([only]), { model: 'gpt-5' })
          expect(read.error, `${code}: ${said}`).toBeDefined()
          expect(wordsOf(read), `${code}: ${said}`).not.toMatch(NAMES)
          expect(read.error?.platformCode, 'no reason of the connection reaches the site').toBeUndefined()
        }
      }
    }
  })

  it('names nothing when the model is one nobody offers, or when none can list', async () => {
    const only = fake({ id: 'model-aaaaaaaaaaaa', billing: 'subscription', models: [GPT_5] })
    expect(wordsOf(await respondOf(rig([only]), { model: 'gpt-4' }))).not.toMatch(NAMES)
    const down = fake({ id: 'model-aaaaaaaaaaaa', billing: 'subscription', models: async () => { throw failureError('auth') } })
    const listed = await modelsOf(rig([down]))
    expect(Array.isArray(listed)).toBe(false)
    expect(wordsOf({ items: [], error: listed as Read['error'] & object })).not.toMatch(NAMES)
  })

  it('names nothing when the budget of the site is spent, and the connection is not asked', async () => {
    const only = fake({ id: 'model-aaaaaaaaaaaa', billing: 'subscription', models: [GPT_5], respond: answers(HELLO) })
    const rigged = rig([only], { budget: 5 })
    expect((await respondOf(rigged, { model: 'gpt-5' })).final).toEqual(END)
    const read = await respondOf(rigged, { model: 'gpt-5' })
    expect(read.error).toMatchObject({ code: 'limit', platformCode: 'budget' })
    expect(wordsOf(read)).not.toMatch(NAMES)
    expect(only.asked.filter((each) => each.fn === 'respond')).toHaveLength(1)
  })
})

describe('what a site reads when the browser\'s own connections fail', () => {
  const connection = { ...CONNECTION, models: [{ id: 'gpt-5', name: 'GPT-5', contextTokens: 400_000, outputTokens: 128_000, tools: true, images: true }] }

  async function through (script: FakeRunner['script']): Promise<Read> {
    const runner = fakeRunner()
    runner.script = script
    const built = await build({ connection, runner })
    // The browser's own connection says nothing of which model it serves, so a site asks for it by the id it was offered.
    const rigged = rig([built.provider])
    const listed = await modelsOf(rigged) as Array<{ id: string }>
    expect(listed).toHaveLength(1)
    return await respondOf(rigged, { model: listed[0]?.id ?? '' })
  }

  it('names nothing when the service says the plan or the balance is spent, refuses the key or cannot be reached', async () => {
    for (const said of ['insufficient_quota', 'subscription_sharing_usage_limit_exceeded', 'invalid_api_key', 'ECONNREFUSED', 'model_not_found', 'context_length_exceeded', 'rate_limit']) {
      const read = await through(() => (async function * () { yield { type: 'error' as const, reason: 'error' as const, error: message('error', said) } })())
      expect(read.error, said).toBeDefined()
      expect(wordsOf(read), said).not.toMatch(NAMES)
    }
  })

  it('reads the answer the connection gave, and nothing beside it', async () => {
    const read = await through(() => (async function * () { yield { type: 'text_delta' as const, delta: 'Hello' }; yield { type: 'done' as const, reason: 'stop' as const, message: message('stop') } })())
    expect(read.error).toBeUndefined()
    expect(read.items).toEqual([{ type: 'text', text: 'Hello' }, { type: 'usage', usage: { inputTokens: 10, outputTokens: 4 } }])
    expect(Object.keys(read.final ?? {}).sort()).toEqual(['stopReason', 'usage'])
    expect(MODEL).toBe('LLM_0_1')
    expect(SITE).toMatch(/^https:/)
  })
})
