import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationCard } from '../../../main/networks/networks-view.js'
import { FakeNode } from '../../tests/fake-dom.js'
import { createIntegrationCards } from '../integration-cards.js'

afterEach(() => { vi.unstubAllGlobals() })

const card = (over: Partial<IntegrationCard> = {}): IntegrationCard => ({ id: 'https://x.example#node', name: 'X node', typeWords: 'Ethereum node', state: 'Failing: did not answer 3 times', tone: 'bad', ...over })

function mount () {
  vi.stubGlobal('document', { createElement: (tag: string) => new FakeNode(tag) })
  const group = new FakeNode('section')
  const list = new FakeNode('div')
  const reported: string[] = []
  const acted: Array<[string, string]> = []
  const cards = createIntegrationCards(group as unknown as HTMLElement, list as unknown as HTMLElement, () => {}, (id, action) => { acted.push([id, action]) }, (id) => { reported.push(id) })
  const link = (id: string): FakeNode | null => list.kids.find((kid) => kid.dataset['id'] === id)?.querySelector('.card-report') ?? null
  return { cards, group, list, reported, acted, link }
}

describe('the "Report this problem" link on an integration\'s card', () => {
  it('is drawn on a card that can be reported, as a button a keyboard reaches, and asks for a report about that integration on a press', () => {
    const { cards, link, reported } = mount()
    cards.update([card({ canReport: true })])
    const shown = link('https://x.example#node')
    expect(shown?.hidden).toBe(false)
    expect(shown?.tag).toBe('button')
    expect(shown?.type).toBe('button')
    expect(shown?.tabIndex).toBe(0)
    expect(shown?.textContent).toBe('Report this problem')
    shown?.fire('click')
    expect(reported).toEqual(['https://x.example#node'])
  })

  it('is not shown on a card that waits for the person, whose failure is not Orivon\'s to report', () => {
    const { cards, link } = mount()
    cards.update([card({ state: 'Needs setup: no Bitcoin node', tone: 'busy' }), card({ id: 'b', needsOk: true, state: 'Needs your OK: new publisher', tone: 'busy' })])
    expect(link('https://x.example#node')?.hidden).toBe(true)
    expect(link('b')?.hidden).toBe(true)
  })

  it('appears when a report was noted and goes when the integration works again, on the same button', () => {
    const { cards, link } = mount()
    cards.update([card()])
    const button = link('https://x.example#node')
    expect(button?.hidden).toBe(true)
    cards.update([card({ canReport: true })])
    expect(link('https://x.example#node')).toBe(button)
    expect(button?.hidden).toBe(false)
    cards.update([card()])
    expect(button?.hidden).toBe(true)
  })

  it('does not press any of the card\'s other buttons', () => {
    const { cards, link, acted } = mount()
    cards.update([card({ canReport: true })])
    link('https://x.example#node')?.fire('click')
    expect(acted).toEqual([])
  })
})
