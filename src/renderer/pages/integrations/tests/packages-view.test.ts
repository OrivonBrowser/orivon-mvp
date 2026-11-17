import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PackagesFeed } from '../packages-feed.js'
import { PAGE_VIEWS } from '../registry.js'
import type { IntegrationRow, PackageCard, PageContext, Snapshot } from '../types.js'
import { installDocument, Node } from './fake-dom.js'

beforeEach(installDocument)
afterEach(() => { PAGE_VIEWS.packages.leave?.(); vi.unstubAllGlobals() })

const member = (type: PackageCard['members'][number]['type'], name: string, entry?: string): PackageCard['members'][number] => ({ type, name, ...(entry === undefined ? {} : { entry }) })
const card = (name: string, title: string, members: PackageCard['members'], over: Partial<PackageCard> = {}): PackageCard => ({ name, title, builtIn: name.startsWith('orivon.'), verified: false, members, hasGui: false, ...over })
const CARDS: readonly PackageCard[] = [
  card('com.example.prices', 'Prices', [member('network-node', 'Price feed', 'p')], { origin: 'https://prices.example', site: 'prices.example' }),
  card('orivon.ipfs', 'IPFS', [member('network-node', 'IPFS node', 'a'), member('protocol', 'ipfs://')], { hasGui: true }),
  card('orivon.ens', 'ENS', [member('name-resolution', 'ENS', 'e')])
]
const SNAPSHOT: Snapshot = { rows: [] as readonly IntegrationRow[], groups: [], gaps: [] } as Snapshot

async function feedOf (cards: readonly PackageCard[] = CARDS): Promise<PackagesFeed> {
  const feed = new PackagesFeed(async () => ({ ok: true, packages: cards }))
  await feed.refresh()
  return feed
}

function draw (packages: PackagesFeed, root = new Node('div')): { root: Node, navigate: ReturnType<typeof vi.fn>, repaint: ReturnType<typeof vi.fn>, again: () => void } {
  const navigate = vi.fn()
  const repaint = vi.fn()
  const ctx = { snapshot: SNAPSHOT, navigate, repaint, packages } as unknown as PageContext
  const render = (): void => { PAGE_VIEWS.packages.render(root as unknown as HTMLElement, { view: 'packages' }, ctx) }
  render()
  return { root, navigate, repaint, again: render }
}

const names = (root: Node): string[] => root.all('pwo-cap').map((each) => each.dataset['package'] ?? '')
const chips = (root: Node): Node[] => root.all('pwo-chip')
const chipText = (chip: Node): string => chip.text()

describe('the list of every package', () => {
  it('is headed All packages, counts the packages and draws a card for each, the browser\'s own first', async () => {
    const { root } = draw(await feedOf())
    expect(root.all('pwo-title')[0]?.textContent).toBe('All packages')
    expect(root.all('pwo-count')[0]?.textContent).toBe('3 packages')
    expect(names(root)).toEqual(['orivon.ipfs', 'orivon.ens', 'com.example.prices'])
  })

  it('draws the cards the shelf draws: the same parts and the same links', async () => {
    const { root } = draw(await feedOf())
    const ipfs = root.all('pwo-cap').find((each) => each.dataset['package'] === 'orivon.ipfs') as Node
    expect(ipfs.all('pwo-cname')[0]?.textContent).toBe('IPFS')
    expect(ipfs.all('pwo-play')[0]?.href).toBe('orivon://integrations/GUI/orivon.ipfs')
    expect(ipfs.all('pwo-info')[0]?.href).toBe('/integrations/package/orivon.ipfs')
    expect(ipfs.all('pwo-info')[0]?.dataset['focus']).toBe('grid:orivon.ipfs:info')
    expect(ipfs.all('pwo-orig')[0]?.text()).toBe('Built in')
  })

  it('opens a package\'s Info from its card without leaving the page', async () => {
    const { root, navigate } = draw(await feedOf())
    const info = root.all('pwo-info').find((each) => each.href === '/integrations/package/orivon.ens') as Node
    expect(info.click().prevented).toBe(true)
    expect(navigate).toHaveBeenCalledWith('/integrations/package/orivon.ens')
  })

  it('has the chip All pressed first, then a chip for each type some package holds with how many it keeps', async () => {
    const { root } = draw(await feedOf())
    expect(chips(root).map(chipText)).toEqual(['All 3', 'Network nodes 2', 'Name resolution 1', 'Protocols 1'])
    expect(chips(root).map((chip) => chip.attrs['aria-pressed'])).toEqual(['true', 'false', 'false', 'false'])
    expect(root.all('pwo-chips')[0]?.attrs['aria-label']).toBe('Filter by type')
  })

  it('keeps the packages of the chip pressed, says how many, and gives the keyboard back to the chip', async () => {
    const { root, repaint, again } = draw(await feedOf())
    const nodes = chips(root).find((chip) => chipText(chip).startsWith('Network nodes')) as Node
    expect(nodes.dataset['focus']).toBe('grid:chip:network-node')
    nodes.click()
    expect(repaint).toHaveBeenCalledTimes(1)
    again()
    expect(names(root)).toEqual(['orivon.ipfs', 'com.example.prices'])
    expect(root.all('pwo-count')[0]?.textContent).toBe('2 packages')
    expect(chips(root).map((chip) => chip.attrs['aria-pressed'])).toEqual(['false', 'true', 'false', 'false'])
  })

  it('keeps the chip while the page redraws and forgets it when the page is left', async () => {
    const feed = await feedOf()
    const { root, again } = draw(feed)
    ;(chips(root)[3] as Node).click()
    again()
    again()
    expect(names(root)).toEqual(['orivon.ipfs'])
    PAGE_VIEWS.packages.leave?.()
    again()
    expect(names(root)).toHaveLength(3)
  })

  it('falls back to every package when the chip pressed no longer has a package to keep', async () => {
    const live = [...CARDS]
    const feed = new PackagesFeed(async () => ({ ok: true, packages: live }))
    await feed.refresh()
    const { root, again } = draw(feed)
    ;(chips(root)[3] as Node).click()
    live.splice(1, 1)
    feed.invalidate()
    await feed.refresh()
    again()
    expect(names(root)).toEqual(['orivon.ens', 'com.example.prices'])
    expect(chips(root)[0]?.attrs['aria-pressed']).toBe('true')
  })

  it('says packages are not available when main cannot list them, with no chips and no cards', () => {
    const { root } = draw(new PackagesFeed(async () => ({ ok: false, reason: 'unavailable' })))
    expect(root.text()).toContain('Packages are not available here.')
    expect(chips(root)).toHaveLength(0)
    expect(names(root)).toHaveLength(0)
  })

  it('asks main for the cards again while it is on show, and draws once more when they changed', async () => {
    const feed = new PackagesFeed(async () => ({ ok: true, packages: CARDS }))
    const { repaint } = draw(feed)
    await vi.waitFor(() => { expect(repaint).toHaveBeenCalledTimes(1) })
  })
})
