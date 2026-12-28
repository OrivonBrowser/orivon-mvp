// test:changed reads test/integrations/claude-code-models-answer.json
import { describe, expect, it } from 'vitest'
import { parseModels } from '../detect.js'
import type { Detection } from '../detect.js'
import { CLAUDE_MODELS, DEFAULT_MODEL_ID, DETECTED_CONTEXT_TOKENS, DETECTED_OUTPUT_TOKENS, DETECT_RETRY_MS } from '../limits.js'
import { chosenFrom, createModelDetector, defaultIdOf, effortFor, fallbackList, listedEntry, listFrom, makerName, runsFrom } from '../model-list.js'
import type { ClaudeModel, ClaudeModelList } from '../model-list.js'
import { createSettings } from '../settings.js'
import { RECORDED_MODELS } from './recorded.js'

/** The package's storage, empty. */
const memory = (): ReturnType<typeof createSettings> => {
  const held = new Map<string, string>()
  return createSettings({ getItem: (key) => held.get(key) ?? null, setItem: (key, value) => { held.set(key, value) }, removeItem: (key) => { held.delete(key) } })
}

const recorded: Detection = { ok: true, models: parseModels(RECORDED_MODELS) }
describe('the listing of the detected models', () => {
  it('is each model as an `LLM_0_1` entry: its id, its name, tools and pictures, and the window and output limit of a model the program states none for', () => {
    const list = listFrom(recorded)
    expect(list).toMatchObject({ source: 'detected', why: '', defaultId: 'default' })
    expect(list.models).toHaveLength(14)
    expect(list.models[0]?.entry).toEqual({ id: 'default', name: 'Default (recommended)', contextTokens: DETECTED_CONTEXT_TOKENS, outputTokens: DETECTED_OUTPUT_TOKENS, tools: true, images: true })
  })

  it('keeps the description and the efforts out of the entry of `models`, and names the maker\'s model only as `known`', () => {
    const model = listFrom(recorded).models[0] as ClaudeModel
    expect(model).toMatchObject({ description: 'Opus 5.5 · Best for everyday, complex tasks', resolvedModel: 'claude-opus-5-5', effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] })
    expect(Object.keys(model.entry).sort()).toEqual(['contextTokens', 'id', 'images', 'name', 'outputTokens', 'tools'])
    expect(listedEntry(model)).toEqual({ ...model.entry, known: { id: 'claude-opus-5-5', name: 'Claude Opus 5.5' } })
    expect(listedEntry(fallbackList('timeout').models[0] as ClaudeModel)).not.toHaveProperty('known')
  })
})

describe('the name a model is known by', () => {
  it('is read from the maker\'s id, never from the program\'s menu', () => {
    for (const [id, name] of [['claude-opus-5-5', 'Claude Opus 5.5'], ['claude-sonnet-5', 'Claude Sonnet 5'], ['claude-haiku-4-5-20251001', 'Claude Haiku 4.5'], ['claude-opus-5-5[1m]', 'Claude Opus 5.5'], ['something-else', 'something-else']] as const) expect(makerName(id)).toBe(name)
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
    const list = listFrom(recorded)
    expect(chosenFrom(list, undefined)?.entry.id).toBe('default')
    expect(chosenFrom(list, 'haiku')?.entry.id).toBe('haiku')
    expect(chosenFrom(list, 'gpt-9')).toBeUndefined()
    expect(chosenFrom(fallbackList('refused'), undefined)?.entry.id).toBe('sonnet')
    expect(chosenFrom(fallbackList('refused'), 'claude-opus-5')).toBeUndefined()
  })
})

describe('the effort a model may be given', () => {
  const list = listFrom(recorded)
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

describe('keeping the answer', () => {
  function detector (answers: Detection[] = [recorded]): { readonly asked: number[], readonly clock: { now: number }, readonly detector: ReturnType<typeof createModelDetector> } {
    const asked: number[] = []
    const clock = { now: 1_000_000 }
    const made = createModelDetector({ kept: memory(), ask: async () => { asked.push(clock.now); return answers[Math.min(asked.length - 1, answers.length - 1)] as Detection }, now: () => clock.now })
    return { asked, clock, detector: made }
  }

  it('asks once and holds the answer', async () => {
    const { asked, detector: made } = detector()
    expect(made.held().source, 'before any is asked').toBe('not-asked')
    const first = await made.list()
    expect(await made.list()).toBe(first)
    expect(asked).toHaveLength(1)
    expect(made.held()).toBe(first)
    expect(first.source).toBe('detected')
  })

  it('asks once for calls made together', async () => {
    const { asked, detector: made } = detector()
    const [one, two] = await Promise.all([made.list(), made.list()])
    expect(asked).toHaveLength(1)
    expect(one).toBe(two)
  })

  it('holds a failure for a few minutes, so a program that does not answer is not started for every listing, and asks it again after that', async () => {
    const { asked, clock, detector: made } = detector([{ ok: false, failure: 'timeout' }, recorded])
    expect((await made.list()).why).toBe('timeout')
    clock.now += DETECT_RETRY_MS - 1
    expect((await made.list()).why).toBe('timeout')
    expect(asked).toHaveLength(1)
    clock.now += 1
    expect((await made.list()).source).toBe('detected')
    expect(asked).toHaveLength(2)
  })

  it('drops the answer held when told to, and asks again; what the program said last stands while it says nothing new', async () => {
    const { asked, detector: made } = detector([recorded, { ok: false, failure: 'no-answer' }])
    const first = await made.list()
    made.forget()
    expect(made.held(), 'what was last found stays until a new answer replaces it').toBe(first)
    const again = await made.list()
    expect(asked).toHaveLength(2)
    expect(again).toEqual({ ...first, why: 'no-answer' })
    expect(made.held()).toBe(again)
  })

  it('does not keep an answer that was being made when it was dropped', async () => {
    let release: (value: Detection) => void = () => undefined
    const made = createModelDetector({ kept: memory(), ask: async () => await new Promise<Detection>((resolve) => { release = resolve }), now: () => 0 })
    const slow = made.list()
    made.forget()
    release(recorded)
    await slow
    expect(made.held().source, 'the answer of before the drop is not the answer after it').toBe('not-asked')
  })
})

describe('the list the program gave last', () => {
  it('stands for the next start before anything is asked, and is what a page that cannot ask says', async () => {
    const kept = memory()
    const first = await createModelDetector({ kept, ask: async () => recorded, now: () => 0 }).list()
    const next = createModelDetector({ kept, ask: async () => ({ ok: false, failure: 'not-started' }), now: () => 0 })
    expect(next.held()).toEqual(first)
    expect(next.known()).toEqual(first)
    expect((await next.list()).models.map(listedEntry)).toEqual(first.models.map(listedEntry))
  })

  it('is none before the program ever gave one, and none when what is kept cannot be read', () => {
    expect(createModelDetector({ kept: memory(), ask: async () => recorded, now: () => 0 }).known()).toBeUndefined()
    for (const text of ['{', '7', '[{"value":"a b"}]']) {
      expect(createSettings({ getItem: () => text, setItem: () => {}, removeItem: () => {} }).models(), text).toEqual([])
    }
  })
})

describe('the model a request runs with', () => {
  const list = (): ClaudeModelList => listFrom({ ok: true, models: parseModels(RECORDED_MODELS) })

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
