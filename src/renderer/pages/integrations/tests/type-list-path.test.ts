import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import type { IntegrationGroup, IntegrationRow, PageContext, Snapshot, TypeInfo } from '../types.js'
import { pathOfGroup } from '../path-model.js'
import { pathStrip } from '../views/path-strip.js'
import { typeListView } from '../views/type-list.js'

// There is no DOM under vitest: a document that builds elements and text is enough to read the strip and the list back.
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
  vi.unstubAllGlobals()
})

const INFO: TypeInfo = { type: 'network-node', label: 'Nodes', blurb: 'Nodes.' }
const GROUP: IntegrationGroup = { type: 'network-node', key: 'BTC_0_1', kind: 'ordered', keepsDefault: false, heading: 'BTC_0_1', empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in' }

function row (id: string, order: number, extra: Partial<IntegrationRow> = {}): IntegrationRow {
  return { id, key: 'BTC_0_1', type: 'network-node', name: id.toUpperCase(), builtIn: true, state: 'on', order, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra }
}

function draw (root: FakeNode, shown: Snapshot): void {
  const ctx = { snapshot: shown, isPrivate: false, canFindOne: false, keepRows: false, announce: () => {}, say: () => {}, repaint: () => {}, refresh: () => {}, holdRedraws: () => () => {}, request: async () => ({ ok: true }), navigate: () => {} } as unknown as PageContext
  typeListView.render(root as unknown as HTMLElement, INFO, ctx, { view: 'type', type: 'network-node' })
}

const chipsOf = (root: FakeNode): string[] => root.querySelectorAll('.path-chip').map((chip) => chip.className.replace('path-chip ', ''))

describe('the PATH strip', () => {
  it('is one box labelled Path with a chip for each step, an arrow after every chip but the last, and the path in one sentence as its name', () => {
    const snapshot: Snapshot = { rows: [row('a', 0, { state: 'off' }), row('b', 1)], groups: [GROUP], gaps: [] }
    const path = pathOfGroup(snapshot, GROUP)
    const strip = pathStrip(path as NonNullable<typeof path>) as unknown as FakeNode
    expect(strip.querySelector('.path-label')?.textContent).toBe('Path')
    expect(strip.querySelectorAll('.path-chip').map((chip) => chip.classes.has('cause') ? 'cause' : chip.classes.has('skipped') ? 'skipped' : chip.classes.has('first') ? 'first' : chip.classes.has('answer') ? 'answer' : 'other'))
      .toEqual(['cause', 'skipped', 'first', 'answer'])
    expect(strip.querySelectorAll('.path-arrow')).toHaveLength(3)
    expect(strip.attrs.get('aria-label')).toBe('Path of a request: A site asks for BTC_0_1, answered by B.')
    expect(strip.querySelector('.path-list')?.attrs.get('aria-hidden')).toBe('true')
    expect(strip.querySelectorAll('.path-tag').map((tag) => tag.textContent)).toEqual(['skipped'])
  })

  it('writes a code in its own face and draws the mark of an integration as a tile, a glyph for a step with none', () => {
    const snapshot: Snapshot = { rows: [row('a', 0, { icon: 'chainlink' })], groups: [GROUP], gaps: [] }
    const strip = pathStrip(pathOfGroup(snapshot, GROUP) as NonNullable<ReturnType<typeof pathOfGroup>>) as unknown as FakeNode
    expect(strip.querySelectorAll('.path-word').map((word) => word.className)).toEqual(['path-word mono', 'path-word', 'path-word'])
    expect(strip.querySelectorAll('.glyph')).toHaveLength(1)
    expect(strip.querySelectorAll('.path-mark')).toHaveLength(3)
  })
})

describe('the PATH strip in the list of a type', () => {
  it('stands over the rows of its group, under the group heading', () => {
    const root = new FakeNode('div')
    draw(root, { rows: [row('a', 0), row('b', 1)], groups: [GROUP], gaps: [] })
    const order = root.querySelector('.group')?.kids.map((kid) => kid.classes.has('group-head') ? 'head' : kid.classes.has('path-strip') ? 'path' : kid.classes.has('rows') ? 'rows' : 'other')
    expect(order).toEqual(['head', 'path', 'rows'])
  })

  it('follows the controls: a row switched off is skipped and the next row answers, on the next draw', () => {
    const root = new FakeNode('div')
    draw(root, { rows: [row('a', 0), row('b', 1)], groups: [GROUP], gaps: [] })
    expect(chipsOf(root)).toEqual(['cause', 'first', 'step', 'answer'])
    draw(root, { rows: [row('a', 0, { state: 'off' }), row('b', 1)], groups: [GROUP], gaps: [] })
    expect(chipsOf(root)).toEqual(['cause', 'skipped', 'first', 'answer'])
    expect(root.querySelector('.path-strip')?.attrs.get('aria-label')).toContain('answered by B')
    draw(root, { rows: [row('a', 0, { state: 'off' }), row('b', 1, { state: 'off' })], groups: [GROUP], gaps: [] })
    expect(chipsOf(root)).toEqual(['cause', 'skipped', 'skipped', 'miss'])
  })

  it('says no answer over a group no row serves', () => {
    const root = new FakeNode('div')
    draw(root, { rows: [], groups: [{ ...GROUP, empty: true }], gaps: [] })
    expect(chipsOf(root)).toEqual(['cause', 'miss'])
    expect(root.querySelector('.empty-key')).not.toBeNull()
  })

  it('draws one strip for each group, and none for a group of a type that has no path', () => {
    const root = new FakeNode('div')
    const other: IntegrationGroup = { ...GROUP, key: 'ETH_0_1', heading: 'ETH_0_1' }
    draw(root, { rows: [row('a', 0), row('b', 0, { key: 'ETH_0_1' })], groups: [GROUP, other], gaps: [] })
    expect(root.querySelectorAll('.path-strip')).toHaveLength(2)
    const catalogue: IntegrationGroup = { ...GROUP, type: 'catalogue', key: 'catalogue', kind: 'additive', heading: null }
    const second = new FakeNode('div')
    typeListView.render(second as unknown as HTMLElement, { type: 'catalogue', label: 'Catalogue', blurb: 'Sites.' }, { snapshot: { rows: [row('c', 0, { type: 'catalogue', key: 'catalogue' })], groups: [catalogue], gaps: [] }, isPrivate: false, canFindOne: false, keepRows: false, announce: () => {}, say: () => {}, repaint: () => {}, refresh: () => {}, holdRedraws: () => () => {}, request: async () => ({ ok: true }), navigate: () => {} } as unknown as PageContext, { view: 'type', type: 'catalogue' })
    expect(second.querySelectorAll('.path-strip')).toHaveLength(0)
    expect(second.querySelectorAll('.irow')).toHaveLength(1)
  })

  it('no longer draws the type\'s title and line, which the frame over every view holds', () => {
    const root = new FakeNode('div')
    draw(root, { rows: [row('a', 0)], groups: [GROUP], gaps: [] })
    expect(root.querySelectorAll('.type-title')).toHaveLength(0)
    expect(root.querySelectorAll('.type-blurb')).toHaveLength(0)
  })
})
