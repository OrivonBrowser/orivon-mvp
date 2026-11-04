import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NetworkCard, NetworksView } from '../../../main/networks/networks-view.js'
import { FakeNode } from '../../tests/fake-dom.js'
import { createNetworkCards } from '../cards.js'

afterEach(() => { vi.unstubAllGlobals() })

const card = (over: Partial<NetworkCard> = {}): NetworkCard => ({ id: 'ipfs', name: 'IPFS node', status: 'Running', tone: 'ok', on: true, disabled: false, does: 'Fetches pages.', metrics: [], ...over })
const FAILED = card({ status: 'Not running', tone: 'bad', note: 'the IPFS node exited with code 1.' })

function mount () {
  vi.stubGlobal('document', { createElement: (tag: string) => new FakeNode(tag) })
  const container = new FakeNode('div')
  const reported: string[] = []
  const switched: Array<[string, boolean]> = []
  const cards = createNetworkCards(container as unknown as HTMLElement, (id, on) => { switched.push([id, on]) }, (id) => { reported.push(id) })
  const draw = (...drawn: NetworkCard[]): void => { cards.update({ cards: drawn, dot: 'none', integrations: [] } satisfies NetworksView) }
  const link = (id: string): FakeNode | null => container.kids.find((kid) => kid.dataset['id'] === id)?.querySelector('.card-report') ?? null
  return { container, reported, switched, draw, link }
}

describe('the "Report this problem" link', () => {
  it('is drawn on a card that failed, as a button a keyboard reaches, and asks for a report about that card on a press', () => {
    const { draw, link, reported } = mount()
    draw(card(), { ...FAILED, id: 'swarm', name: 'Swarm node' })
    const shown = link('swarm')
    expect(shown?.hidden).toBe(false)
    expect(shown?.tag).toBe('button')
    expect(shown?.type).toBe('button')
    expect(shown?.tabIndex).toBe(0)
    expect(shown?.textContent).toBe('Report this problem')
    shown?.fire('click')
    expect(reported).toEqual(['swarm'])
  })

  it('is not shown on a card that runs, sleeps, starts or is off', () => {
    const { draw, link } = mount()
    draw(card({ id: 'light-client' }), card({ id: 'ipfs', status: 'Starting', tone: 'busy' }), card({ id: 'swarm', status: 'Asleep', tone: 'idle' }), card({ id: 'nym', status: 'Off', tone: 'idle', on: false }))
    for (const id of ['light-client', 'ipfs', 'swarm', 'nym']) expect(link(id)?.hidden).toBe(true)
  })

  it('appears when a card fails and goes when it recovers, on the same button, so a key held on it stays', () => {
    const { draw, link } = mount()
    draw(card())
    const button = link('ipfs')
    expect(button?.hidden).toBe(true)
    draw(FAILED)
    expect(link('ipfs')).toBe(button)
    expect(button?.hidden).toBe(false)
    draw(card())
    expect(button?.hidden).toBe(true)
  })

  it('does not move the switch', () => {
    const { draw, link, switched } = mount()
    draw(FAILED)
    link('ipfs')?.fire('click')
    expect(switched).toEqual([])
  })
})
