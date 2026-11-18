import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelRowView } from '../../../../main/standards/models-view.js'
import { rowModel } from '../models-model.js'
import { modelChoice } from '../views/model-choice.js'
import type { ChoiceChange, ChoiceHandlers } from '../views/model-choice.js'

// A page without a browser: the elements are plain objects that keep their text, their children, their attributes and their handlers, which is all the view is read by.
class FakeNode {
  children: FakeNode[] = []
  dataset: Record<string, string> = {}
  attributes: Record<string, string> = {}
  listeners: Record<string, () => void> = {}
  className = ''
  textContent = ''
  id = ''
  value = ''
  selectedIndex = 0
  disabled = false
  onclick: (() => void) | undefined
  constructor (readonly tag: string) {}
  append (...nodes: Array<FakeNode | string>): void { for (const node of nodes) this.children.push(typeof node === 'string' ? Object.assign(new FakeNode('#text'), { textContent: node }) : node) }
  setAttribute (name: string, value: string): void { this.attributes[name] = value }
  addEventListener (name: string, listener: () => void): void { this.listeners[name] = listener }
  all (): FakeNode[] { return [this, ...this.children.flatMap((child) => child.all())] }
  named (tag: string): FakeNode[] { return this.all().filter((node) => node.tag === tag) }
}

beforeEach(() => { vi.stubGlobal('document', { createElement: (tag: string) => new FakeNode(tag), createTextNode: (text: string) => Object.assign(new FakeNode('#text'), { textContent: text }) }) })
afterEach(() => { vi.unstubAllGlobals() })

const NOW = new Date(2026, 10, 6, 15, 30).getTime()
const ALL = ['low', 'medium', 'high', 'xhigh', 'max'] as const

const claude = (choice: Partial<ModelRowView['choice']> = {}): ModelRowView => ({
  id: 'claude-code', kind: 'claude-code', kindLabel: 'Your Claude Code', name: 'Claude Code', billing: 'subscription', local: true, on: true, position: 1, state: 'connected', reason: '', words: '', calls: 0, inputTokens: 0, outputTokens: 0,
  models: [
    { id: 'default', name: 'Default (recommended)', description: 'Opus 5.5 · Best for everyday', effortLevels: [...ALL] },
    { id: 'opus', name: 'Opus 5.5', description: 'For complex work', effortLevels: [...ALL] },
    { id: 'haiku', name: 'Haiku 4.5', description: '', effortLevels: [] }
  ],
  choice: { defaultModel: 'default', model: null, effort: null, modelListed: true, effortListed: true, ...choice }
})

function handlers (over: Partial<ChoiceHandlers> = {}): ChoiceHandlers & { changes: Array<[string, ChoiceChange]>, detected: string[] } {
  const changes: Array<[string, ChoiceChange]> = []
  const detected: string[] = []
  return { changes, detected, choose: (id, change) => { changes.push([id, change]) }, detect: (id) => { detected.push(id) }, detecting: () => false, refusal: () => '', ...over }
}

const drawn = (row: ModelRowView, with_: ChoiceHandlers): FakeNode => modelChoice(rowModel(row, 0, 1, NOW), with_) as unknown as FakeNode

describe('the choice drawn on a row', () => {
  it('draws nothing for a row that is not connected', () => {
    expect(modelChoice(rowModel({ ...claude(), state: 'failing', reason: 'connection' }, 0, 1, NOW), handlers())).toBeNull()
  })

  it('draws a labelled select for the model and one for the effort, each with its line described', () => {
    const group = drawn(claude(), handlers())
    expect(group.attributes['aria-label']).toBe('Model and effort for Claude Code')
    const [model, effort] = group.named('select') as [FakeNode, FakeNode]
    expect(group.named('label').map((label) => label.textContent)).toEqual(['Model', 'Effort'])
    expect(group.named('label').map((label) => (label as unknown as { htmlFor: string }).htmlFor)).toEqual([model.id, effort.id])
    expect(model.children.map((option) => option.textContent)).toEqual(['Default (recommended)', 'Opus 5.5', 'Haiku 4.5'])
    expect(effort.children.map((option) => option.textContent)).toEqual(['Model’s default', 'Low', 'Medium', 'High', 'Extra high', 'Max'])
    for (const select of [model, effort]) {
      const described = select.attributes['aria-describedby']?.split(' ') ?? []
      expect(described.length).toBeGreaterThan(0)
      for (const id of described) expect(group.all().some((node) => node.id === id), `${id} is on the page`).toBe(true)
    }
    expect(group.all().find((node) => node.id === model.attributes['aria-describedby'])?.textContent, 'the description of the model that runs').toBe('Opus 5.5 · Best for everyday')
  })

  it('gives each select a key that keeps the keyboard on it across a redraw', () => {
    const group = drawn(claude(), handlers())
    expect(group.named('select').map((select) => select.dataset['focus'])).toEqual(['model:claude-code:model', 'model:claude-code:effort'])
    expect(group.named('button').map((button) => button.dataset['focus'])).toEqual(['model:claude-code:detect'])
  })

  it('sends only the field that changed: a model, or an effort, and null for the default', () => {
    const asked = handlers()
    const [model, effort] = drawn(claude(), asked).named('select') as [FakeNode, FakeNode]
    model.value = 'opus'
    model.listeners['change']?.()
    effort.value = 'high'
    effort.listeners['change']?.()
    effort.value = ''
    effort.listeners['change']?.()
    model.value = ''
    model.listeners['change']?.()
    expect(asked.changes).toEqual([['claude-code', { model: 'opus' }], ['claude-code', { effort: 'high' }], ['claude-code', { effort: null }], ['claude-code', { model: null }]])
  })

  it('leaves out the effort select for a model that takes none', () => {
    const group = drawn(claude({ model: 'haiku' }), handlers())
    expect(group.named('select')).toHaveLength(1)
  })

  it('draws Detect again for the person’s Claude Code only, disabled while the program is asked, and asks for it when pressed', () => {
    const asked = handlers()
    const button = drawn(claude(), asked).named('button')[0] as FakeNode
    expect(button.textContent).toBe('Detect again')
    expect(button.disabled).toBe(false)
    button.onclick?.()
    expect(asked.detected).toEqual(['claude-code'])
    expect((drawn(claude(), handlers({ detecting: () => true })).named('button')[0] as FakeNode).disabled).toBe(true)
    expect(drawn({ ...claude(), kind: 'anthropic', id: 'k' }, handlers()).named('button')).toHaveLength(0)
  })

  it('says a choice that is gone, in a line the select is described by', () => {
    const group = drawn(claude({ model: 'old', modelListed: false }), handlers())
    const notes = group.named('p').map((node) => node.textContent)
    expect(notes).toContain('The model you chose is no longer offered, so calls use the default.')
    const model = group.named('select')[0] as FakeNode
    expect(model.children[0]?.textContent).toBe('No longer offered')
    expect((model.children[0] as unknown as { disabled: boolean }).disabled, 'a choice that is gone cannot be picked').toBe(true)
  })

  it('shows what main refused with, as an alert beside the controls that both selects are described by', () => {
    const group = drawn(claude(), handlers({ refusal: () => 'The model that will run takes no such effort.' }))
    const alert = group.named('p').find((node) => node.attributes['role'] === undefined && node.id.endsWith('-refusal'))
    expect(alert?.textContent).toBe('The model that will run takes no such effort.')
    for (const select of group.named('select')) expect(select.attributes['aria-describedby']?.split(' ')).toContain(alert?.id)
  })
})
