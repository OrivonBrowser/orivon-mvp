import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INDEX, PAGE_VIEWS } from '../registry.js'
import type { IntegrationRow, PageContext, Snapshot } from '../types.js'

// There is no DOM under vitest: a document that builds elements and keeps what was set on them is enough to read the index back.
class Node {
  readonly children: Array<Node | string> = []
  readonly attrs: Record<string, string> = {}
  readonly dataset: Record<string, string> = {}
  readonly classes = new Set<string>()
  readonly classList = { add: (name: string): void => { this.classes.add(name) } }
  className = ''
  href = ''
  title = ''
  textContent = ''
  onclick: ((event: unknown) => void) | undefined
  constructor (readonly tag: string) {}
  append (...nodes: Array<Node | string>): void { this.children.push(...nodes) }
  replaceChildren (...nodes: Array<Node | string>): void { this.children.length = 0; this.children.push(...nodes) }
  setAttribute (name: string, value: string): void { this.attrs[name] = value }
  nodes (): Node[] { return this.children.flatMap((child) => child instanceof Node ? [child, ...child.nodes()] : []) }
  all (className: string): Node[] { return this.nodes().filter((node) => node.className === className) }
}

beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new Node(tag),
    createElementNS: (_ns: string, tag: string) => new Node(tag),
    createTextNode: (text: string) => text
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const row = (id: string, type: IntegrationRow['type'], status: IntegrationRow['health']['status'] = 'working'): IntegrationRow => ({
  id, key: 'k', type, name: id, builtIn: true, state: 'on', order: 1, isDefault: false, health: { status }, privateWindows: false
})

function draw (snapshot: Snapshot): { root: Node, navigate: ReturnType<typeof vi.fn> } {
  const root = new Node('div')
  const navigate = vi.fn()
  PAGE_VIEWS.index.render(root as unknown as HTMLElement, { view: 'index' }, { snapshot, navigate } as unknown as PageContext)
  return { root, navigate }
}

const labelOf = (link: Node): string => link.all('index-label')[0]?.textContent ?? ''

describe('the index view', () => {
  const snapshot: Snapshot = { rows: [row('a', 'network-node'), row('b', 'network-node'), row('c', 'search', 'failing')], groups: [], gaps: [] }

  it('draws one list of links for the places and one for Health, in the registry\'s order', () => {
    const { root } = draw(snapshot)
    const lists = root.all('index-list')
    expect(lists).toHaveLength(2)
    const labels = lists.map((list) => list.all('index-row').map(labelOf))
    expect(labels.flat()).toEqual(INDEX.flatMap((item) => item === 'separator' ? [] : [item.label]))
    expect(labels[1]).toEqual(['Health'])
  })

  it('makes each row a link to its place, that goes there without loading the page again', () => {
    const { root, navigate } = draw(snapshot)
    const links = root.all('index-row')
    expect(links.find((link) => labelOf(link) === 'Network nodes')?.href).toBe('/integrations/type/network-node')
    expect(links.find((link) => labelOf(link) === 'Loading')?.href).toBe('/integrations/loading')
    expect(links.find((link) => labelOf(link) === 'Health')?.href).toBe('/integrations/health')
    const event = { preventDefault: vi.fn() }
    links.find((link) => labelOf(link) === 'Extensions')?.onclick?.(event)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/integrations/type/extension')
  })

  it('gives each row the key a redraw finds it by, so the keyboard stays on it', () => {
    const { root } = draw(snapshot)
    expect(root.all('index-row').map((link) => link.dataset['focus'])).toEqual(INDEX.flatMap((item) => item === 'separator' ? [] : [`index:${item.id}`]))
  })

  it('shows the count of a type that has one and none for a row that has none', () => {
    const { root } = draw(snapshot)
    const countOf = (label: string): string | undefined => root.all('index-row').find((link) => labelOf(link) === label)?.all('index-count')[0]?.textContent
    expect(countOf('Network nodes')).toBe('2')
    expect(countOf('Search')).toBe('1')
    expect(countOf('Loading')).toBeUndefined()
    expect(countOf('Libraries')).toBeUndefined()
    expect(countOf('Health')).toBeUndefined()
  })

  it('puts the amber dot on Health alone, and says in its name that something needs the person', () => {
    const { root } = draw(snapshot)
    const withDot = root.all('index-row').filter((link) => link.all('dot warn').length > 0)
    expect(withDot.map(labelOf)).toEqual(['Health'])
    expect(withDot[0]?.attrs['aria-label']).toBe('Health, something needs your attention')
    const quiet = draw({ rows: [], groups: [], gaps: [] }).root
    expect(quiet.all('index-row').some((link) => link.all('dot warn').length > 0)).toBe(false)
    expect(quiet.all('index-row').some((link) => link.attrs['aria-label'] !== undefined)).toBe(false)
  })

  it('draws again from the same root without keeping the rows of the last draw', () => {
    const first = draw(snapshot)
    PAGE_VIEWS.index.render(first.root as unknown as HTMLElement, { view: 'index' }, { snapshot, navigate: first.navigate } as unknown as PageContext)
    expect(first.root.all('index-list')).toHaveLength(2)
  })
})
