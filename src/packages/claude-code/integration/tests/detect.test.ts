// test:changed reads test/integrations/claude-code-models-answer.json
import { describe, expect, it } from 'vitest'
import { parseModels } from '../detect.js'
import { MAX_DETECTED_MODELS, MAX_MODEL_DESCRIPTION_CHARS, MAX_MODEL_ID_CHARS, MAX_MODEL_NAME_CHARS } from '../limits.js'
import { RECORDED_MODELS } from './recorded.js'


const entry = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ value: 'sonnet', displayName: 'Sonnet 5.5', description: 'Efficient', resolvedModel: 'claude-sonnet-5-5', supportsEffort: true, supportedEffortLevels: ['low', 'medium', 'high'], ...over })

describe('parsing what the program lists', () => {
  it('reads the answer the real program was recorded giving: fourteen models with their ids, names, descriptions, resolved models and efforts', () => {
    const models = parseModels(RECORDED_MODELS)
    expect(models).toHaveLength(14)
    expect(models[0]).toEqual({ id: 'default', name: 'Default (recommended)', description: 'Opus 5.5 · Best for everyday, complex tasks', resolvedModel: 'claude-opus-5-5', effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] })
    expect(models.map((model) => model.id)).toEqual(['default', 'opus', 'claude-fable-5-2', 'sonnet', 'haiku', 'fable', 'claude-haiku-4-5-20251001', 'claude-sonnet-5', 'claude-opus-5', 'claude-fable-5', 'claude-opus-4-8', 'claude-opus-4-7', 'claude-opus-4-6', 'claude-sonnet-4-6'])
    expect(models.find((model) => model.id === 'claude-opus-4-6')?.effortLevels, 'a 4.6 model takes no xhigh').toEqual(['low', 'medium', 'high', 'max'])
    expect(models.find((model) => model.id === 'claude-haiku-4-5-20251001')?.effortLevels, 'a model that says nothing of effort takes none').toEqual([])
  })

  it('keeps only well-formed entries: no entry that is not an object, has no id, has an id that could be read as a flag or a path, or repeats an id', () => {
    const bad = ['text', 7, null, [], {}, entry({ value: '' }), entry({ value: 12 }), entry({ value: '-model' }), entry({ value: '--effort' }), entry({ value: 'has space' }), entry({ value: 'a/b' }), entry({ value: 'a;b' }), entry({ value: '"quoted"' }), entry({ value: 'x'.repeat(MAX_MODEL_ID_CHARS + 1) })]
    expect(parseModels(bad)).toEqual([])
    expect(parseModels([entry(), entry({ displayName: 'Again' }), entry({ value: 'opus[1m]' }), entry({ value: 'claude-opus-4-5-20251101' })]).map((model) => [model.id, model.name])).toEqual([['sonnet', 'Sonnet 5.5'], ['opus[1m]', 'Sonnet 5.5'], ['claude-opus-4-5-20251101', 'Sonnet 5.5']])
  })

  it('takes a list that is not a list for no models', () => {
    for (const value of [undefined, null, 'models', 3, {}, { length: 2 }]) expect(parseModels(value)).toEqual([])
  })

  it('caps the count of models and the length of every string, and turns line breaks and control characters into spaces', () => {
    const many = Array.from({ length: MAX_DETECTED_MODELS + 20 }, (_, at) => entry({ value: `model-${String(at)}` }))
    expect(parseModels(many)).toHaveLength(MAX_DETECTED_MODELS)
    const [long] = parseModels([entry({ displayName: `${'N'.repeat(500)}`, description: `first line\n\nsecond\u0000 line‮ ${'d'.repeat(900)}`, resolvedModel: 'r'.repeat(500) })])
    expect(long?.name).toHaveLength(MAX_MODEL_NAME_CHARS)
    expect(long?.description.length).toBeLessThanOrEqual(MAX_MODEL_DESCRIPTION_CHARS)
    expect(long?.description.startsWith('first line second line ')).toBe(true)
    expect(long?.description).not.toMatch(/[\n\u0000‮]/)
    expect(long?.resolvedModel, 'a resolved model that is not an id is not kept').toBe('')
  })

  it('uses the id as the name when the name is missing or empty, and an empty description when it is not text', () => {
    expect(parseModels([entry({ displayName: undefined, description: 5 }), entry({ value: 'two', displayName: ' \n ', description: undefined })]).map((model) => [model.name, model.description])).toEqual([['sonnet', ''], ['two', '']])
  })

  it('keeps only the efforts the program takes, lowest first, once each, and none for a model that does not say it takes effort', () => {
    expect(parseModels([entry({ supportedEffortLevels: ['max', 'low', 'low', 'turbo', 7, null, 'HIGH', 'xhigh'] })])[0]?.effortLevels).toEqual(['low', 'xhigh', 'max'])
    expect(parseModels([entry({ supportsEffort: false })])[0]?.effortLevels).toEqual([])
    expect(parseModels([entry({ supportedEffortLevels: 'high' })])[0]?.effortLevels).toEqual([])
    expect(parseModels([entry({ supportsEffort: undefined })])[0]?.effortLevels).toEqual([])
  })
})
