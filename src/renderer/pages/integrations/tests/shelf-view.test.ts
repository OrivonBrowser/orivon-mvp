import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PackagesFeed } from '../packages-feed.js'
import { PAGE_VIEWS } from '../registry.js'
import type { PackageCard, PageContext, Snapshot } from '../types.js'
import { installDocument, Node } from './fake-dom.js'

beforeEach(installDocument)
afterEach(() => { PAGE_VIEWS.index.leave?.(); PAGE_VIEWS.packages.leave?.(); vi.useRealTimers(); vi.unstubAllGlobals() })

const SNAPSHOT: Snapshot = { rows: [], groups: [], gaps: [] }
const card = (name: string, title: string, over: Partial<PackageCard> = {}): PackageCard => ({ name, title, builtIn: true, verified: false, members: [{ type: 'network-node', name: `${title} node`, entry: `${name}:node` }], hasGui: false, ...over })
const IPFS = card('orivon.ipfs', 'IPFS', { hasGui: true })
const ENS = card('orivon.ens', 'ENS')

async function feedOf (cards: readonly PackageCard[]): Promise<PackagesFeed> {
  const feed = new PackagesFeed(async () => ({ ok: true, packages: cards }))
  await feed.refresh()
  return feed
}

function drawIndex (feed: PackagesFeed): { root: Node, openPage: ReturnType<typeof vi.fn> } {
  const root = new Node('div')
  const openPage = vi.fn()
  PAGE_VIEWS.index.render(root as unknown as HTMLElement, { view: 'index' }, { snapshot: SNAPSHOT, navigate: vi.fn(), repaint: vi.fn(), openPage, packages: feed } as unknown as PageContext)
  return { root, openPage }
}

interface Turn { deltaX?: number, deltaY?: number, deltaMode?: number, ctrlKey?: boolean }

/** Turns the wheel over the shelf, which holds `room` pixels more than it shows, and says whether the turn was kept from the page. */
function turnWheel (root: Node, room: number, turn: Turn): { prevented: boolean, shelf: Node } {
  const wrap = root.all('pwo-shelfwrap')[0] as Node
  const shelf = root.all('pwo-shelf')[0] as Node
  Object.assign(shelf, { scrollWidth: 900 + room, clientWidth: 900 })
  const event = { deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, ...turn, prevented: false, preventDefault (): void { event.prevented = true } }
  for (const listener of wrap.listeners['wheel'] ?? []) listener(event)
  return { prevented: event.prevented, shelf }
}

describe('Open GUI on a card', () => {
  it('opens the package\'s page through main, and keeps the page from following the address itself', async () => {
    const { root, openPage } = drawIndex(await feedOf([IPFS, ENS]))
    const play = root.all('pwo-cap').find((each) => each.dataset['package'] === 'orivon.ipfs')?.all('pwo-play')[0] as Node
    expect(play.href).toBe('orivon://integrations/GUI/orivon.ipfs')
    expect(play.click().prevented).toBe(true)
    expect(openPage).toHaveBeenCalledWith('package-gui', '/GUI/orivon.ipfs')
    expect(root.all('pwo-cap').find((each) => each.dataset['package'] === 'orivon.ens')?.all('pwo-play')).toHaveLength(0)
  })
})

describe('the wheel over the shelf', () => {
  it('moves a shelf that overflows sideways, keeps the page from moving, and lets the shelf snap again once the wheel rests', async () => {
    vi.useFakeTimers()
    const { root } = drawIndex(await feedOf([IPFS, ENS]))
    const { prevented, shelf } = turnWheel(root, 1000, { deltaY: 100 })
    expect(prevented).toBe(true)
    expect(shelf.scrollLeft).toBe(100)
    expect(shelf.classes.has('pwo-wheeling')).toBe(true)
    turnWheel(root, 1000, { deltaY: 100 })
    expect(shelf.scrollLeft).toBe(200)
    vi.advanceTimersByTime(500)
    expect(shelf.classes.has('pwo-wheeling')).toBe(false)
  })

  it('goes the other way for a turn up', async () => {
    const { root } = drawIndex(await feedOf([IPFS, ENS]))
    const shelf = root.all('pwo-shelf')[0] as Node
    shelf.scrollLeft = 300
    expect(turnWheel(root, 1000, { deltaY: -120 }).prevented).toBe(true)
    expect(shelf.scrollLeft).toBe(180)
  })

  it('leaves the page to scroll when the shelf holds all its cards', async () => {
    const { root } = drawIndex(await feedOf([IPFS, ENS]))
    const { prevented, shelf } = turnWheel(root, 0, { deltaY: 100 })
    expect(prevented).toBe(false)
    expect(shelf.scrollLeft).toBe(0)
    expect(shelf.classes.has('pwo-wheeling')).toBe(false)
  })

  it('leaves a sideways swipe to the browser', async () => {
    const { root } = drawIndex(await feedOf([IPFS, ENS]))
    const { prevented, shelf } = turnWheel(root, 1000, { deltaX: 90, deltaY: 4 })
    expect(prevented).toBe(false)
    expect(shelf.scrollLeft).toBe(0)
  })
})
