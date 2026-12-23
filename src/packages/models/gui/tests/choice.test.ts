import { describe, expect, it } from 'vitest'
import type { ConnectionRow } from '../../gui-wire.js'
import { choiceOf, offersChoice } from '../choice.js'
import { CHOICE_WORDS } from '../words.js'
import { offer, row } from './support.js'

const ALL = ['low', 'medium', 'high', 'xhigh', 'max'] as const
const MODELS = [
  offer('opus', 'Opus 5.5', ALL, 'For complex work and everyday tasks'),
  offer('claude-opus-4-6', 'Opus 4.6', ['low', 'medium', 'high', 'max'], 'An older Opus'),
  offer('claude-haiku-4-5', 'Haiku 4.5', [], 'Fastest')
]

const chosen = (over: Partial<ConnectionRow> = {}, choice: Partial<ConnectionRow['choice']> = {}): ConnectionRow =>
  row('k', { choice: { models: MODELS, defaultModel: 'opus', model: null, effort: null, modelListed: true, effortListed: true, ...choice }, ...over })

const labels = (options: ReadonlyArray<{ label: string }>): string[] => options.map((option) => option.label)

describe('whether a row offers the choice', () => {
  it('offers it to a connection that is on, connected and lists models, and to no other', () => {
    expect(offersChoice(chosen())).toBe(true)
    expect(offersChoice(chosen({ on: false }))).toBe(false)
    for (const state of ['failing', 'needs-sign-in', 'usage-limit'] as const) expect(offersChoice(chosen({ state }))).toBe(false)
    expect(choiceOf(chosen({}, { models: [] }))).toBeNull()
  })
})

describe('the model list', () => {
  it('puts Default first, named for the model it stands for, then each model by its name', () => {
    const choice = choiceOf(chosen())
    expect(labels(choice?.model.options ?? [])).toEqual(['Default (Opus 5.5)', 'Opus 5.5', 'Opus 4.6', 'Haiku 4.5'])
    expect(choice?.model.options.map((option) => option.value)).toEqual(['', 'opus', 'claude-opus-4-6', 'claude-haiku-4-5'])
  })

  it('selects Default with no choice and shows the description of the model that runs, or the chosen one and its own', () => {
    expect(choiceOf(chosen())?.model).toMatchObject({ selected: 0, note: 'For complex work and everyday tasks', gone: false })
    const older = choiceOf(chosen({}, { model: 'claude-opus-4-6' }))
    expect(older?.model.options[older.model.selected]?.label).toBe('Opus 4.6')
    expect(older?.model.note).toBe('An older Opus')
  })

  it('shows no line for a model that has no description', () => {
    expect(choiceOf(chosen({}, { models: [offer('a', 'Claude A')], defaultModel: 'a' }))?.model.note).toBe('')
  })

  it('says a chosen model that is no longer offered is gone, with a placeholder that cannot be chosen', () => {
    const choice = choiceOf(chosen({}, { model: 'claude-opus-4-7', modelListed: false }))
    expect(choice?.model.options[0]).toEqual({ value: '', label: CHOICE_WORDS.modelGone, gone: true })
    expect(choice?.model).toMatchObject({ selected: 0, gone: true, note: 'The model you chose is no longer offered, so calls use the default.' })
  })
})

describe('the effort list', () => {
  it('starts with the model’s default and lists the levels the running model takes, in order, with their words', () => {
    const effort = choiceOf(chosen())?.effort
    expect(labels(effort?.options ?? [])).toEqual(['Model’s default', 'Low', 'Medium', 'High', 'Extra high', 'Max'])
    expect(effort?.options.map((option) => option.value)).toEqual(['', 'low', 'medium', 'high', 'xhigh', 'max'])
    expect(labels(choiceOf(chosen({}, { model: 'claude-opus-4-6' }))?.effort?.options ?? [])).toEqual(['Model’s default', 'Low', 'Medium', 'High', 'Max'])
  })

  it('selects the effort chosen, and follows the default model when the chosen one is gone', () => {
    const effort = choiceOf(chosen({}, { effort: 'high' }))?.effort
    expect(effort?.options[effort.selected]?.label).toBe('High')
    expect(choiceOf(chosen({}, { model: 'gone', modelListed: false }))?.effort?.options).toHaveLength(6)
  })

  it('is not offered when the model that runs takes no effort', () => {
    expect(choiceOf(chosen({}, { model: 'claude-haiku-4-5' }))?.effort).toBeNull()
  })

  it('says an effort the model does not take is not offered, and keeps a way to clear it even when the model takes none', () => {
    const takes = choiceOf(chosen({}, { model: 'claude-opus-4-6', effort: 'xhigh', effortListed: false }))?.effort
    expect(takes?.options[0]).toEqual({ value: '', label: CHOICE_WORDS.effortGone, gone: true })
    expect(takes).toMatchObject({ selected: 0, gone: true, note: 'The effort you chose is not offered by the model that runs, so its own default is used.' })
    expect(labels(choiceOf(chosen({}, { model: 'claude-haiku-4-5', effort: 'high', effortListed: false }))?.effort?.options ?? [])).toEqual(['Not offered by this model', 'Model’s default'])
  })

  it('carries the line that says a higher effort uses more, only when the effort is offered', () => {
    expect(choiceOf(chosen())?.help).toBe('A higher effort thinks longer and uses more of the plan or key.')
    expect(choiceOf(chosen({}, { model: 'claude-haiku-4-5' }))?.help).toBe('')
  })
})
