import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import { TRY_AGAIN_WORDS, pendingEngineWords, pendingResolverWords, tryAgainWords } from '../model.js'
import type { IntegrationGroup, IntegrationRow, PageContext, RowPending, Snapshot, TypeInfo } from '../types.js'
import { typeListView } from '../views/type-list.js'

type Resolver = Extract<RowPending, { kind: 'resolver' }>
type Engine = Extract<RowPending, { kind: 'engine' }>

const REFUSED: Resolver = { kind: 'resolver', state: 'refused', reason: 'its install was refused: node-not-started', canTryAgain: true }

describe('the words of a name resolver that is not added', () => {
  it('say why it is not added, that Orivon tries again at each start, and that the names under its namespace open nowhere meanwhile', () => {
    expect(pendingResolverWords(REFUSED, '.eth')).toBe('Not added: its install was refused: node-not-started. Orivon tries again each time it starts. Names under .eth open nowhere meanwhile.')
    expect(pendingResolverWords({ ...REFUSED, state: 'given-up' }, '.eth')).toContain('Orivon tries again each time it starts.')
  })

  it('say it is being added now, without a promise to try again', () => {
    expect(pendingResolverWords({ kind: 'resolver', state: 'installing', reason: 'it is being added now', canTryAgain: false }, '.eth')).toBe('Being added now. Names under .eth open nowhere meanwhile.')
  })

  it('say a private window adds nothing, and that a normal window adds it', () => {
    expect(pendingResolverWords({ kind: 'resolver', state: 'private', reason: 'a private window adds nothing', canTryAgain: false }, '.eth')).toBe('Not added: a private window adds nothing. A normal window adds it. Names under .eth open nowhere meanwhile.')
  })

  it('say what the engine row does below the resolver, and above it', () => {
    expect(pendingEngineWords({ kind: 'engine', first: false, canPlace: true }, '.eth')).toContain('names under .eth open nowhere, and are never looked up in DNS')
    expect(pendingEngineWords({ kind: 'engine', first: true, canPlace: true }, '.eth')).toContain('names under .eth are looked up in DNS')
  })

  it('say, of the engine row of a group another resolver holds, that it is off and never looks a name up in DNS, and offer no place to choose', () => {
    const words = pendingEngineWords({ kind: 'engine', first: false, canPlace: false, held: true }, '.eth')
    expect(words).toContain('is not added')
    expect(words).toContain('never looked up in DNS')
    expect(words).not.toContain('Place it above')
  })

  it('say what Try again does, with every check an install makes', () => {
    expect(TRY_AGAIN_WORDS).toBe('Try again')
    expect(tryAgainWords({ name: 'Name resolver from packet.example' })).toBe('Try adding Name resolver from packet.example again, with every check an install makes')
  })
})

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
  typeListView.leave?.()
  vi.unstubAllGlobals()
})

const INFO: TypeInfo = { type: 'name-resolution', label: 'Name resolution', blurb: 'Names.' }
const GROUP: IntegrationGroup = { type: 'name-resolution', key: '.eth', kind: 'ordered', keepsDefault: false, heading: 'Names ending .eth', empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in' }

const resolverRow = (pending: Resolver = REFUSED): IntegrationRow => ({
  id: 'pending-resolver:https://packet.example', key: '.eth', type: 'name-resolution', name: 'Name resolver from packet.example', builtIn: true, state: 'off', order: 0, isDefault: false,
  health: { status: 'off', reason: 'Refused' }, privateWindows: false, pending
})
const engineRow = (pending: Engine = { kind: 'engine', first: false, canPlace: true }, order = 1): IntegrationRow => ({
  id: 'pending:.eth', key: '.eth', type: 'name-resolution', name: 'Orivon', builtIn: true, engine: true, state: pending.first ? 'on' : 'off', order, isDefault: false,
  health: { status: pending.first ? 'working' : 'off' }, privateWindows: true, pending
})

/** Draws the group of `rows` and gives back each row's element, with the requests the page sends. */
function draw (rows: readonly IntegrationRow[], isPrivate = false): { items: FakeNode[], sent: Array<{ type: string, body: unknown }> } {
  const sent: Array<{ type: string, body: unknown }> = []
  const snapshot: Snapshot = { rows: [...rows], groups: [GROUP], gaps: [] }
  const ctx = {
    snapshot, isPrivate, canFindOne: false, keepRows: false, announce: () => {}, say: () => {}, repaint: () => {}, refresh: () => {}, holdRedraws: () => () => {}, navigate: () => {},
    request: async (type: string, body: unknown) => { sent.push({ type, body }); return { ok: true } }
  } as unknown as PageContext
  const root = new FakeNode('div')
  typeListView.render(root as unknown as HTMLElement, INFO, ctx, { view: 'type', type: INFO.type })
  return { items: root.querySelectorAll('.irow'), sent }
}

describe('the rows of a name resolver that is not added', () => {
  it('say why under the name, with no link to a page and no Details, and the engine row says what its place does', () => {
    const { items } = draw([resolverRow(), engineRow()])
    expect(items).toHaveLength(2)
    const [resolver, engine] = items as [FakeNode, FakeNode]
    expect(resolver.querySelector('.row-pending')?.textContent).toBe('Not added: its install was refused: node-not-started. Orivon tries again each time it starts. Names under .eth open nowhere meanwhile.')
    expect(resolver.querySelectorAll('a')).toHaveLength(0)
    expect(resolver.querySelector('.row-name')?.tag).toBe('span')
    expect(resolver.querySelector('.row-health')?.textContent).toContain('Refused')
    expect(engine.querySelector('.row-pending')?.textContent).toContain('never looked up in DNS')
    expect(engine.querySelector('.row-origin')?.textContent).toBe('Built in engine')
    expect(engine.querySelector('.switch')).toBeNull()
  })

  it('offers Try again on the resolver, which asks the install to try that packet again, and none on the engine row', () => {
    const { items, sent } = draw([resolverRow(), engineRow()])
    const [resolver, engine] = items as [FakeNode, FakeNode]
    const [again] = resolver.kids.filter((kid) => kid.tag === 'div' && kid.className === 'row-control')[0]?.kids.filter((kid) => kid.tag === 'button') ?? []
    expect(again?.textContent).toBe('Try again')
    expect(again?.title).toBe('Try adding Name resolver from packet.example again, with every check an install makes')
    ;(again as unknown as { onclick: () => void }).onclick()
    expect(sent).toEqual([{ type: 'tryResolverAgain', body: { origin: 'https://packet.example' } }])
    expect(engine.kids.filter((kid) => kid.className === 'row-control')[0]?.kids ?? []).toHaveLength(0)
  })

  it('offers no Try again while the resolver is being added, nor in a window that adds nothing', () => {
    const installing = draw([resolverRow({ kind: 'resolver', state: 'installing', reason: 'it is being added now', canTryAgain: false }), engineRow()])
    expect(installing.items[0]?.querySelectorAll('button').filter((button) => button.textContent === 'Try again')).toHaveLength(0)
    const privately = draw([resolverRow({ kind: 'resolver', state: 'private', reason: 'a private window adds nothing', canTryAgain: false }), engineRow({ kind: 'engine', first: false, canPlace: false })], true)
    expect(privately.items[0]?.querySelectorAll('button').filter((button) => button.textContent === 'Try again')).toHaveLength(0)
  })

  it('draws a grip on each row, so the engine row can be placed above the resolver like any row, and none in a window that may not place it', () => {
    const placed = draw([resolverRow(), engineRow()])
    expect(placed.items.map((item) => item.querySelectorAll('.drag-grip').length)).toEqual([1, 1])
    expect(placed.items.map((item) => item.querySelector('.row-pos')?.textContent)).toEqual(['1', '2'])
    const privately = draw([resolverRow(), engineRow({ kind: 'engine', first: false, canPlace: false })], true)
    expect(privately.items.map((item) => item.querySelectorAll('.drag-grip').length)).toEqual([0, 0])
  })

  it('shows the engine row first and on once it was placed above the resolver', () => {
    const { items } = draw([engineRow({ kind: 'engine', first: true, canPlace: true }, 0), { ...resolverRow(), order: 1 }])
    expect(items[0]?.querySelector('.row-pending')?.textContent).toContain('names under .eth are looked up in DNS')
    expect(items[1]?.querySelector('.row-pending')?.textContent).toContain('Not added')
  })
})
