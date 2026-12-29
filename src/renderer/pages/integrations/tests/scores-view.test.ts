import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import type { IntegrationGroup, IntegrationRow, PageContext, Snapshot, TypeInfo } from '../types.js'
import { scoresView } from '../views/scores-header.js'

// There is no DOM under vitest: a document that builds elements and text is enough to read the page back.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node },
    addEventListener: () => {},
    removeEventListener: () => {}
  })
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(() => {
  scoresView.leave?.()
  vi.unstubAllGlobals()
})

const INFO: TypeInfo = { type: 'web3-score', label: 'Scores', blurb: 'Web3 Score providers judge sites.' }
const GROUP: IntegrationGroup = { type: 'web3-score', key: 'web3-score', kind: 'ordered', keepsDefault: false, heading: null, empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in' }

function provider (id: string, order: number, extra: Partial<IntegrationRow> = {}): IntegrationRow {
  return { id, key: 'web3-score', type: 'web3-score', name: id.toUpperCase(), builtIn: true, state: 'on', order, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra }
}

function draw (shown: Partial<Snapshot> & { rows: IntegrationRow[] }, requests: Array<[string, object | undefined]> = []): FakeNode {
  const root = new FakeNode('div')
  const snapshot: Snapshot = { groups: [GROUP], gaps: [], ...shown }
  const ctx = {
    snapshot, isPrivate: false, canFindOne: false, keepRows: false,
    announce: () => {}, say: () => {}, repaint: () => {}, refresh: () => {}, holdRedraws: () => () => {}, navigate: () => {},
    request: async (type: string, body?: object) => { requests.push([type, body]); return await Promise.resolve({ ok: true }) }
  } as unknown as PageContext
  scoresView.render(root as unknown as HTMLElement, INFO, ctx, { view: 'type', type: 'web3-score' })
  return root
}

const texts = (root: FakeNode, className: string): string[] => root.querySelectorAll(`.${className}`).map((node) => node.textContent)

describe('the Scores page', () => {
  it('draws the path, then the switch and the providers beside what each mark means, under the frame\'s title', () => {
    const root = draw({ rows: [provider('a', 0)], scoreMix: false })
    expect(root.querySelectorAll('.type-title')).toHaveLength(0)
    const page = root.querySelector('.scores-page')
    expect(page?.kids.map((kid) => kid.className)).toEqual(['path-strip', 'scores-cols'])
    const columns = page?.querySelector('.scores-cols')
    expect(columns?.kids.map((kid) => kid.className)).toEqual(['scores-main', 'scores-panel scores-legend'])
    expect(columns?.querySelector('.scores-main')?.kids.map((kid) => kid.className)).toEqual(['scores-panel scores-header', 'scores-panel scores-providers'])
  })

  it('says what a site goes through, from the providers that are on and the switch', () => {
    const strip = (shown: Parameters<typeof draw>[0]): string | undefined => draw(shown).querySelector('.path-strip')?.attrs.get('aria-label')
    expect(strip({ rows: [provider('a', 0), provider('b', 1)], scoreMix: false })).toBe('Path of a request: You open a site, A judges it and the address shows the mark it gives.')
    expect(strip({ rows: [provider('a', 0), provider('b', 1)], scoreMix: true })).toContain('A and B are asked, and the first that answers sets the mark the address shows')
    expect(strip({ rows: [provider('a', 0, { state: 'off' })], scoreMix: true })).toBe("Path of a request: You open a site, only Orivon's own checks, up to Level 2.")
    expect(strip({ rows: [provider('a', 0)] })).toContain('A judges it')
  })

  it('holds the mixing switch with the words of its state, and sends the change it is pressed for', () => {
    const requests: Array<[string, object | undefined]> = []
    const root = draw({ rows: [provider('a', 0)], scoreMix: true }, requests)
    expect(texts(root, 'scores-header-title')).toEqual(['Mix several providers'])
    expect(texts(root, 'scores-header-detail')[0]).toMatch(/^The first provider that answers sets the level you see\./)
    const input = root.querySelectorAll('.switch')[0]?.kids[0] as unknown as { checked: boolean, onchange: () => void }
    expect(input.checked).toBe(true)
    input.checked = false
    input.onchange()
    expect(requests).toEqual([['setScoreMix', { on: false }]])
    expect(texts(draw({ rows: [provider('a', 0)], scoreMix: false }), 'scores-header-detail')[0]).toMatch(/^Only the first provider is asked/)
  })

  it('leaves the switch out of a build that has none', () => {
    const root = draw({ rows: [provider('a', 0)] })
    expect(root.querySelectorAll('.scores-header')).toHaveLength(0)
    expect(root.querySelectorAll('.scores-providers')).toHaveLength(1)
  })

  it('lists the providers as the section\'s rows with the count and the line beside them, a block list under a provider that is on', () => {
    const rows = [provider('a', 0, { blockList: { on: true, note: '1,203 rules' } }), provider('b', 1, { state: 'off', blockList: { on: true, note: '9 rules' } })]
    const root = draw({ rows, scoreMix: false })
    expect(texts(root, 'scores-sub')).toEqual(['Providers, in the order they are asked2 providers', 'What you see beside an address'])
    expect(root.querySelectorAll('.irow')).toHaveLength(2)
    expect(root.querySelectorAll('.row-filter')).toHaveLength(1)
    expect(root.querySelector('.row-filter')?.textContent).toBe('Use its block list· 1,203 rules')
    expect(texts(root, 'scores-foot')[0]).toMatch(/^Providers are asked from the top\./)
  })

  it('shows no count of blocked requests, which main does not keep for a provider', () => {
    const root = draw({ rows: [provider('a', 0, { blockList: { on: true } })], scoreMix: true })
    expect(root.querySelector('.row-filter')?.textContent).toBe('Use its block list')
    expect(root.textContent).not.toMatch(/Blocked \d+ request/)
  })

  it('draws the six marks with their words, none lit as the verdict of a site', () => {
    const root = draw({ rows: [provider('a', 0)], scoreMix: false })
    const items = root.querySelectorAll('.legend-item')
    expect(items).toHaveLength(6)
    expect(items.map((item) => item.querySelector('.web3-mark')?.textContent)).toEqual(['Web2', 'Web2.5', 'Web2.5', 'Web3', 'Web?', 'Unprotected'])
    expect(items.map((item) => item.querySelector('.legend-level')?.textContent ?? '')).toEqual(['Level 1', 'Level 2', 'Level 3', 'Level 4', '', ''])
    expect(texts(root, 'legend-words')[5]).toBe('A Level 1 page that came over plain HTTP.')
    expect(root.querySelector('.scores-legend')?.attrs.get('aria-labelledby')).toBe('scores-legend-title')
  })
})
