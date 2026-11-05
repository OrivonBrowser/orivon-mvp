import { describe, expect, it, vi } from 'vitest'
import type { Row } from '../settings/model.js'
import type { SectionPlace } from '../settings/model.js'
import { placeLink } from '../settings/nav.js'
import { searchRows } from '../settings/search.js'
import { integrations } from '../settings/sections/integrations.js'
import { listedSections } from '../settings/sections/index.js'
import { SIDEBAR } from '../integrations/registry.js'
import { pathFor as integrationsPathFor, restFor } from '../integrations/router.js'

const shown = (): boolean => true

describe('the Integrations section', () => {
  it('draws a body, listed with no rows of its own on the page', () => {
    expect(integrations.body).toBeTypeOf('function')
    expect(listedSections([integrations])).toEqual([integrations])
  })

  it('has one searchable row for the section and one for each place the sidebar lists', () => {
    const places = SIDEBAR.filter((item) => item !== 'separator')
    expect(integrations.rows.map((row) => row.id)).toEqual(['integrations-add', ...places.map((item) => `integrations-${item.id}`)])
    for (const [index, item] of places.entries()) {
      const row = integrations.rows[index + 1] as Row
      expect(row.label).toBe(item.label)
      expect(row.rest, row.id).toBe(restFor(item.place))
      expect(row.help, row.id).not.toBe('')
    }
  })

  it.each([
    ['nodes', 'integrations-network-node'],
    ['scores', 'integrations-web3-score'],
    ['loading', 'integrations-loading'],
    ['extensions', 'integrations-extension'],
    ['link handlers', 'integrations-link-scheme'],
    ['health', 'integrations-health'],
    ['add from a site', 'integrations-add']
  ])('is found by a search for %s, and the hit names the place it opens', (query, id) => {
    const hits = searchRows([integrations], query, shown)
    const hit = hits.find((each) => each.row.id === id)
    expect(hit, query).toBeDefined()
    expect(hit?.row.rest).toBe(id === 'integrations-add' ? '' : restFor(SIDEBAR.filter((item) => item !== 'separator').find((item) => `integrations-${item.id}` === id)?.place ?? { view: 'health' }))
  })

  it('finds the places by the section\'s own name too', () => {
    expect(searchRows([integrations], 'integrations', shown)).toHaveLength(integrations.rows.length)
  })

  it('opens the first type for the row of the section itself, and addresses that start with the section', () => {
    expect(integrations.rows[0]?.rest).toBe('')
    expect(integrationsPathFor({ view: 'type', type: 'network-node' }).startsWith('/integrations')).toBe(true)
  })
})

interface FakeNode { tag: string, attrs: Record<string, string>, children: unknown[], dataset: Record<string, string>, className: string, textContent: string, href: string, onclick?: (event: unknown) => void }

function fakeDocument (): void {
  vi.stubGlobal('document', {
    createElement: (tag: string): FakeNode & { append: (...nodes: unknown[]) => void, setAttribute: (name: string, value: string) => void, removeAttribute: (name: string) => void } => {
      const node = {
        tag, attrs: {} as Record<string, string>, children: [] as unknown[], dataset: {} as Record<string, string>, className: '', textContent: '', href: '',
        append: (...nodes: unknown[]) => { node.children.push(...nodes) },
        setAttribute: (name: string, value: string) => { node.attrs[name] = value },
        removeAttribute: (name: string) => { delete node.attrs[name] }
      }
      return node
    },
    createTextNode: (text: string) => ({ text })
  })
}

describe('placeLink', () => {
  const place = (extra: Partial<SectionPlace> = {}): SectionPlace => ({ id: 'network-node', label: 'Network nodes', rest: '/type/network-node', current: false, ...extra })
  const section = integrations

  it('is a link to the place, under the section, that goes to it without loading the page again', () => {
    fakeDocument()
    const go = vi.fn()
    const link = placeLink(section, place(), false, go) as unknown as FakeNode
    expect(link.href).toBe('/integrations/type/network-node')
    expect(link.className).toBe('nav-item nav-sub')
    const event = { preventDefault: vi.fn() }
    link.onclick?.(event)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(go).toHaveBeenCalledExactlyOnceWith('/type/network-node')
    vi.unstubAllGlobals()
  })

  it('is marked as the current page only for the current place, and not while a search shows', () => {
    fakeDocument()
    expect((placeLink(section, place({ current: true }), false, vi.fn()) as unknown as FakeNode).attrs['aria-current']).toBe('page')
    expect((placeLink(section, place({ current: true }), true, vi.fn()) as unknown as FakeNode).attrs['aria-current']).toBeUndefined()
    expect((placeLink(section, place(), false, vi.fn()) as unknown as FakeNode).attrs['aria-current']).toBeUndefined()
    vi.unstubAllGlobals()
  })

  it('says in its name that something needs the person, beside the dot', () => {
    fakeDocument()
    const link = placeLink(section, place({ attention: true, count: 3 }), false, vi.fn()) as unknown as FakeNode
    expect(link.attrs['aria-label']).toBe('Network nodes, something needs your attention')
    const dots = link.children.filter((child) => (child as FakeNode).className === 'dot warn')
    const counts = link.children.filter((child) => (child as FakeNode).className === 'nav-count')
    expect(dots).toHaveLength(1)
    expect(counts.map((count) => (count as FakeNode).textContent)).toEqual(['3'])
    vi.unstubAllGlobals()
  })

  it('draws no count for a place without one, and its icon before the label', () => {
    fakeDocument()
    const icon = { icon: true }
    const link = placeLink(section, place({ count: null, icon: () => icon as unknown as SVGSVGElement }), false, vi.fn()) as unknown as FakeNode
    expect(link.children[0]).toBe(icon)
    expect(link.children.some((child) => (child as FakeNode).className === 'nav-count')).toBe(false)
    vi.unstubAllGlobals()
  })
})
