import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import { typeHeadOf } from '../index-model.js'
import type { TypeHead } from '../index-model.js'
import type { IndexItem, IntegrationRow, Snapshot } from '../types.js'
import { typeFrame } from '../views/type-frame.js'

beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const glyph = (): SVGSVGElement => new FakeNode('svg') as unknown as SVGSVGElement
const row = (id: string, type: IntegrationRow['type']): IntegrationRow => ({ id, key: 'k', type, name: id, builtIn: true, state: 'on', order: 0, isDefault: false, health: { status: 'working' }, privateWindows: true })
const snapshot: Snapshot = { rows: [row('a', 'tunnel'), row('b', 'tunnel'), row('c', 'catalogue')], groups: [], gaps: [] }
const count = (type: IntegrationRow['type']) => (shown: Snapshot): number => shown.rows.filter((each) => each.type === type).length

const ITEMS: Array<IndexItem | 'separator'> = [
  { id: 'tunnel', label: 'Tunnel', place: { view: 'type', type: 'tunnel' }, icon: glyph, count: count('tunnel') },
  'separator',
  { id: 'library', label: 'Libraries', place: { view: 'type', type: 'library' }, icon: glyph },
  { id: 'health', label: 'Health', place: { view: 'health' }, icon: glyph }
]

describe('the head of a type\'s list', () => {
  it('reads its words from the type, and its count and glyph from the type\'s line in the index, so the number is the index\'s', () => {
    const head = typeHeadOf(ITEMS, { type: 'tunnel', label: 'Tunnel', blurb: 'A tunnel carries your traffic.' }, snapshot)
    expect(head).toEqual({ label: 'Tunnel', blurb: 'A tunnel carries your traffic.', count: 2, glyph })
  })

  it('has no count for a type whose line carries none, and no glyph for a type the index has no line for', () => {
    expect(typeHeadOf(ITEMS, { type: 'library', label: 'Libraries', blurb: 'Copies.' }, snapshot).count).toBeNull()
    expect(typeHeadOf(ITEMS, { type: 'search', label: 'Search', blurb: 'Engines.' }, snapshot)).toMatchObject({ count: null, glyph: null })
  })
})

describe('the frame over a type\'s list', () => {
  const head = (extra: Partial<TypeHead> = {}): TypeHead => ({ label: 'Tunnel', blurb: 'A tunnel carries your traffic.', count: 2, glyph, ...extra })
  const make = (): { add: FakeNode, frame: ReturnType<typeof typeFrame> } => {
    const add = new FakeNode('div')
    return { add, frame: typeFrame(add as unknown as HTMLElement) }
  }
  const el = (frame: ReturnType<typeof typeFrame>): FakeNode => frame.element as unknown as FakeNode

  it('is hidden and empty until a type\'s page shows it, so no title stands over the other places', () => {
    const { frame } = make()
    expect(el(frame).hidden).toBe(true)
    expect(el(frame).querySelectorAll('.type-title')).toHaveLength(0)
  })

  it('draws the title, the count, the glyph, the line and the section\'s Add from a site', () => {
    const { add, frame } = make()
    frame.show(head())
    expect(el(frame).hidden).toBe(false)
    expect(el(frame).querySelector('.type-title')?.textContent).toBe('Tunnel')
    expect(el(frame).querySelector('.type-count')?.textContent).toBe('2')
    expect(el(frame).querySelectorAll('.type-glyph')).toHaveLength(1)
    expect(el(frame).querySelector('.type-glyph')?.kids).toHaveLength(1)
    expect(el(frame).querySelector('.type-blurb')?.textContent).toBe('A tunnel carries your traffic.')
    expect(add.parent?.classes.has('type-head-row')).toBe(true)
  })

  it('leaves the same elements in place when it draws again, Add from a site among them, so the keyboard in it is not cut', () => {
    const { add, frame } = make()
    frame.show(head())
    const title = el(frame).querySelector('.type-title')
    const inserted = add.insertions
    frame.show(head({ count: 3 }))
    expect(el(frame).querySelector('.type-title')).toBe(title)
    expect(add.insertions).toBe(inserted)
    expect(el(frame).querySelector('.type-count')?.textContent).toBe('3')
  })

  it('shows another type\'s words in the same elements, and hides the count and glyph the type has none of', () => {
    const { frame } = make()
    frame.show(head())
    frame.show(head({ label: 'Libraries', blurb: 'Copies.', count: null, glyph: null }))
    expect(el(frame).querySelector('.type-title')?.textContent).toBe('Libraries')
    expect(el(frame).querySelector('.type-count')?.hidden).toBe(true)
    expect(el(frame).querySelector('.type-glyph')?.hidden).toBe(true)
  })

  it('lets go of the title and of Add from a site for a place that is not a type\'s, and takes them back for the next type', () => {
    const { add, frame } = make()
    frame.show(head())
    frame.show(null)
    expect(el(frame).hidden).toBe(true)
    expect(el(frame).querySelectorAll('.type-title')).toHaveLength(0)
    // The section moved Add from a site to its own heading meanwhile.
    const heading = new FakeNode('div')
    heading.append(add)
    frame.show(head())
    expect(add.parent?.classes.has('type-head-row')).toBe(true)
    expect(el(frame).querySelector('.type-title')?.textContent).toBe('Tunnel')
  })
})
