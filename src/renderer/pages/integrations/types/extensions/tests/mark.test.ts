import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationMark } from '../../../../../../trust/integration-mark.js'
import type { IntegrationRow } from '../../../types.js'
import { FakeNode } from '../../../../../tests/fake-dom.js'
import { extensionRowsKey } from '../rows-key.js'
import type { ExtensionRow } from '../state.js'
import type { PageContext } from '../types.js'
import { markBadge, markCell, markRowIdOf } from '../views/mark.js'

// There is no DOM under vitest: a document that builds elements and text is enough to see what the card draws.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const card = (parts: Record<string, unknown>): ExtensionRow => ({ id: 'abc', name: 'Fixture', version: '1', description: '', enabled: true, builtIn: false, iconDataUrl: undefined, parts })
const marks = (held: Record<string, IntegrationMark | undefined>): PageContext => ({ markOf: (id: string) => held[id] }) as unknown as PageContext
const drawn = (node: unknown): FakeNode[] => (node as FakeNode | null)?.kids ?? []

describe('the Web3 mark on a card of the Extensions type', () => {
  it('reads the row of the registry that main named for the card, and nothing else', () => {
    expect(markRowIdOf(card({ integration: { rowId: 'chrome-extension://abc' } }))).toBe('chrome-extension://abc')
    expect(markRowIdOf(card({}))).toBeUndefined()
    expect(markRowIdOf(card({ integration: 'chrome-extension://abc' }))).toBeUndefined()
    expect(markRowIdOf(card({ integration: { rowId: 7 } }))).toBeUndefined()
    expect(markRowIdOf(card({ integration: { rowId: '' } }))).toBeUndefined()
  })

  it('draws the mark the providers gave the card\'s row, graded and named after the provider', () => {
    const held = marks({ 'chrome-extension://abc': { level: 3, by: 'Attila' } })
    const chips = drawn(markBadge.render(card({ integration: { rowId: 'chrome-extension://abc' } }), held))
    expect(chips.map((chip) => chip.textContent)).toEqual(['Web2.5'])
    expect(chips[0]?.getAttribute('aria-label')).toBe('Integration level 3 (Web2.5), judged by Attila')
  })

  it('draws Web? for a card whose row no provider judged, and the red "!" of a warning', () => {
    const held = marks({ 'builtin:ublock': { level: null, why: 'no-score', warning: 'Warning: malware (Attila)' } })
    const [chip] = drawn(markBadge.render(card({ integration: { rowId: 'builtin:ublock' } }), held))
    expect(chip?.textContent).toBe('Web?')
    expect(chip?.dataset['warned']).toBe('true')
  })

  it('draws nothing for a card main named no row for, or a row with no mark', () => {
    expect(markBadge.render(card({}), marks({ 'chrome-extension://abc': { level: 4, by: 'Attila' } }))).toBeNull()
    expect(markBadge.render(card({ integration: { rowId: 'chrome-extension://abc' } }), marks({}))).toBeNull()
  })

  it('draws the mark of the built-in extension that was taken away, in the same place as its card would', () => {
    expect(drawn(markCell({ level: 4, by: 'Attila' })).map((chip) => chip.textContent)).toEqual(['Web3'])
    expect(markCell(undefined)).toBeNull()
  })
})

describe('extensionRowsKey: what makes the Extensions view draw itself again', () => {
  const row = (over: Partial<IntegrationRow> = {}): IntegrationRow => ({
    id: 'chrome-extension://abc', key: 'extension', type: 'extension', name: 'Fixture', builtIn: false, state: 'on', order: 1, isDefault: false,
    health: { status: 'working' }, privateWindows: false, ...over
  })

  it('changes when a verdict lands on an extension row, so its card shows the mark without a reload', () => {
    const asking = extensionRowsKey([row({ mark: { level: null, why: 'asking' } })])
    expect(extensionRowsKey([row({ mark: { level: null, why: 'asking' } })])).toBe(asking)
    expect(extensionRowsKey([row({ mark: { level: 4, by: 'Attila' } })])).not.toBe(asking)
    expect(extensionRowsKey([row()])).not.toBe(asking)
  })

  it('does not change with a row of another type, which the view does not show', () => {
    const before = extensionRowsKey([row()])
    expect(extensionRowsKey([row(), row({ id: 'builtin:helios', type: 'network-node', mark: { level: 4, by: 'Attila' } })])).toBe(before)
  })
})
