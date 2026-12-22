import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConnectionRow } from '../../gui-wire.js'
import { modelChoice } from '../choice-view.js'
import type { ChoiceChange, ChoiceHandlers } from '../choice-view.js'
import { rowModel } from '../row-model.js'
import { FakeNode, NOW, installDocument, offer, row } from './support.js'

beforeEach(installDocument)
afterEach(() => { vi.unstubAllGlobals() })

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
const chosen = (choice: Partial<ConnectionRow['choice']> = {}): ConnectionRow => row('k', {
  name: 'Work key',
  choice: { models: [offer('opus', 'Opus 5.5', LEVELS, 'For complex work'), offer('haiku', 'Haiku 4.5')], defaultModel: 'opus', model: null, effort: null, modelListed: true, effortListed: true, ...choice }
})

function handlers (refusal = ''): ChoiceHandlers & { changes: Array<[string, ChoiceChange]> } {
  const changes: Array<[string, ChoiceChange]> = []
  return { changes, choose: (id, change) => { changes.push([id, change]) }, refusal: () => refusal }
}

const drawn = (of: ConnectionRow, with_: ChoiceHandlers): FakeNode => modelChoice(rowModel(of, 0, 1, NOW), with_) as unknown as FakeNode

describe('the choice drawn on a row', () => {
  it('draws nothing for a row that is not connected', () => {
    expect(modelChoice(rowModel({ ...chosen(), state: 'failing', reason: 'connection' }, 0, 1, NOW), handlers())).toBeNull()
  })

  it('draws a labelled select for the model and one for the effort, each with its line described', () => {
    const group = drawn(chosen(), handlers())
    expect(group.attributes['aria-label']).toBe('Model and effort for Work key')
    const [model, effort] = group.named('select') as [FakeNode, FakeNode]
    expect(group.named('label').map((label) => label.textContent)).toEqual(['Model', 'Effort'])
    expect(group.named('label').map((label) => (label as unknown as { htmlFor: string }).htmlFor)).toEqual([model.id, effort.id])
    expect(model.children.map((option) => option.textContent)).toEqual(['Default (Opus 5.5)', 'Opus 5.5', 'Haiku 4.5'])
    expect(effort.children.map((option) => option.textContent)).toEqual(['Model’s default', 'Low', 'Medium', 'High', 'Extra high', 'Max'])
    for (const select of [model, effort]) {
      const described = select.attributes['aria-describedby']?.split(' ') ?? []
      expect(described.length).toBeGreaterThan(0)
      for (const id of described) expect(group.all().some((node) => node.id === id), `${id} is on the page`).toBe(true)
    }
    expect(group.all().find((node) => node.id === model.attributes['aria-describedby'])?.textContent).toBe('For complex work')
  })

  it('gives each select a key that keeps the keyboard on it across a redraw', () => {
    expect(drawn(chosen(), handlers()).named('select').map((select) => select.dataset['focus'])).toEqual(['model:k:model', 'model:k:effort'])
  })

  it('sends only the field that changed: a model, or an effort, and null for the default', () => {
    const asked = handlers()
    const [model, effort] = drawn(chosen(), asked).named('select') as [FakeNode, FakeNode]
    for (const [select, value] of [[model, 'haiku'], [effort, 'high'], [effort, ''], [model, '']] as const) {
      select.value = value
      select.listeners['change']?.()
    }
    expect(asked.changes).toEqual([['k', { model: 'haiku' }], ['k', { effort: 'high' }], ['k', { effort: null }], ['k', { model: null }]])
  })

  it('leaves out the effort select for a model that takes none', () => {
    expect(drawn(chosen({ model: 'haiku' }), handlers()).named('select')).toHaveLength(1)
  })

  it('says a choice that is gone, and the gone option cannot be picked', () => {
    const group = drawn(chosen({ model: 'old', modelListed: false }), handlers())
    expect(group.named('p').map((node) => node.textContent)).toContain('The model you chose is no longer offered, so calls use the default.')
    const first = (group.named('select')[0] as FakeNode).children[0] as FakeNode
    expect(first.textContent).toBe('No longer offered')
    expect(first.disabled).toBe(true)
  })

  it('shows what the host refused with, as an alert that both selects are described by', () => {
    const group = drawn(chosen(), handlers('The model that will run takes no such effort.'))
    const alert = group.named('p').find((node) => node.id.endsWith('-refusal'))
    expect(alert?.textContent).toBe('The model that will run takes no such effort.')
    for (const select of group.named('select')) expect(select.attributes['aria-describedby']?.split(' ')).toContain(alert?.id)
  })
})
