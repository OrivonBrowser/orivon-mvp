import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PackagesFeed } from '../packages-feed.js'
import { INDEX, PAGE_VIEWS } from '../registry.js'
import type { IntegrationRow, PackageCard, PageContext, Snapshot } from '../types.js'

// There is no DOM under vitest: a document that builds elements and keeps what was set on them is enough to read the index back.
class Node {
  readonly children: Array<Node | string> = []
  readonly attrs: Record<string, string> = {}
  readonly dataset: Record<string, string> = {}
  readonly classes = new Set<string>()
  readonly classList = { add: (name: string): void => { this.classes.add(name) } }
  readonly style = { setProperty: (_name: string, _value: string): void => {}, width: '', left: '' }
  className = ''
  href = ''
  target = ''
  rel = ''
  title = ''
  textContent = ''
  hidden = false
  tabIndex = 0
  scrollLeft = 0
  onclick: ((event: unknown) => void) | undefined
  readonly listeners: Record<string, Array<(event: unknown) => void>> = {}
  constructor (readonly tag: string) {}
  append (...nodes: Array<Node | string>): void { this.children.push(...nodes) }
  replaceChildren (...nodes: Array<Node | string>): void { this.children.length = 0; this.children.push(...nodes) }
  setAttribute (name: string, value: string): void { this.attrs[name] = value }
  addEventListener (type: string, listener: (event: unknown) => void): void { (this.listeners[type] ??= []).push(listener) }
  querySelector (): null { return null }
  nodes (): Node[] { return this.children.flatMap((child) => child instanceof Node ? [child, ...child.nodes()] : []) }
  all (className: string): Node[] { return this.nodes().filter((node) => node.className === className || node.className.split(' ').includes(className)) }
  text (): string { return this.children.map((child) => child instanceof Node ? child.text() : child).join('') + this.textContent }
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

const member = (type: PackageCard['members'][number]['type'], name: string, entry?: string): PackageCard['members'][number] => ({ type, name, ...(entry === undefined ? {} : { entry }) })
const card = (name: string, title: string, members: PackageCard['members'], over: Partial<PackageCard> = {}): PackageCard => ({ name, title, builtIn: true, verified: false, members, hasGui: false, ...over })
const CARDS: readonly PackageCard[] = [
  card('orivon.ipfs', 'IPFS', [member('network-node', 'IPFS node', 'a'), member('data-gathering', 'IPFS load'), member('protocol', 'ipfs://')], { hasGui: true }),
  card('com.example.prices', 'Prices', [member('network-node', 'Price feed', 'b')], { builtIn: false, origin: 'https://prices.example', site: 'prices.example', verified: true })
]

/** A feed that has read `cards`, as the page's own would have by the time the index is first drawn. */
async function feedOf (cards: readonly PackageCard[] = CARDS): Promise<PackagesFeed> {
  const feed = new PackagesFeed(async () => ({ ok: true, packages: cards }))
  await feed.refresh()
  return feed
}

function draw (snapshot: Snapshot, packages = new PackagesFeed(async () => ({ ok: false, reason: 'unavailable' }))): { root: Node, navigate: ReturnType<typeof vi.fn>, repaint: ReturnType<typeof vi.fn> } {
  const root = new Node('div')
  const navigate = vi.fn()
  const repaint = vi.fn()
  PAGE_VIEWS.index.render(root as unknown as HTMLElement, { view: 'index' }, { snapshot, navigate, repaint, packages } as unknown as PageContext)
  return { root, navigate, repaint }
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
    expect(links.find((link) => labelOf(link) === 'Nodes')?.href).toBe('/integrations/type/network-node')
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
    expect(countOf('Nodes')).toBe('2')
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
    PAGE_VIEWS.index.render(first.root as unknown as HTMLElement, { view: 'index' }, { snapshot, navigate: first.navigate, repaint: first.repaint, packages: new PackagesFeed(async () => ({ ok: false, reason: 'unavailable' })) } as unknown as PageContext)
    expect(first.root.all('index-list')).toHaveLength(2)
  })

  it('keeps the grid of the types and Health in the same list classes the section was found by, Health in the wide one', () => {
    const { root } = draw(snapshot)
    expect(root.all('index-list').map((list) => list.className)).toEqual(['index-list', 'index-list pwo-wide'])
    expect(root.all('index-row').at(-1)?.className).toBe('index-row pwo-tl hlt')
  })

  it('heads the grid with how many types it holds, Health and Unpacked not counted', () => {
    const { root } = draw(snapshot)
    const types = root.all('pwo-types')[0]
    expect(types?.text()).toContain(`${String(INDEX.filter((item) => item !== 'separator' && item.id !== 'health' && item.id !== 'unpacked').length)} types`)
  })
})

describe('the shelf of the index', () => {
  const snapshot: Snapshot = { rows: [row('a', 'network-node'), row('b', 'network-node')], groups: [], gaps: [] }

  it('draws a card for each package, with Open GUI only for a package that has a page, and the origin it came from', async () => {
    const { root } = draw(snapshot, await feedOf())
    const cards = root.all('pwo-cap')
    expect(cards.map((each) => each.all('pwo-cname')[0]?.textContent)).toEqual(['IPFS', 'Prices'])
    expect(cards[0]?.all('pwo-play').map((link) => link.href)).toEqual(['orivon://integrations/GUI/orivon.ipfs'])
    expect(cards[1]?.all('pwo-play')).toHaveLength(0)
    expect(cards.map((each) => each.all('pwo-info')[0]?.href)).toEqual(['/integrations/package/orivon.ipfs', '/integrations/package/com.example.prices'])
    expect(cards.map((each) => each.all('pwo-orig')[0]?.children[0])).toEqual(['Built in', 'From prices.example'])
  })

  it('marks a package whose name is its site\'s own, and no other', async () => {
    const { root } = draw(snapshot, await feedOf())
    expect(root.all('pwo-cap').map((each) => each.all('pwo-verified').length)).toEqual([0, 1])
  })

  it('opens Info and See all in the section without loading the page again', async () => {
    const { root, navigate } = draw(snapshot, await feedOf())
    const event = { preventDefault: vi.fn() }
    root.all('pwo-info')[0]?.listeners['click']?.[0]?.(event)
    expect(navigate).toHaveBeenLastCalledWith('/integrations/package/orivon.ipfs')
    root.all('pwo-seeall')[0]?.nodes().find((node) => node.tag === 'a')?.listeners['click']?.[0]?.(event)
    expect(navigate).toHaveBeenLastCalledWith('/integrations/packages')
    expect(event.preventDefault).toHaveBeenCalledTimes(2)
  })

  it('ends the shelf with a link to the Orivon Store that opens in a tab of its own, after See all packages', async () => {
    const { root, navigate } = draw(snapshot, await feedOf())
    const links = root.all('pwo-seeall')[0]?.nodes().filter((node) => node.tag === 'a') ?? []
    expect(links.map((link) => link.text())).toEqual(['See all packages', 'Find more in Orivon Store'])
    const store = links[1]
    expect([store?.href, store?.target, store?.rel]).toEqual(['ipfs://store.orivon.eth', '_blank', 'noopener noreferrer'])
    expect(store?.dataset['focus']).toBe('shelf:store')
    expect(store?.listeners['click']).toBeUndefined()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('says the packages are not available when main cannot say, and draws no shelf', () => {
    const { root } = draw(snapshot)
    expect(root.all('pwo-cap')).toHaveLength(0)
    expect(root.all('pwo-packages')[0]?.text()).toContain('Packages are not available here.')
    expect(root.all('pwo-store')).toHaveLength(0)
  })

  it('previews the providers of a type on its tile, and none on Health', async () => {
    const { root } = draw(snapshot, await feedOf())
    const tile = (label: string): Node | undefined => root.all('index-row').find((link) => labelOf(link) === label)
    expect(tile('Nodes')?.all('pwo-cn').map((each) => each.textContent)).toEqual(['IPFS', 'Prices'])
    expect(tile('Protocols')?.all('pwo-cn').map((each) => each.textContent)).toEqual(['IPFS'])
    expect(tile('Loading')?.all('pwo-cn').map((each) => each.textContent)).toEqual(['IPFS'])
    expect(tile('Health')?.all('pwo-chps')).toHaveLength(0)
    expect(tile('Tunnel')?.all('pwo-chps')).toHaveLength(0)
  })

  it('draws once more when the cards were read after the index was drawn, and only then', async () => {
    const feed = new PackagesFeed(async () => ({ ok: true, packages: CARDS }))
    const first = draw(snapshot, feed)
    await vi.waitFor(() => { expect(first.repaint).toHaveBeenCalledTimes(1) })
    const second = draw(snapshot, feed)
    await Promise.resolve()
    expect(second.repaint).not.toHaveBeenCalled()
  })

  it('keeps the shelf for a change main announced that no card shows, draws the tiles again, and draws the shelf again once a card changed', async () => {
    let cards = CARDS
    const feed = new PackagesFeed(async () => ({ ok: true, packages: cards }))
    await feed.refresh()
    const { root } = draw(snapshot, feed)
    const announced = (shown: Snapshot): void => {
      PAGE_VIEWS.index.render(root as unknown as HTMLElement, { view: 'index' }, { snapshot: shown, navigate: vi.fn(), repaint: vi.fn(), packages: feed, keepRows: true } as unknown as PageContext)
    }
    const nodes = (): string | undefined => root.all('index-row').find((link) => labelOf(link) === 'Nodes')?.all('index-count')[0]?.textContent
    const [shelf] = root.all('pwo-shelf')
    expect(nodes()).toBe('2')
    announced({ ...snapshot, rows: snapshot.rows.slice(1) })
    expect(root.all('pwo-shelf')).toEqual([shelf])
    expect(root.all('pwo-shelf')[0]).toBe(shelf)
    expect(nodes()).toBe('1')
    cards = CARDS.slice(1)
    feed.invalidate()
    await feed.refresh()
    announced(snapshot)
    expect(root.all('pwo-shelf')[0]).not.toBe(shelf)
    expect(root.all('pwo-cap')).toHaveLength(1)
  })
})
