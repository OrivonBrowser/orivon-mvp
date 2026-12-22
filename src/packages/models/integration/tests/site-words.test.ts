// What a site reads when the package's connections fail: the package answers `LLM_0_1` through the router's site face, and nothing of the service, the plan or where it runs reaches the site.
import { describe, expect, it } from 'vitest'
import type { ModelRequest, ModelFinal, ModelItem } from '../../../../standards/llm/model-types.js'
import { FAILURE_KINDS } from '../../../../standards/llm/failure-words.js'
import { HELLO, answers, fake, modelsOf, respondOf, rig as faceRig } from '../../../../main/standards/site-models/tests/face-support.js'
import type { ListedModel, Read } from '../../../../main/standards/site-models/tests/face-support.js'
import { context, rig } from './support.js'

/** What the words a site reads must not hold: the names of the services, of the plans and programs behind them, and of where they run. */
const NAMES = /openai|anthropic|claude|chatgpt|gpt|gemini|google|\bxai\b|grok|openrouter|ollama|llama|\bplans?\b|subscription|\bmax\b|program|this computer|local|\bkey\b|sign-in|signed|balance|quota|credit|usage limit|resets|connection|service|server/i

async function through (answer: (typeof FAILURE_KINDS)[number] | 'fails-after-item' | 'ok'): Promise<{ read: Read, models: Array<{ id: string }> }> {
  const r = rig()
  const id = await r.add()
  r.engine.answers.set(id, answer)
  const provider = fake({
    id: 'model-aaaaaaaaaaaa',
    billing: 'subscription',
    models: async () => await r.provider.models?.(context()) as ListedModel[],
    respond: (request: ModelRequest) => (answer === 'ok' ? answers() : (asked: ModelRequest) => r.provider.respond?.(context(), asked) as AsyncGenerator<ModelItem, ModelFinal>)(request, context() as never)
  })
  const rigged = faceRig([provider])
  const models = await modelsOf(rigged) as Array<{ id: string }>
  return { read: await respondOf(rigged, { model: models[0]?.id ?? '' }), models }
}

const wordsOf = (read: Read): string => read.error === undefined ? '' : `${read.error.code}: ${read.error.message} ${read.error.platformCode ?? ''}`

describe('what a site reads when the package\'s connections fail', () => {
  it('names nothing for any failure kind of a connection, or a failure after the first item', async () => {
    for (const kind of [...FAILURE_KINDS, 'fails-after-item' as const]) {
      const { read } = await through(kind)
      expect(read.error, kind).toBeDefined()
      expect(wordsOf(read), kind).not.toMatch(NAMES)
      expect(read.error?.platformCode, 'no reason of the connection reaches the site').toBeUndefined()
    }
  })

  it('reads the answer and nothing beside it', async () => {
    const { read } = await through('ok')
    expect(read.error).toBeUndefined()
    expect(read.items).toEqual(HELLO)
    expect(Object.keys(read.final ?? {}).sort()).toEqual(['stopReason', 'usage'])
  })
})
