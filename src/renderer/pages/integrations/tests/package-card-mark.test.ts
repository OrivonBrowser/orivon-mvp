import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationMark } from '../../../../trust/integration-mark.js'
import { PackagesFeed } from '../packages-feed.js'
import { shelfCardOf } from '../package-model.js'
import { PAGE_VIEWS } from '../registry.js'
import type { PackageCard, PageContext, Snapshot } from '../types.js'
import { installDocument, Node } from './fake-dom.js'

beforeEach(installDocument)
afterEach(() => { PAGE_VIEWS.index.leave?.(); PAGE_VIEWS.packages.leave?.(); vi.unstubAllGlobals() })

const SNAPSHOT: Snapshot = { rows: [], groups: [], gaps: [] }
const card = (name: string, title: string, over: Partial<PackageCard> = {}): PackageCard => ({ name, title, builtIn: true, verified: false, members: [{ type: 'network-node', name: `${title} node`, entry: `${name}:node` }], hasGui: false, ...over })

const IPFS = card('orivon.ipfs', 'IPFS', { levelMark: { level: 3, by: 'Attila' } })
const SWARM = card('orivon.swarm', 'Swarm', { levelMark: { level: null, why: 'no-score' } })
const ENS = card('orivon.ens', 'ENS')

async function feedOf (cards: readonly PackageCard[]): Promise<PackagesFeed> {
  const feed = new PackagesFeed(async () => ({ ok: true, packages: cards }))
  await feed.refresh()
  return feed
}

function drawIndex (feed: PackagesFeed): { root: Node, repaint: ReturnType<typeof vi.fn> } {
  const root = new Node('div')
  const repaint = vi.fn()
  PAGE_VIEWS.index.render(root as unknown as HTMLElement, { view: 'index' }, { snapshot: SNAPSHOT, navigate: vi.fn(), repaint, packages: feed } as unknown as PageContext)
  return { root, repaint }
}

function drawList (feed: PackagesFeed): Node {
  const root = new Node('div')
  PAGE_VIEWS.packages.render(root as unknown as HTMLElement, { view: 'packages' }, { snapshot: SNAPSHOT, navigate: vi.fn(), repaint: vi.fn(), packages: feed } as unknown as PageContext)
  return root
}

const cardOf = (root: Node, name: string): Node => root.all('pwo-cap').find((each) => each.dataset['package'] === name) as Node
const marksOf = (element: Node): Node[] => element.all('web3-mark')

describe('the Web3 mark of a card', () => {
  it('is drawn beside the name, as the mark every row of the section wears, with the words that say who judged it', async () => {
    const { root } = drawIndex(await feedOf([IPFS, SWARM, ENS]))
    const ipfs = cardOf(root, 'orivon.ipfs')
    const [name, plate] = ipfs.all('pwo-cn1')[0]?.children ?? []
    expect((name as Node).className).toBe('pwo-cname')
    expect((name as Node).textContent).toBe('IPFS')
    expect((plate as Node).className).toBe('pwo-wm')
    const [mark] = marksOf(ipfs)
    expect(mark?.textContent).toBe('Web2.5')
    expect(mark?.dataset['mark']).toBe('Web2.5')
    expect(mark?.attrs['aria-label']).toBe('Integration level 3 (Web2.5), judged by Attila')
    expect(mark?.attrs['role']).toBe('img')
  })

  it('is Web? with the sentence that no provider has judged it, for a package none judged', async () => {
    const { root } = drawIndex(await feedOf([IPFS, SWARM, ENS]))
    const [mark] = marksOf(cardOf(root, 'orivon.swarm'))
    expect(mark?.textContent).toBe('Web?')
    expect(mark?.attrs['aria-label']).toBe('No Web3 Score provider has judged this integration')
  })

  it('is left out of a card main sent none for, and out of one whose mark is not a mark: the slot stays, hidden and empty', async () => {
    const broken = card('com.example.odd', 'Odd', { builtIn: false, levelMark: { level: 9 } as unknown as IntegrationMark })
    const { root } = drawIndex(await feedOf([ENS, broken]))
    for (const name of ['orivon.ens', 'com.example.odd']) {
      expect(marksOf(cardOf(root, name))).toHaveLength(0)
      expect(cardOf(root, name).all('pwo-wm').map((slot) => slot.hidden)).toEqual([true])
    }
  })

  it('is on the cards of the list of every package as it is on the shelf', async () => {
    const feed = await feedOf([IPFS, SWARM, ENS])
    const shelf = drawIndex(feed).root
    const list = drawList(feed)
    for (const each of [IPFS, SWARM, ENS]) {
      expect(marksOf(cardOf(list, each.name)).map((mark) => mark.attrs['aria-label'])).toEqual(marksOf(cardOf(shelf, each.name)).map((mark) => mark.attrs['aria-label']))
    }
    expect(marksOf(cardOf(list, 'orivon.ipfs'))).toHaveLength(1)
  })

  it('is what the card model carries from the package, and none when the package has none', () => {
    expect(shelfCardOf(IPFS, {}).levelMark).toEqual({ level: 3, by: 'Attila' })
    expect(shelfCardOf(ENS, {})).not.toHaveProperty('levelMark')
  })
})

describe('the index when a verdict lands', () => {
  const snapshot: Snapshot = { rows: [], groups: [], gaps: [] }
  const labelOf = (root: Node, name: string): string | undefined => marksOf(cardOf(root, name))[0]?.attrs['aria-label']

  it('shows a new mark on the card that stands, and draws nothing again', async () => {
    let cards: readonly PackageCard[] = [IPFS, ENS]
    const feed = new PackagesFeed(async () => ({ ok: true, packages: cards }))
    await feed.refresh()
    const { root, repaint } = drawIndex(feed)
    await Promise.resolve()
    expect(repaint).not.toHaveBeenCalled()
    const element = cardOf(root, 'orivon.ipfs')
    expect(labelOf(root, 'orivon.ipfs')).toBe('Integration level 3 (Web2.5), judged by Attila')
    expect(cardOf(root, 'orivon.ens').all('pwo-wm')[0]?.hidden).toBe(true)

    // A verdict landed for a member of IPFS and for one of ENS: main announced it, the page read the registry again and invalidated the cards.
    feed.invalidate()
    cards = [{ ...IPFS, levelMark: { level: 1, by: 'Attila' } }, { ...ENS, levelMark: { level: 4, by: 'Attila' } }]
    expect(PAGE_VIEWS.index.remark?.(snapshot)).toBe(true)
    await vi.waitFor(() => { expect(labelOf(root, 'orivon.ens')).toBe('Integration level 4 (Web3), judged by Attila') })
    expect(labelOf(root, 'orivon.ipfs')).toBe('Integration level 1 (Web2), judged by Attila')
    expect(cardOf(root, 'orivon.ens').all('pwo-wm')[0]?.hidden).toBe(false)
    expect(cardOf(root, 'orivon.ipfs')).toBe(element)
    expect(repaint).not.toHaveBeenCalled()
  })

  it('draws the index again when a card changed in any other way, and when a mark came with it', async () => {
    let cards: readonly PackageCard[] = [IPFS, ENS]
    const feed = new PackagesFeed(async () => ({ ok: true, packages: cards }))
    await feed.refresh()
    const { repaint } = drawIndex(feed)
    feed.invalidate()
    cards = [{ ...IPFS, levelMark: { level: 2, by: 'Attila' } }, ENS, card('com.example.new', 'New', { builtIn: false })]
    expect(PAGE_VIEWS.index.remark?.(snapshot)).toBe(true)
    await vi.waitFor(() => { expect(repaint).toHaveBeenCalledTimes(1) })
  })

  it('does nothing when the cards did not change, and after the index was left', async () => {
    let cards: readonly PackageCard[] = [IPFS]
    const feed = new PackagesFeed(async () => ({ ok: true, packages: cards }))
    await feed.refresh()
    const { root, repaint } = drawIndex(feed)
    feed.invalidate()
    expect(PAGE_VIEWS.index.remark?.(snapshot)).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(repaint).not.toHaveBeenCalled()
    PAGE_VIEWS.index.leave?.()
    feed.invalidate()
    cards = [{ ...IPFS, levelMark: { level: 1, by: 'Attila' } }]
    expect(PAGE_VIEWS.index.remark?.(snapshot)).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(repaint).not.toHaveBeenCalled()
    expect(labelOf(root, 'orivon.ipfs')).toBe('Integration level 3 (Web2.5), judged by Attila')
  })
})
