import { describe, expect, it } from 'vitest'
import type { ModelRowView } from '../../../../main/standards/models-view.js'
import { CHOICE_WORDS } from '../model-words.js'
import { choiceOf, offersChoice } from '../models-choice.js'

const ALL = ['low', 'medium', 'high', 'xhigh', 'max'] as const
const NO_XHIGH = ['low', 'medium', 'high', 'max'] as const

const model = (id: string, name: string, effortLevels: ModelRowView['models'][number]['effortLevels'] = [], description = ''): ModelRowView['models'][number] => ({ id, name, description, effortLevels })

/** The models of a Claude Code that answered: its own `default` alias first, as the program lists it. */
const CLAUDE = [
  model('default', 'Default (recommended)', ALL, 'Opus 5.5 · Best for everyday, complex tasks'),
  model('opus', 'Opus 5.5', ALL, 'For complex work and everyday tasks'),
  model('claude-opus-4-6', 'Opus 4.6', NO_XHIGH, 'An older Opus'),
  model('claude-haiku-4-5', 'Haiku 4.5', [], 'Fastest')
]

const row = (over: Partial<ModelRowView> = {}, choice: Partial<ModelRowView['choice']> = {}): ModelRowView => ({
  id: 'claude-code', kind: 'claude-code', kindLabel: 'Your Claude Code', name: 'Claude Code', billing: 'subscription', local: true, on: true, position: 1, models: CLAUDE,
  choice: { defaultModel: 'default', model: null, effort: null, modelListed: true, effortListed: true, ...choice }, state: 'connected', reason: '', words: '', calls: 0, inputTokens: 0, outputTokens: 0, ...over
})

const labels = (options: ReadonlyArray<{ label: string }>): string[] => options.map((option) => option.label)

describe('whether a row offers the choice', () => {
  it('offers it to a connection that is on, connected and lists models', () => {
    expect(offersChoice(row())).toBe(true)
  })

  it('offers it to none that is off, not connected or lists no model', () => {
    expect(offersChoice(row({ on: false }))).toBe(false)
    expect(offersChoice(row({ state: 'failing', reason: 'connection' }))).toBe(false)
    expect(offersChoice(row({ state: 'needs-sign-in', reason: 'auth' }))).toBe(false)
    expect(offersChoice(row({ state: 'usage-limit', reason: 'usage-limit' }))).toBe(false)
    expect(offersChoice(row({ models: [] }))).toBe(false)
    expect(choiceOf(row({ models: [] }))).toBeNull()
  })
})

describe('the model list', () => {
  it('puts Default first, once, and then each detected model by its name', () => {
    const choice = choiceOf(row())
    expect(labels(choice?.model.options ?? [])).toEqual(['Default (recommended)', 'Opus 5.5', 'Opus 4.6', 'Haiku 4.5'])
    expect(choice?.model.options.map((option) => option.value)).toEqual(['', 'opus', 'claude-opus-4-6', 'claude-haiku-4-5'])
  })

  it('names the model Default stands for when it is not itself called Default', () => {
    const choice = choiceOf(row({ kind: 'anthropic', models: [model('a', 'Claude A'), model('b', 'Claude B')] }, { defaultModel: 'a' }))
    expect(labels(choice?.model.options ?? [])).toEqual(['Default (Claude A)', 'Claude A', 'Claude B'])
  })

  it('selects Default with no choice, and shows the description of the model that runs', () => {
    const choice = choiceOf(row())
    expect(choice?.model.selected).toBe(0)
    expect(choice?.model.note).toBe('Opus 5.5 · Best for everyday, complex tasks')
    expect(choice?.model.gone).toBe(false)
  })

  it('selects the model chosen and shows its own description', () => {
    const choice = choiceOf(row({}, { model: 'claude-opus-4-6' }))
    expect(choice?.model.options[choice.model.selected]?.label).toBe('Opus 4.6')
    expect(choice?.model.note).toBe('An older Opus')
  })

  it('shows Default when the model chosen is the one Default is listed as', () => {
    const choice = choiceOf(row({}, { model: 'default' }))
    expect(choice?.model.selected).toBe(0)
  })

  it('shows no line for a model that has no description', () => {
    const choice = choiceOf(row({ kind: 'anthropic', models: [model('a', 'Claude A')] }, { defaultModel: 'a' }))
    expect(choice?.model.note).toBe('')
  })

  it('says a model chosen that is no longer offered is gone, selects a placeholder that cannot be chosen, and says calls use the default', () => {
    const choice = choiceOf(row({}, { model: 'claude-opus-4-7', modelListed: false }))
    expect(choice?.model.options[0]).toEqual({ value: '', label: CHOICE_WORDS.modelGone, gone: true })
    expect(choice?.model.selected).toBe(0)
    expect(choice?.model.note).toBe('The model you chose is no longer offered, so calls use the default.')
    expect(choice?.model.gone).toBe(true)
    expect(labels(choice?.model.options ?? []).slice(1)).toEqual(['Default (recommended)', 'Opus 5.5', 'Opus 4.6', 'Haiku 4.5'])
  })
})

describe('the effort list', () => {
  it('starts with the model’s default and lists the levels the default model takes, in order, with their words', () => {
    const effort = choiceOf(row())?.effort
    expect(labels(effort?.options ?? [])).toEqual(['Model’s default', 'Low', 'Medium', 'High', 'Extra high', 'Max'])
    expect(effort?.options.map((option) => option.value)).toEqual(['', 'low', 'medium', 'high', 'xhigh', 'max'])
    expect(effort?.selected).toBe(0)
  })

  it('lists the levels of the model chosen, which leave out one it does not take', () => {
    const effort = choiceOf(row({}, { model: 'claude-opus-4-6' }))?.effort
    expect(labels(effort?.options ?? [])).toEqual(['Model’s default', 'Low', 'Medium', 'High', 'Max'])
  })

  it('selects the effort chosen', () => {
    const effort = choiceOf(row({}, { effort: 'high' }))?.effort
    expect(effort?.options[effort.selected]?.label).toBe('High')
  })

  it('is not offered when the model that runs takes no effort', () => {
    expect(choiceOf(row({}, { model: 'claude-haiku-4-5' }))?.effort).toBeNull()
    expect(choiceOf(row({ kind: 'ollama', models: [model('m', 'Llama')] }, { defaultModel: 'm' }))?.effort).toBeNull()
  })

  it('follows the model that runs: the default when the model chosen is gone', () => {
    const effort = choiceOf(row({}, { model: 'gone', modelListed: false }))?.effort
    expect(effort?.options).toHaveLength(6)
  })

  it('says an effort chosen that the model does not take is not offered, and keeps a way to clear it even when the model takes none', () => {
    const takes = choiceOf(row({}, { model: 'claude-opus-4-6', effort: 'xhigh', effortListed: false }))?.effort
    expect(takes?.options[0]).toEqual({ value: '', label: CHOICE_WORDS.effortGone, gone: true })
    expect(takes?.selected).toBe(0)
    expect(takes?.note).toBe('The effort you chose is not offered by the model that runs, so its own default is used.')
    expect(takes?.gone).toBe(true)
    const none = choiceOf(row({}, { model: 'claude-haiku-4-5', effort: 'high', effortListed: false }))?.effort
    expect(labels(none?.options ?? [])).toEqual(['Not offered by this model', 'Model’s default'])
    expect(none?.gone).toBe(true)
  })

  it('carries the line that says a higher effort uses more, only when the effort is offered', () => {
    expect(choiceOf(row())?.help).toBe('A higher effort thinks longer and uses more of the plan or key.')
    expect(choiceOf(row({}, { model: 'claude-haiku-4-5' }))?.help).toBe('')
  })
})

describe('asking the program again', () => {
  it('is offered for the person’s Claude Code and no other connection', () => {
    expect(choiceOf(row())?.detect).toBe(true)
    expect(choiceOf(row({ kind: 'anthropic', models: [model('a', 'Claude A')] }, { defaultModel: 'a' }))?.detect).toBe(false)
  })
})
