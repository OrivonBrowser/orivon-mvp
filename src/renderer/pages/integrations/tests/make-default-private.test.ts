import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import type { IntegrationGroup, IntegrationRow, IntegrationType, PageContext, Snapshot, TypeInfo, TypeView } from '../types.js'
import { cryptoView } from '../views/crypto.js'
import { typeListView } from '../views/type-list.js'

// There is no DOM under vitest: a document that builds elements and text is enough to see which buttons a draw offered.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node },
    addEventListener: () => {},
    removeEventListener: () => {}
  })
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(() => {
  typeListView.leave?.()
  cryptoView.leave?.()
  vi.unstubAllGlobals()
})

function row (type: IntegrationType, key: string, id: string, state: IntegrationRow['state']): IntegrationRow {
  return { id, key, type, name: id.toUpperCase(), builtIn: false, state, order: 0, isDefault: false, health: { status: 'working' }, privateWindows: true }
}

/** Draws a type's list of two rows, the first in use and the second idle, and gives back the labels of the buttons it offered. */
function buttons (view: TypeView, type: IntegrationType, key: string, isPrivate: boolean): string[] {
  const group: IntegrationGroup = { type, key, kind: 'exclusive', keepsDefault: false, heading: key, empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in' }
  const snapshot: Snapshot = { rows: [row(type, key, 'a', 'on'), row(type, key, 'b', 'idle')], groups: [group], gaps: [] }
  const info: TypeInfo = { type, label: 'Type', blurb: 'Type.' }
  const ctx = { snapshot, isPrivate, canFindOne: false, keepRows: false, announce: () => {}, say: () => {}, repaint: () => {}, refresh: () => {}, holdRedraws: () => () => {}, request: async () => ({ ok: true }), navigate: () => {} } as unknown as PageContext
  const root = new FakeNode('div')
  view.render(root as unknown as HTMLElement, info, ctx, { view: 'type', type })
  return root.querySelectorAll('.btn').map((button) => button.textContent).filter((text) => text.includes('default'))
}

describe('Make default in a private window', () => {
  it('is offered on the idle row of a Crypto in a normal window and not in a private one, where the press would only be refused', () => {
    expect(buttons(cryptoView, 'crypto', 'NOSTR_0_1', false)).toEqual(['Make default'])
    expect(buttons(cryptoView, 'crypto', 'NOSTR_0_1', true)).toEqual([])
  })

  it('is offered on the idle row of a protocol in a normal window and not in a private one', () => {
    expect(buttons(typeListView, 'protocol', 'web3', false)).toEqual(['Make default'])
    expect(buttons(typeListView, 'protocol', 'web3', true)).toEqual([])
  })

  it('is still offered in a private window on a type whose choice the window can hold in memory', () => {
    expect(buttons(typeListView, 'dashboard', 'new-tab', true)).toEqual(['Make default'])
  })
})
