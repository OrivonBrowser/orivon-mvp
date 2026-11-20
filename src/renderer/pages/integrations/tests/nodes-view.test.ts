import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import type { IntegrationGroup, IntegrationRow, PageContext, Snapshot, TypeInfo } from '../types.js'
import type { IntegrationMark } from '../../../../trust/integration-mark.js'
import { nodesView } from '../views/nodes.js'

// There is no DOM under vitest: a document that builds elements and text is enough to read the page back.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node },
    addEventListener: () => {},
    removeEventListener: () => {},
    getElementById: () => null
  })
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(() => {
  nodesView.leave?.()
  vi.unstubAllGlobals()
})

const INFO: TypeInfo = { type: 'network-node', label: 'Nodes', blurb: 'Nodes.' }

function group (key: string, extra: Partial<IntegrationGroup> = {}): IntegrationGroup {
  return { type: 'network-node', key, kind: 'ordered', keepsDefault: false, heading: key, empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in', ...extra }
}

function row (id: string, key: string, order: number, extra: Partial<IntegrationRow> = {}): IntegrationRow {
  return { id, key, type: 'network-node', name: id.toUpperCase(), builtIn: true, state: 'on', order, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra }
}

const ETH = group('ETH_PRICE_0_1', { nodeKind: 'price', title: 'Ether price', serves: 'The price of ether in a fiat currency.', heading: 'Ether price · ETH_PRICE_0_1' })
const BTC = group('BTC_PRICE_0_1', { nodeKind: 'price', title: 'Bitcoin price', serves: 'The price of bitcoin in a fiat currency.', heading: 'Bitcoin price · BTC_PRICE_0_1' })
const IPFS = group('IPFS_0_1', { nodeKind: 'network', title: 'IPFS', serves: 'Read files from IPFS.', heading: 'IPFS · IPFS_0_1' })
const MINE = group('MINE_0_1@x.eth', { nodeKind: 'other', empty: true })

const SNAPSHOT: Snapshot = {
  rows: [
    row('chainlink', 'ETH_PRICE_0_1', 0),
    row('alpha', 'BTC_PRICE_0_1', 0, { state: 'off' }),
    row('beta', 'BTC_PRICE_0_1', 1),
    row('ipfs', 'IPFS_0_1', 0)
  ],
  groups: [ETH, BTC, IPFS, MINE],
  gaps: []
}

interface Moves { readonly navigated: Array<[string, boolean | undefined]>, readonly said: string[] }

function context (snapshot: Snapshot, moves: Moves = { navigated: [], said: [] }): PageContext {
  return {
    snapshot,
    isPrivate: false,
    canFindOne: false,
    keepRows: false,
    announce: (words: string) => { moves.said.push(words) },
    say: () => {},
    repaint: () => {},
    refresh: () => {},
    holdRedraws: () => () => {},
    request: async () => ({ ok: true }),
    navigate: (path: string, stay?: boolean) => { moves.navigated.push([path, stay]) }
  } as unknown as PageContext
}

function draw (shown: Snapshot, code?: string, ctx: PageContext = context(shown)): FakeNode {
  const root = new FakeNode('div')
  nodesView.render(root as unknown as HTMLElement, INFO, ctx, { view: 'type', type: 'network-node', ...(code === undefined ? {} : { code }) })
  return root
}

const lines = (root: FakeNode): FakeNode[] => root.querySelectorAll('.code-line')
const keyOf = (line: FakeNode): string => line.querySelector('.code-key')?.textContent ?? ''

describe('the codes at the left', () => {
  it('stand under the heading of their kind, one line each, in the order main listed them', () => {
    const root = draw(SNAPSHOT)
    expect(root.querySelectorAll('.kind-head').map((head) => head.textContent)).toEqual(['Price nodes', 'Network nodes', 'Other nodes'])
    expect(lines(root).map(keyOf)).toEqual(['ETH_PRICE_0_1', 'BTC_PRICE_0_1', 'IPFS_0_1', 'MINE_0_1@x.eth'])
    const nav = root.querySelector('.code-list') as FakeNode
    expect(nav.attrs.get('aria-label')).toBe('Codes')
    expect(nav.kids.map((kid) => kid.classes.has('kind-head') ? 'head' : 'lines')).toEqual(['head', 'lines', 'head', 'lines', 'head', 'lines'])
  })

  it('say what each code is, its code, and who answers it: the first provider that is on, else why nobody does', () => {
    const root = draw(SNAPSHOT)
    const says = lines(root).map((line) => [line.querySelector('.code-title')?.textContent, line.querySelector('.code-answer')?.textContent])
    expect(says).toEqual([['Ether price', 'CHAINLINK'], ['Bitcoin price', 'BETA'], ['IPFS', 'IPFS'], ['MINE_0_1@x.eth', 'Nobody provides this yet']])
    expect(lines(root).map((line) => line.attrs.get('aria-label'))[1]).toBe('Bitcoin price, BTC_PRICE_0_1, answered by BETA')
  })

  it('draw the mark of the provider that answers, and a tile of the name for a code nobody provides', () => {
    const root = draw({ ...SNAPSHOT, rows: SNAPSHOT.rows.map((each) => each.id === 'chainlink' ? { ...each, icon: 'chainlink' } : each) })
    expect(lines(root).map((line) => line.querySelectorAll('.code-tile').length)).toEqual([1, 1, 1, 1])
    expect(lines(root)[0]?.querySelector('.code-tile')?.classes.has('service-mark')).toBe(true)
    expect(lines(root)[3]?.querySelector('.code-tile')?.classes.has('letter-tile')).toBe(true)
  })

  it('keep the mark of the head of the order when every provider of the code is off', () => {
    const off = SNAPSHOT.rows.map((each) => each.key === 'IPFS_0_1' ? { ...each, state: 'off' as const, icon: 'ipfs' } : each)
    const line = lines(draw({ ...SNAPSHOT, rows: off }))[2] as FakeNode
    expect(line.querySelector('.code-answer')?.textContent).toBe('Nothing is on')
    expect(line.querySelector('.code-tile')?.classes.has('service-mark')).toBe(true)
  })

  it('are links to their own address, and the chosen one is the current one', () => {
    const root = draw(SNAPSHOT, 'IPFS_0_1')
    expect(lines(root).map((line) => (line as unknown as { href: string }).href)).toEqual([
      '/integrations/type/network-node?code=ETH_PRICE_0_1',
      '/integrations/type/network-node?code=BTC_PRICE_0_1',
      '/integrations/type/network-node?code=IPFS_0_1',
      '/integrations/type/network-node?code=MINE_0_1%40x.eth'
    ])
    expect(lines(root).map((line) => line.attrs.get('aria-current') ?? null)).toEqual([null, null, 'true', null])
    expect(lines(root).every((line) => line.attrs.get('aria-controls') === 'code-detail' && line.dataset['focus'] === `code:${keyOf(line)}`)).toBe(true)
  })

  it('choose the code on a press, staying where the page is, and say it to a screen reader', () => {
    const moves: Moves = { navigated: [], said: [] }
    const root = draw(SNAPSHOT, undefined, context(SNAPSHOT, moves))
    let prevented = false
    ;(lines(root)[1] as unknown as { onclick: (event: { preventDefault: () => void }) => void }).onclick({ preventDefault: () => { prevented = true } })
    expect(prevented).toBe(true)
    expect(moves.navigated).toEqual([['/integrations/type/network-node?code=BTC_PRICE_0_1', true]])
    expect(moves.said).toEqual(['Bitcoin price, 2 providers'])
  })
})

describe('the chosen code at the right', () => {
  it('is the first code when the address names none, and when it names one that is not listed', () => {
    for (const root of [draw(SNAPSHOT), draw(SNAPSHOT, 'GONE_0_1')]) {
      expect(root.querySelector('.code-chip')?.textContent).toBe('ETH_PRICE_0_1')
      expect(lines(root).map((line) => line.attrs.get('aria-current') ?? null)).toEqual(['true', null, null, null])
    }
  })

  it('is headed by what the code is called and the code in a chip, which read as the group heading does', () => {
    const root = draw(SNAPSHOT, 'BTC_PRICE_0_1')
    const head = root.querySelector('.detail-head') as FakeNode
    expect(head.tag).toBe('h3')
    expect(head.classes.has('group-head')).toBe(true)
    expect(head.textContent).toBe('Bitcoin price · BTC_PRICE_0_1')
    expect(head.querySelector('.visually-hidden')?.textContent).toBe(' · ')
    expect(root.querySelector('.code-detail')?.attrs.get('aria-labelledby')).toBe('code-detail-title')
  })

  it('names a code the browser holds no module for by the code alone, with no line of what it serves', () => {
    const root = draw(SNAPSHOT, 'MINE_0_1@x.eth')
    expect(root.querySelector('.detail-head')?.textContent).toBe('MINE_0_1@x.eth')
    expect(root.querySelectorAll('.code-chip')).toHaveLength(0)
    expect(root.querySelectorAll('.serves')).toHaveLength(0)
  })

  it('says what the code serves in its module\'s words', () => {
    const serves = draw(SNAPSHOT, 'IPFS_0_1').querySelector('.serves') as FakeNode
    expect(serves.querySelector('.serves-label')?.textContent).toBe('What it serves')
    expect(serves.textContent).toBe('What it servesRead files from IPFS.')
  })

  it('lists the providers of that code only, in the order they are asked, with the generic list\'s rows and the count over them', () => {
    const root = draw(SNAPSHOT, 'BTC_PRICE_0_1')
    expect(root.querySelectorAll('.row-name').map((name) => name.textContent)).toEqual(['ALPHA', 'BETA'])
    expect(root.querySelector('.detail-sub')?.textContent).toBe('Providers, in the order they are asked2 providers')
    expect(root.querySelector('.rows')?.classes.has('cards')).toBe(true)
    expect(root.querySelectorAll('.drag-grip')).toHaveLength(2)
  })

  it('says there is nothing to order with one provider, and how the order works with several', () => {
    expect(draw(SNAPSHOT, 'ETH_PRICE_0_1').querySelector('.foot')?.textContent).toBe('This code has one provider, so there is nothing to put in order. Turn it off and sites get no answer for it.')
    expect(draw(SNAPSHOT, 'BTC_PRICE_0_1').querySelector('.foot')?.textContent).toContain('Drag one by its grip')
  })

  it('offers to find one for a code nobody provides, and says no provider over it', () => {
    const root = draw(SNAPSHOT, 'MINE_0_1@x.eth')
    expect(root.querySelectorAll('.irow')).toHaveLength(0)
    expect(root.querySelector('.empty-key')?.textContent).toContain('Nobody provides this yet')
    expect(root.querySelector('.detail-sub')?.textContent).toContain('No provider')
    expect(root.querySelectorAll('.foot')).toHaveLength(0)
  })

  it('keeps the way back to the built-in under the providers when the group has one', () => {
    const root = draw({ ...SNAPSHOT, groups: [{ ...ETH, canGoBack: true }, ...SNAPSHOT.groups.slice(1)] }, 'ETH_PRICE_0_1')
    expect(root.querySelector('.back-to')?.textContent).toBe('Back to built-in')
  })
})

describe('the PATH strip', () => {
  it('stands over both columns and reads the chosen code\'s path, off providers skipped', () => {
    const root = draw(SNAPSHOT, 'BTC_PRICE_0_1')
    expect(root.querySelectorAll('.path-strip')).toHaveLength(1)
    const nodes = root.querySelector('.nodes') as FakeNode
    expect(nodes.kids.map((kid) => kid.classes.has('path-strip') ? 'path' : 'split')).toEqual(['path', 'split'])
    expect(root.querySelector('.path-strip')?.attrs.get('aria-label')).toBe('Path of a request: A site asks for BTC_PRICE_0_1, answered by BETA.')
    expect(root.querySelectorAll('.path-tag').map((tag) => tag.textContent)).toEqual(['skipped'])
  })

  it('follows the choice: another code is another path', () => {
    expect(draw(SNAPSHOT, 'IPFS_0_1').querySelector('.path-strip')?.attrs.get('aria-label')).toBe('Path of a request: A site asks for IPFS_0_1, answered by IPFS.')
  })
})

describe('a redraw for a change main announced', () => {
  it('draws a verdict that landed on a row of the chosen code where the row stands, and leaves the codes it does not draw alone', () => {
    const root = draw(SNAPSHOT, 'BTC_PRICE_0_1', context(SNAPSHOT))
    expect(root.querySelectorAll('.irow')).toHaveLength(2)
    const marked: Snapshot = { ...SNAPSHOT, rows: SNAPSHOT.rows.map((each) => each.id === 'ipfs' ? { ...each, mark: { level: 4 } as unknown as IntegrationMark } : each) }
    expect(nodesView.remark?.(marked, INFO)).toBe(true)
  })

  it('asks the page to draw again when a row of the chosen code has no element', () => {
    draw(SNAPSHOT, 'BTC_PRICE_0_1')
    const more: Snapshot = { ...SNAPSHOT, rows: [...SNAPSHOT.rows, row('gamma', 'BTC_PRICE_0_1', 2)] }
    expect(nodesView.remark?.(more, INFO)).toBe(false)
  })
})

describe('a type with no group', () => {
  it('draws what the generic list draws: nothing here yet', () => {
    const root = draw({ rows: [], groups: [], gaps: [] })
    expect(root.querySelector('.empty-state')?.textContent).toBe('Nothing here yet')
  })
})
