import { describe, expect, it } from 'vitest'
import { changeChoice, choiceStatusOf, choiceView, effortListed, effortOn, isEffortChange, modelListed, modelStateOf, runsAs, storedChoiceOf } from '../model-choice.js'
import type { Choosable, ChoiceOffer } from '../model-choice.js'

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
const models: readonly Choosable[] = [
  { id: 'default', effortLevels: LEVELS },
  { id: 'older', effortLevels: ['low', 'medium', 'high', 'max'] },
  { id: 'plain', effortLevels: [] }
]

describe('what a call that names no model runs', () => {
  it('is the model the person chose while the connection still lists it, and the default otherwise', () => {
    expect(runsAs(models, 'default', {})).toBe('default')
    expect(runsAs(models, 'default', { model: 'older' })).toBe('older')
    expect(runsAs(models, 'default', { model: 'gone' }), 'a choice the list no longer holds is not applied').toBe('default')
  })

  it('says whether the model chosen is still listed, and that a choice of none is never missing', () => {
    expect(modelListed(models, {})).toBe(true)
    expect(modelListed(models, { model: 'older' })).toBe(true)
    expect(modelListed(models, { model: 'gone' })).toBe(false)
  })
})

describe('the effort a model is asked to work at', () => {
  it('is the level chosen when the model lists it, and none when it does not or none was chosen', () => {
    expect(effortOn(models[0], 'xhigh')).toBe('xhigh')
    expect(effortOn(models[1], 'xhigh')).toBeUndefined()
    expect(effortOn(models[2], 'low')).toBeUndefined()
    expect(effortOn(models[0], undefined)).toBeUndefined()
    expect(effortOn(models[0], 'turbo')).toBeUndefined()
    expect(effortOn(undefined, 'low')).toBeUndefined()
  })

  it('is judged on the model that runs without being named, chosen or the default', () => {
    expect(effortListed(models, 'default', { effort: 'xhigh' })).toBe(true)
    expect(effortListed(models, 'default', { model: 'older', effort: 'xhigh' })).toBe(false)
    expect(effortListed(models, 'default', { model: 'gone', effort: 'xhigh' }), 'the default runs, and takes it').toBe(true)
    expect(effortListed(models, 'plain', { effort: 'low' })).toBe(false)
    expect(effortListed(models, 'plain', {}), 'nothing chosen is never missing').toBe(true)
  })

  it('is a level, null or nothing when it comes from a page', () => {
    for (const good of [undefined, null, ...LEVELS]) expect(isEffortChange(good)).toBe(true)
    for (const bad of ['turbo', 'HIGH', '', 3, {}, [], true]) expect(isEffortChange(bad), String(bad)).toBe(false)
  })
})

describe('changing the choice', () => {
  it('keeps a model the list holds and an effort the model takes', () => {
    expect(changeChoice(models, 'default', {}, { model: 'older', effort: 'max' })).toEqual({ ok: true, choice: { model: 'older', effort: 'max' } })
    expect(changeChoice(models, 'default', {}, { effort: 'xhigh' }), 'the default model runs and takes it').toEqual({ ok: true, choice: { effort: 'xhigh' } })
  })

  it('refuses a model the list does not hold and an effort the model that will run does not take', () => {
    expect(changeChoice(models, 'default', {}, { model: 'gone' })).toEqual({ ok: false, reason: 'unknown-model' })
    expect(changeChoice(models, 'default', {}, { model: 'older', effort: 'xhigh' })).toEqual({ ok: false, reason: 'no-effort' })
    expect(changeChoice(models, 'default', {}, { model: 'plain', effort: 'low' })).toEqual({ ok: false, reason: 'no-effort' })
    expect(changeChoice(models, 'default', { model: 'older' }, { effort: 'xhigh' }), 'judged on the model already chosen').toEqual({ ok: false, reason: 'no-effort' })
    expect(changeChoice(models, 'default', {}, { effort: 'turbo' as never })).toEqual({ ok: false, reason: 'no-effort' })
  })

  it('returns a field to the default with null and leaves a field that was left out as it was', () => {
    const held = { model: 'older', effort: 'high' } as const
    expect(changeChoice(models, 'default', held, { effort: null })).toEqual({ ok: true, choice: { model: 'older' } })
    expect(changeChoice(models, 'default', held, { model: null })).toEqual({ ok: true, choice: { effort: 'high' } })
    expect(changeChoice(models, 'default', held, { model: null, effort: null })).toEqual({ ok: true, choice: {} })
    expect(changeChoice(models, 'default', held, {})).toEqual({ ok: true, choice: held })
  })

  it('drops an effort the new model does not take when only the model changes, and keeps one it does', () => {
    expect(changeChoice(models, 'default', { effort: 'xhigh' }, { model: 'older' })).toEqual({ ok: true, choice: { model: 'older' } })
    expect(changeChoice(models, 'default', { effort: 'high' }, { model: 'older' })).toEqual({ ok: true, choice: { model: 'older', effort: 'high' } })
    expect(changeChoice(models, 'default', { model: 'older', effort: 'high' }, { model: 'plain' })).toEqual({ ok: true, choice: { model: 'plain' } })
  })

  it('forgets a model the list no longer holds at the next change, and judges the effort on the default that runs', () => {
    expect(changeChoice(models, 'default', { model: 'gone', effort: 'xhigh' }, { effort: 'high' })).toEqual({ ok: true, choice: { effort: 'high' } })
    expect(changeChoice(models, 'default', { model: 'gone' }, { model: 'older' })).toEqual({ ok: true, choice: { model: 'older' } })
  })

  it('offers no effort for a list whose models take none', () => {
    const bare: readonly Choosable[] = [{ id: 'sonnet', effortLevels: [] }]
    expect(changeChoice(bare, 'sonnet', {}, { effort: 'low' })).toEqual({ ok: false, reason: 'no-effort' })
    expect(changeChoice(bare, 'sonnet', {}, { model: 'sonnet' })).toEqual({ ok: true, choice: { model: 'sonnet' } })
  })
})

describe('what the page and a report are told', () => {
  const offers: readonly ChoiceOffer[] = models.map((model) => ({ ...model, name: model.id, description: `The ${model.id} model` }))

  it('gives the page the models, what is chosen, and whether the connection still offers it', () => {
    const view = choiceView(offers, 'default', { model: 'gone', effort: 'high' })
    expect(view).toMatchObject({ defaultModel: 'default', model: 'gone', effort: 'high', modelListed: false, effortListed: true })
    expect(view.models.map((model) => model.id)).toEqual(['default', 'older', 'plain'])
    expect(choiceView(offers, 'default', {})).toMatchObject({ model: null, effort: null, modelListed: true, effortListed: true })
    expect(choiceView(offers, 'default', { model: 'plain', effort: 'low' })).toMatchObject({ modelListed: true, effortListed: false })
  })

  it('gives a report words and a level, never the id of a model', () => {
    expect(modelStateOf(models, {})).toBe('none')
    expect(modelStateOf(models, { model: 'older' })).toBe('listed')
    expect(modelStateOf(models, { model: 'gone' })).toBe('not-listed')
    expect(choiceStatusOf(models, {})).toEqual({ model: 'none', effort: 'model-default' })
    expect(choiceStatusOf(models, { model: 'older', effort: 'max' })).toEqual({ model: 'listed', effort: 'max' })
    expect(JSON.stringify(choiceStatusOf(models, { model: 'older' }))).not.toContain('older')
  })
})

describe('what a file keeps of the choice', () => {
  it('is a model of a bounded length and a known level, and nothing else', () => {
    expect(storedChoiceOf({ model: 'opus', effort: 'high', extra: 'x' }, 64)).toEqual({ model: 'opus', effort: 'high' })
    expect(storedChoiceOf({ model: 'm'.repeat(65), effort: 'turbo' }, 64)).toEqual({})
    expect(storedChoiceOf({ model: '', effort: 3 }, 64)).toEqual({})
    expect(storedChoiceOf(null, 64)).toEqual({})
    expect(storedChoiceOf('opus', 64)).toEqual({})
  })
})
