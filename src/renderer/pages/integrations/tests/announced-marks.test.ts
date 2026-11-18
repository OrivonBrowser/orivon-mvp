import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import { mountIntegrations } from '../main.js'
import type { EntryDetail, Host, IntegrationGroup, IntegrationRow, Snapshot } from '../types.js'

// The Web3 Score verdicts of a page's many rows land one after another for as long as the providers take to answer, and each is a
// change main announces. There is no DOM under vitest: a document that builds elements and text is enough to see which nodes the page
// keeps, since a node a draw replaced is a node a press on it was lost with.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node },
    addEventListener: () => {},
    removeEventListener: () => {},
    activeElement: null
  })
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(() => { vi.unstubAllGlobals() })

const AGENT_GROUP: IntegrationGroup = { type: 'ai-agent', key: 'AI_AGENT', kind: 'exclusive', keepsDefault: false, heading: null, empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in' }

function row (id: string, extra: Partial<IntegrationRow> = {}): IntegrationRow {
  return { id, key: 'AI_AGENT', type: 'ai-agent', name: id.toUpperCase(), builtIn: true, state: 'on', order: 0, isDefault: true, health: { status: 'working' }, privateWindows: true, ...extra }
}

const asking = { level: null, why: 'asking' as const }
const judged = { level: 4 as const, by: 'Attila' }

/** The registry as main lists it now; the page reads it again whenever `announce` is called. `answers` is what main says to the requests the registry does not carry. */
function page (initial: Snapshot, place: string, answers: (command: { type: string }) => unknown = () => ({ ok: false, reason: 'unknown' })) {
  let current = initial
  let rest = place
  const asked: string[] = []
  const listeners = new Set<(topic: string, payload: unknown) => void>()
  const bridge = {
    page: 'settings',
    platform: 'linux',
    request: async (domain: string, command: { type: string }): Promise<unknown> => {
      if (domain !== 'integrations') return undefined
      asked.push(command.type)
      if (command.type === 'context') return { isPrivate: false, canAddFromSite: false, canFindOne: false, canFindSource: false, canReportProblem: false }
      if (command.type === 'list') return current
      return answers(command)
    },
    onEvent: (listener: (topic: string, payload: unknown) => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  }
  vi.stubGlobal('window', { orivonInternal: bridge, addEventListener: () => {}, removeEventListener: () => {} })
  const host: Host = {
    rest: () => rest,
    onRest: () => () => {},
    go: (next) => { rest = next },
    replace: () => {},
    scrollToTop: () => {},
    showSection: () => {},
    attention: () => {}
  }
  const root = new FakeNode('div')
  const stop = mountIntegrations(root as unknown as HTMLElement, host)
  const settle = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }
  return {
    root,
    asked,
    stop,
    settle,
    /** Main announces a change, and the registry reads as `next` from now on. */
    announce: async (next: Snapshot): Promise<void> => {
      current = next
      for (const listener of listeners) listener('integrations.changed', undefined)
      await settle()
    }
  }
}

const snapshotOf = (...rows: IntegrationRow[]): Snapshot => ({ rows, groups: [AGENT_GROUP], gaps: [], agentsOn: false })

/** Whether `now` holds exactly the nodes of `before`, the very ones. */
const same = (now: FakeNode[], before: Array<FakeNode | undefined>): boolean => now.length === before.length && now.every((node, at) => node === before[at])

const markWords = (element: FakeNode | null | undefined): string[] => (element?.querySelectorAll('.web3-mark') ?? []).map((chip) => chip.getAttribute('aria-label') ?? '')

describe('a change main announces that only gives rows new marks', () => {
  it('draws the marks where the AI agent list stands: the switch above it and the rows keep their nodes', async () => {
    const open = page(snapshotOf(row('a', { mark: asking }), row('b', { state: 'off', isDefault: false })), '/type/ai-agent')
    await open.settle()
    const [rowA, rowB] = open.root.querySelectorAll('.irow')
    const [track] = open.root.querySelectorAll('.switch')
    expect(rowA).toBeDefined()
    expect(rowB).toBeDefined()
    expect(track).toBeDefined()
    expect(markWords(rowA)).toHaveLength(1)

    await open.announce(snapshotOf(row('a', { mark: judged }), row('b', { state: 'off', isDefault: false, mark: asking })))
    await open.announce(snapshotOf(row('a', { mark: judged }), row('b', { state: 'off', isDefault: false, mark: judged })))
    expect(same(open.root.querySelectorAll('.irow'), [rowA, rowB])).toBe(true)
    expect(same(open.root.querySelectorAll('.switch'), [track])).toBe(true)
    expect(markWords(rowA)[0]).toContain('Attila')
    expect(markWords(rowB)[0]).toContain('Attila')
    open.stop()
  })

  it('draws the list again for a change that is more than a mark', async () => {
    const open = page(snapshotOf(row('a', { mark: asking })), '/type/ai-agent')
    await open.settle()
    const [track] = open.root.querySelectorAll('.switch')

    await open.announce(snapshotOf(row('a', { mark: asking, health: { status: 'failing', reason: 'it does not answer' } })))
    const [after] = open.root.querySelectorAll('.switch')
    expect(after).toBeDefined()
    expect(after).not.toBe(track)

    await open.announce({ ...snapshotOf(row('a', { mark: asking, health: { status: 'failing', reason: 'it does not answer' } })), agentsOn: true })
    expect(open.root.querySelectorAll('.switch')[0]).not.toBe(after)
    open.stop()
  })

  it('leaves the integration\'s page alone for the verdict of another, and asks for its detail again', async () => {
    const open = page(snapshotOf(row('a', { mark: asking }), row('b', { state: 'off', isDefault: false, mark: asking })), '/entry/a')
    await open.settle()
    await open.settle()
    const [head] = open.root.querySelectorAll('.entry-head')
    expect(head).toBeDefined()
    const asks = (): number => open.asked.length

    const before = asks()
    await open.announce(snapshotOf(row('a', { mark: asking }), row('b', { state: 'off', isDefault: false, mark: judged })))
    expect(same(open.root.querySelectorAll('.entry-head'), [head])).toBe(true)
    expect(open.asked.slice(before)).toContain('list')
    expect(open.asked.slice(before)).toContain('entry')

    await open.announce(snapshotOf(row('a', { mark: judged }), row('b', { state: 'off', isDefault: false, mark: judged })))
    const [again] = open.root.querySelectorAll('.entry-head')
    expect(again).not.toBe(head)
    expect(markWords(again)[0]).toContain('Attila')
    open.stop()
  })
})

// An Account's own page follows two things the registry does not carry: its detail and how many accounts it lists. A change that only
// gives rows new marks keeps the page where it stands, and accounts added in the setup sheet change that count with no mark in it.
describe('the own page of an Account, for a change that only gives rows new marks', () => {
  const ACCOUNT = 'https://accounts.example#ledger'
  const account = (extra: Partial<IntegrationRow> = {}): IntegrationRow =>
    row(ACCOUNT, { key: 'ACCOUNT_0_1', type: 'account', name: 'Ledger', builtIn: false, isDefault: false, ...extra })
  const detail: EntryDetail = {
    id: ACCOUNT, name: 'Ledger', type: 'account', builtIn: false, chips: [], about: 'Keeps keys on a device.', provides: [],
    health: { status: 'working' }, canRestart: false, grants: [], uses: [], usedBy: [], update: { installedAt: 1 },
    privateWindows: { settable: false, allowed: false, words: '' }, removable: true
  }
  /** Main's answers: the detail, and the accounts the Account lists now (`accounts.now`). */
  const accounts = { now: 0 }
  const answers = (command: { type: string }): unknown => {
    if (command.type === 'entry') return { ok: true, entry: detail }
    if (command.type === 'setup') return { ok: true, accounts: accounts.now }
    return { ok: false, reason: 'unknown' }
  }
  const buttonWords = (open: { readonly root: FakeNode }): string[] =>
    open.root.querySelectorAll('.btn').map((button) => button.getAttribute('aria-label') ?? '').filter((words) => words.endsWith(': Ledger'))
  const opened = async (): Promise<ReturnType<typeof page>> => {
    const open = page(snapshotOf(account(), row('b', { state: 'off', isDefault: false, mark: asking })), `/entry/${encodeURIComponent(ACCOUNT)}`, answers)
    for (let turn = 0; turn < 3; turn += 1) await open.settle()
    return open
  }

  it('asks how many accounts it lists again, and says Open once it lists one', async () => {
    accounts.now = 0
    const open = await opened()
    expect(buttonWords(open)).toEqual(['Set up: Ledger'])

    // Accounts were added in the sheet; the next change main announces is another integration's verdict.
    accounts.now = 1
    const before = open.asked.length
    await open.announce(snapshotOf(account(), row('b', { state: 'off', isDefault: false, mark: judged })))
    await open.settle()
    expect(open.asked.slice(before)).toContain('setup')
    expect(buttonWords(open)).toEqual(['Open: Ledger'])
    open.stop()
  })

  it('keeps the nodes of the page when the count is the same', async () => {
    accounts.now = 1
    const open = await opened()
    expect(buttonWords(open)).toEqual(['Open: Ledger'])
    const [head] = open.root.querySelectorAll('.entry-head')
    const [button] = open.root.querySelectorAll('.btn').filter((each) => each.getAttribute('aria-label') === 'Open: Ledger')
    expect(head).toBeDefined()
    expect(button).toBeDefined()

    const before = open.asked.length
    await open.announce(snapshotOf(account(), row('b', { state: 'off', isDefault: false, mark: judged })))
    await open.settle()
    expect(open.asked.slice(before)).toContain('setup')
    expect(same(open.root.querySelectorAll('.entry-head'), [head])).toBe(true)
    expect(same(open.root.querySelectorAll('.btn').filter((each) => each.getAttribute('aria-label') === 'Open: Ledger'), [button])).toBe(true)
    open.stop()
  })
})
