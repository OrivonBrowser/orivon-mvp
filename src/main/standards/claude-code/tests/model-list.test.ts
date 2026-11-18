// test:changed reads test/integrations/claude-code-models-answer.json
import { describe, expect, it } from 'vitest'
import type { Catalogue } from '../../model-providers/model-lists.js'
import { parseModels } from '../detect-models.js'
import type { Detection } from '../detect-models.js'
import { CLAUDE_MODELS, DEFAULT_MODEL_ID, DETECTED_CONTEXT_TOKENS, DETECTED_OUTPUT_TOKENS, DETECT_RETRY_MS } from '../limits.js'
import { chosenFrom, createModelDetector, defaultIdOf, effortFor, fallbackList, listFrom, modelOf, runsFrom } from '../model-list.js'
import type { ClaudeModel, ClaudeModelList } from '../model-list.js'
import type { Program } from '../program-finder.js'
import { RECORDED_MODELS } from './fixture-support.js'

const recorded: Detection = { ok: true, models: parseModels(RECORDED_MODELS) }
const catalogue: Catalogue = new Map([
  ['claude-opus-5-5', { name: 'Claude Opus 5.5', contextTokens: 1_000_000, outputTokens: 128_000, tools: true, images: true }],
  ['claude-haiku-4-5-20251001', { name: 'Claude Haiku 4.5', contextTokens: 200_000, outputTokens: 64_000, tools: true, images: true }]
])
const program = (version = '2.1.296', path = '/home/person/.local/bin/claude'): Program => ({ path, leadingArgs: [], pathKind: 'home-install', format: 'elf', version })

describe('the listing of the detected models', () => {
  it('is each model as an `LLM_0_1` entry: its id, its name, tools and pictures, and the limits of the library\'s catalogue for the model it resolves to', () => {
    const list = listFrom(recorded, catalogue)
    expect(list).toMatchObject({ source: 'detected', why: '', defaultId: 'default' })
    expect(list.models).toHaveLength(14)
    expect(list.models[0]?.entry).toEqual({ id: 'default', name: 'Default (recommended)', contextTokens: 1_000_000, outputTokens: 128_000, tools: true, images: true })
    expect(list.models.find((model) => model.entry.id === 'claude-haiku-4-5-20251001')?.entry).toMatchObject({ contextTokens: 200_000, outputTokens: 64_000 })
  })

  it('gives the fallback list\'s limits to a model the catalogue does not know, and to every model when there is no catalogue', () => {
    const unknown = listFrom(recorded, catalogue).models.find((model) => model.entry.id === 'sonnet')
    expect(unknown?.entry).toMatchObject({ contextTokens: DETECTED_CONTEXT_TOKENS, outputTokens: DETECTED_OUTPUT_TOKENS })
    expect(listFrom(recorded, undefined).models.every((model) => model.entry.contextTokens === DETECTED_CONTEXT_TOKENS && model.entry.outputTokens === DETECTED_OUTPUT_TOKENS)).toBe(true)
  })

  it('never lets an answer be longer than its window', () => {
    const odd: Catalogue = new Map([['claude-opus-5-5', { name: 'x', contextTokens: 50_000, outputTokens: 128_000, tools: true, images: true }]])
    expect(modelOf(parseModels(RECORDED_MODELS)[0]!, odd).entry).toMatchObject({ contextTokens: 50_000, outputTokens: 50_000 })
  })

  it('keeps the description, the resolved model and the efforts apart from the entry, so none of them reaches an answer of `models`', () => {
    const model = listFrom(recorded, catalogue).models[0]
    expect(model).toMatchObject({ description: 'Opus 5.5 · Best for everyday, complex tasks', resolvedModel: 'claude-opus-5-5', effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] })
    expect(Object.keys(model?.entry ?? {}).sort()).toEqual(['contextTokens', 'id', 'images', 'name', 'outputTokens', 'tools'])
  })
})

describe('the model a request that names none runs with', () => {
  const one = (id: string): ClaudeModel => ({ entry: { id, name: id, contextTokens: 1, outputTokens: 1, tools: true, images: true }, description: '', resolvedModel: '', effortLevels: [] })

  it('is `default` when the program lists it, else the first it lists, else nothing', () => {
    expect(defaultIdOf([one('opus'), one(DEFAULT_MODEL_ID), one('sonnet')])).toBe('default')
    expect(defaultIdOf([one('opus'), one('sonnet')])).toBe('opus')
    expect(defaultIdOf([])).toBe('')
  })

  it('is `sonnet` for the fallback list, as before the program was asked', () => {
    for (const list of [fallbackList('timeout'), fallbackList('not-asked')]) {
      expect(list.defaultId).toBe('sonnet')
      expect(list.models.map((model) => model.entry)).toEqual(CLAUDE_MODELS)
      expect(list.models.every((model) => model.effortLevels.length === 0)).toBe(true)
    }
    expect(fallbackList('timeout')).toMatchObject({ source: 'fallback', why: 'timeout' })
    expect(fallbackList('not-asked')).toMatchObject({ source: 'not-asked', why: '' })
  })

  it('names the model of a request: the one it names if the list holds it, the default if it names none, and nothing for one the list does not hold', () => {
    const list = listFrom(recorded, undefined)
    expect(chosenFrom(list, undefined)?.entry.id).toBe('default')
    expect(chosenFrom(list, 'haiku')?.entry.id).toBe('haiku')
    expect(chosenFrom(list, 'gpt-9')).toBeUndefined()
    expect(chosenFrom(fallbackList('refused'), undefined)?.entry.id).toBe('sonnet')
    expect(chosenFrom(fallbackList('refused'), 'claude-opus-5')).toBeUndefined()
  })
})

describe('the effort a model may be given', () => {
  const list = listFrom(recorded, undefined)
  const model = (id: string): ClaudeModel => list.models.find((each) => each.entry.id === id) as ClaudeModel

  it('is the level the model lists, and nothing for a level it does not', () => {
    expect(effortFor(model('opus'), 'xhigh')).toBe('xhigh')
    expect(effortFor(model('claude-opus-4-6'), 'xhigh'), 'a 4.6 model takes no xhigh').toBeUndefined()
    expect(effortFor(model('claude-opus-4-6'), 'max')).toBe('max')
    expect(effortFor(model('claude-haiku-4-5-20251001'), 'low'), 'a model that takes no effort').toBeUndefined()
    expect(effortFor(model('opus'), 'turbo')).toBeUndefined()
    expect(effortFor(model('opus'), undefined)).toBeUndefined()
    expect(effortFor(fallbackList('timeout').models[0] as ClaudeModel, 'high'), 'the fallback list does not know any').toBeUndefined()
  })
})

describe('keeping the answer per program', () => {
  function detector (answers: Detection[] = [recorded]): { readonly asked: Program[], readonly clock: { now: number }, readonly detector: ReturnType<typeof createModelDetector> } {
    const asked: Program[] = []
    const clock = { now: 1_000_000 }
    const made = createModelDetector({ ask: async (found) => { asked.push(found); return answers[Math.min(asked.length - 1, answers.length - 1)] as Detection }, catalogue: async () => catalogue, now: () => clock.now })
    return { asked, clock, detector: made }
  }

  it('asks once for a program and its version, and holds the answer', async () => {
    const { asked, detector: made } = detector()
    expect(made.held().source, 'before any is asked').toBe('not-asked')
    const first = await made.list(program())
    const second = await made.list(program())
    expect(asked).toHaveLength(1)
    expect(second).toBe(first)
    expect(made.held()).toBe(first)
    expect(first.source).toBe('detected')
  })

  it('asks again when the program\'s version or its path is not the one it was asked for', async () => {
    const { asked, detector: made } = detector()
    await made.list(program('2.1.296'))
    await made.list(program('2.1.300'))
    await made.list(program('2.1.300', '/usr/local/bin/claude'))
    await made.list(program('2.1.296'))
    expect(asked.map((found) => `${found.path} ${found.version}`)).toEqual(['/home/person/.local/bin/claude 2.1.296', '/home/person/.local/bin/claude 2.1.300', '/usr/local/bin/claude 2.1.300'])
  })

  it('asks once for calls made together', async () => {
    const { asked, detector: made } = detector()
    const [one, two] = await Promise.all([made.list(program()), made.list(program())])
    expect(asked).toHaveLength(1)
    expect(one).toBe(two)
  })

  it('holds a failure for a few minutes, so a program that does not answer is not started for every listing, and asks it again after that', async () => {
    const { asked, clock, detector: made } = detector([{ ok: false, failure: 'timeout' }, recorded])
    expect((await made.list(program())).why).toBe('timeout')
    clock.now += DETECT_RETRY_MS - 1
    expect((await made.list(program())).why).toBe('timeout')
    expect(asked).toHaveLength(1)
    clock.now += 1
    expect((await made.list(program())).source).toBe('detected')
    expect(asked).toHaveLength(2)
  })

  it('drops everything held when told to, and asks again; the list held until the new answer is the last one', async () => {
    const { asked, detector: made } = detector([recorded, { ok: false, failure: 'no-answer' }])
    const first = await made.list(program())
    made.forget()
    expect(made.held(), 'what was last found stays until a new answer replaces it').toBe(first)
    const again = await made.list(program())
    expect(asked).toHaveLength(2)
    expect(again).toMatchObject({ source: 'fallback', why: 'no-answer' })
    expect(made.held()).toBe(again)
  })

  it('can forget the list shown as well, which is then not asked again', async () => {
    const { detector: made } = detector()
    await made.list(program())
    made.reset()
    expect(made.held().source).toBe('not-asked')
  })

  it('does not keep an answer that was being made when it was dropped', async () => {
    let release: (value: Detection) => void = () => undefined
    const asked: number[] = []
    const made = createModelDetector({ ask: async () => { asked.push(1); return await new Promise<Detection>((resolve) => { release = resolve }) }, catalogue: async () => undefined, now: () => 0 })
    const slow = made.list(program())
    made.forget()
    release(recorded)
    await slow
    release = () => undefined
    expect(made.held().source, 'the answer of before the drop is not the answer after it').toBe('not-asked')
  })

  it('lists with the fallback limits when the catalogue cannot be read', async () => {
    const made = createModelDetector({ ask: async () => recorded, catalogue: async () => { throw new Error('no catalogue') }, now: () => 0 })
    expect((await made.list(program())).models[0]?.entry).toMatchObject({ contextTokens: DETECTED_CONTEXT_TOKENS, outputTokens: DETECTED_OUTPUT_TOKENS })
  })
})

describe('the model a request runs with', () => {
  const list = (): ClaudeModelList => listFrom({ ok: true, models: parseModels(RECORDED_MODELS) }, undefined)

  it('is the one it names, then the one the person chose while the list holds it, then the default', () => {
    expect(runsFrom(list(), 'opus', 'sonnet')?.entry.id).toBe('opus')
    expect(runsFrom(list(), undefined, 'sonnet')?.entry.id).toBe('sonnet')
    expect(runsFrom(list(), undefined, 'gone')?.entry.id, 'a choice the list no longer holds is not applied').toBe('default')
    expect(runsFrom(list(), undefined, undefined)?.entry.id).toBe('default')
  })

  it('is nothing for a model the request names that the list does not hold, whatever the person chose', () => {
    expect(runsFrom(list(), 'gpt-9', 'sonnet')).toBeUndefined()
  })
})
