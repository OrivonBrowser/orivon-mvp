import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TabState } from '../../main/shell/tabs.js'
import { PENDING_NOTE, createAddressDisplay } from '../chrome/address-display.js'
import type { ChromeContext } from '../chrome/context.js'
import { FakeNode } from './fake-dom.js'

afterEach(() => { vi.unstubAllGlobals() })

const tab = (extra: Partial<TabState> = {}): TabState => ({ id: 'a', url: 'https://held.example/', displayUrl: 'https://engine.example.eth/#/search?q=cats', isNewTab: false, isInternal: false, connection: 'none', ...extra }) as TabState

/** The module mounted on a fake document, drawing for `active`. */
function mount (active: TabState | undefined): { display: FakeNode, field: FakeNode, draw: () => void } {
  const input = new FakeNode('input')
  const parent = new FakeNode('div')
  parent.append(input)
  const nodes: FakeNode[] = []
  vi.stubGlobal('document', {
    querySelector: (selector: string) => selector === '#address' ? input : null,
    createElement: (tag: string) => { const node = new FakeNode(tag); nodes.push(node); return node },
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node },
    activeElement: null,
    documentElement: { dataset: {} }
  })
  const module = createAddressDisplay()
  const ctx = { activeTab: () => active, shell: { act: vi.fn() } } as unknown as ChromeContext
  module.init(ctx)
  const field = nodes.find((node) => node.classes.has('address-field')) as FakeNode
  const display = nodes.find((node) => node.classes.has('address-display')) as FakeNode
  return { display, field, draw: () => { module.render?.({ showFullUrl: false } as never, ctx) } }
}

describe('the address bar while it names the address a typed search is loading', () => {
  it('draws the address as pending, with a note after it that says it is loading', () => {
    const { display, draw } = mount(tab({ addressPending: true }))
    draw()
    expect(display.dataset['pending']).toBe('true')
    const note = display.querySelector('.address-note')
    expect(note?.textContent).toBe(PENDING_NOTE)
    expect(display.textContent).toContain('engine.example.eth')
  })

  it('draws a committed address plain, with no note and no pending mark', () => {
    const { display, draw } = mount(tab())
    draw()
    expect(display.dataset['pending']).toBe('false')
    expect(display.querySelector('.address-note')).toBeNull()
  })

  it('draws no mark of a connection for it: none is claimed before the page commits', () => {
    const { display, draw } = mount(tab({ addressPending: true }))
    draw()
    expect(display.querySelector('.address-mark')).toBeNull()
  })
})
