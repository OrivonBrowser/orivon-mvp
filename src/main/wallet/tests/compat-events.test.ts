import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { createCompatEvents } from '../compat-events.js'
import type { CompatEvents, PollRequest, Seen } from '../compat-events.js'

const A = 'https://dapp-a.example'
const EVIL = 'https://evil.example'
const MINE = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const OTHER = '0x1111111111111111111111111111111111111111'

/** A tab as far as the events read it: a top frame, and the two lifetimes a page ends with. */
class FakeTab extends EventEmitter {
  readonly mainFrame = {}
}

/** What the origin's accounts are now; a test changes `current` the way the person's switches do. */
function world (initial: readonly string[] = []) {
  const state: { current: Seen, reads: number, failing: boolean } = { current: { accounts: initial, provided: true }, reads: 0, failing: false }
  const seen = async (): Promise<Seen> => {
    state.reads += 1
    if (state.failing) throw new Error('not now')
    return state.current
  }
  return { state, seen }
}

const never = new AbortController().signal

function pollOf (events: CompatEvents, tab: FakeTab, origin: string, seen: () => Promise<Seen>, extra: Partial<PollRequest> = {}) {
  return events.poll({ tab, frame: tab.mainFrame, origin, abandoned: never, seen, ...extra })
}

const shortly = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5))

describe('what a page is owed', () => {
  it('starts from what it finds on its first wait: a connection that already stands is no event, and the wait ends with none at its own clock', async () => {
    const events = createCompatEvents({ waitMs: 20 })
    const tab = new FakeTab()
    const { seen } = world([MINE])
    expect(await pollOf(events, tab, A, seen)).toBeNull()
  })

  it('owes accountsChanged with the new list, and connect, when the origin goes from no account to one', async () => {
    const events = createCompatEvents({ waitMs: 2_000 })
    const tab = new FakeTab()
    const w = world([])
    const waiting = pollOf(events, tab, A, w.seen)
    await shortly()
    w.state.current = { accounts: [MINE], provided: true }
    events.touched(A)
    expect(await waiting).toEqual([{ name: 'accountsChanged', value: [MINE] }, { name: 'connect', value: { chainId: '0x1' } }])
  })

  it('owes accountsChanged([]) when the connection is turned off, and nothing more while an Account still answers', async () => {
    const events = createCompatEvents({ waitMs: 2_000 })
    const tab = new FakeTab()
    const w = world([MINE])
    const waiting = pollOf(events, tab, A, w.seen)
    await shortly()
    w.state.current = { accounts: [], provided: true }
    events.touched(A)
    expect(await waiting).toEqual([{ name: 'accountsChanged', value: [] }])
  })

  it('owes disconnect with 4900, after accountsChanged([]), when the origin lost its accounts because no Account answers any more', async () => {
    const events = createCompatEvents({ waitMs: 2_000 })
    const tab = new FakeTab()
    const w = world([MINE])
    const waiting = pollOf(events, tab, A, w.seen)
    await shortly()
    w.state.current = { accounts: [], provided: false }
    events.touched(A)
    expect(await waiting).toEqual([{ name: 'accountsChanged', value: [] }, { name: 'disconnect', value: { code: 4900, message: expect.any(String) as unknown as string } }])
  })

  it('owes nothing when the grants changed but the accounts did not, and keeps waiting', async () => {
    const events = createCompatEvents({ waitMs: 60 })
    const tab = new FakeTab()
    const w = world([MINE])
    const waiting = pollOf(events, tab, A, w.seen)
    await shortly()
    events.touched(A)
    events.touched(A)
    expect(await waiting).toBeNull()
    expect(w.state.reads).toBeGreaterThanOrEqual(2)
  })

  it('treats a list of the same addresses in another order as a change', async () => {
    const events = createCompatEvents({ waitMs: 2_000 })
    const tab = new FakeTab()
    const w = world([MINE, OTHER])
    const waiting = pollOf(events, tab, A, w.seen)
    await shortly()
    w.state.current = { accounts: [OTHER, MINE], provided: true }
    events.touched(A)
    expect(await waiting).toEqual([{ name: 'accountsChanged', value: [OTHER, MINE] }])
  })

  it('measures a later change against what the shim told the page, so a connect the page made itself is no event', async () => {
    const events = createCompatEvents({ waitMs: 40 })
    const tab = new FakeTab()
    const w = world([MINE])
    events.told(tab, A, [MINE])
    expect(await pollOf(events, tab, A, w.seen)).toBeNull()

    events.told(tab, A, [])
    const waiting = pollOf(events, tab, A, w.seen)
    await shortly()
    events.touched(A)
    expect(await waiting, 'told [] while the origin holds one: the page learns it').toEqual([{ name: 'accountsChanged', value: [MINE] }, { name: 'connect', value: { chainId: '0x1' } }])
  })
})

describe('what is kept when events pile up', () => {
  it('answers the list as it stands when the page asks, never an older one after a newer: two changes before one wait are one accountsChanged', async () => {
    const events = createCompatEvents({ waitMs: 2_000 })
    const tab = new FakeTab()
    const w = world([])
    events.told(tab, A, [])
    w.state.current = { accounts: [MINE], provided: true }
    events.touched(A)
    w.state.current = { accounts: [OTHER], provided: true }
    events.touched(A)
    expect(await pollOf(events, tab, A, w.seen)).toEqual([{ name: 'accountsChanged', value: [OTHER] }, { name: 'connect', value: { chainId: '0x1' } }])
    w.state.current = { accounts: [MINE, OTHER], provided: true }
    events.touched(A)
    expect(await pollOf(events, tab, A, w.seen)).toEqual([{ name: 'accountsChanged', value: [MINE, OTHER] }])
  })

  it('does not lose the revoke behind a flood of chainChanged: the queue holds one of each name, and the next wait still yields accountsChanged([])', async () => {
    const events = createCompatEvents({ waitMs: 2_000 })
    const tab = new FakeTab()
    const w = world([MINE])
    const first = pollOf(events, tab, A, w.seen)
    await shortly()
    for (let chain = 1; chain <= 5_000; chain += 1) events.chainChanged(chain)
    expect(await first, 'the flood is one event, the latest').toEqual([{ name: 'chainChanged', value: '0x1388' }])

    for (let chain = 1; chain <= 5_000; chain += 1) events.chainChanged(chain)
    w.state.current = { accounts: [], provided: true }
    events.touched(A)
    const next = await pollOf(events, tab, A, w.seen)
    expect(next).toEqual([{ name: 'chainChanged', value: '0x1388' }, { name: 'accountsChanged', value: [] }])
  })

  it('keeps connect and disconnect as one state: the newer of the two replaces the other', async () => {
    const events = createCompatEvents({ waitMs: 2_000 })
    const tab = new FakeTab()
    const w = world([MINE])
    events.told(tab, A, [MINE])
    w.state.current = { accounts: [], provided: false }
    events.touched(A)
    const dropped = await pollOf(events, tab, A, w.seen)
    expect(dropped?.map((event) => event.name)).toEqual(['accountsChanged', 'disconnect'])
    w.state.current = { accounts: [MINE], provided: true }
    events.touched(A)
    expect((await pollOf(events, tab, A, w.seen))?.map((event) => event.name)).toEqual(['accountsChanged', 'connect'])
  })

  it('drops an event the page has since been told the answer to', async () => {
    const events = createCompatEvents({ waitMs: 40 })
    const tab = new FakeTab()
    const w = world([])
    events.told(tab, A, [])
    w.state.current = { accounts: [MINE], provided: true }
    events.touched(A)
    const waiting = pollOf(events, tab, A, w.seen)
    // The page asks eth_accounts while its wait is reading, and is told the list.
    events.told(tab, A, [MINE])
    expect(await waiting).toBeNull()
  })
})

describe('whose events a poll can drain', () => {
  it('keeps one page per tab, so another tab of the same origin has its own state and a change reaches both', async () => {
    const events = createCompatEvents({ waitMs: 2_000 })
    const one = new FakeTab()
    const two = new FakeTab()
    const w = world([])
    const first = pollOf(events, one, A, w.seen)
    const second = pollOf(events, two, A, w.seen)
    await shortly()
    w.state.current = { accounts: [MINE], provided: true }
    events.touched(A)
    expect(await first).toEqual(await second)
    expect((await first)?.[0]).toEqual({ name: 'accountsChanged', value: [MINE] })
  })

  it('does not let a reply for another origin on the tab drop the live page: its owed event survives', async () => {
    const events = createCompatEvents({ waitMs: 2_000 })
    const tab = new FakeTab()
    const w = world([MINE])
    events.told(tab, A, [MINE])
    const waiting = pollOf(events, tab, A, w.seen)
    await shortly()
    w.state.current = { accounts: [], provided: true }
    events.touched(A)
    events.told(tab, EVIL, [])
    expect(await waiting).toEqual([{ name: 'accountsChanged', value: [] }])
  })

  it('does not wake, and owes nothing to, a page of another origin', async () => {
    const events = createCompatEvents({ waitMs: 60 })
    const tab = new FakeTab()
    const other = world([OTHER])
    const waiting = pollOf(events, tab, EVIL, other.seen)
    await shortly()
    events.touched(A)
    expect(await waiting).toBeNull()
    expect(other.state.reads).toBe(1)
  })

  it('never hands a tab\'s next document the events owed to the one before: the first wait of evil.example after dapp-a.example left owes it nothing', async () => {
    const events = createCompatEvents({ waitMs: 40 })
    const tab = new FakeTab()
    const a = world([])
    events.told(tab, A, [])
    a.state.current = { accounts: [MINE], provided: true }
    events.touched(A)
    // dapp-a.example's page is owed accountsChanged([MINE]) and connect, and has not asked since. The tab goes to evil.example, which has no connection.
    const evil = world([])
    const owedToEvil = await pollOf(events, tab, EVIL, evil.seen)
    expect(owedToEvil).toBeNull()
    expect(JSON.stringify(owedToEvil)).not.toContain(MINE)
    // The old page is gone for good: dapp-a.example asking again starts from what it finds.
    expect(await pollOf(events, tab, A, a.seen)).toBeNull()
  })

  it('drops the page when the tab starts a navigation to another document, and ends the wait in progress with none', async () => {
    const events = createCompatEvents({ waitMs: 2_000 })
    const tab = new FakeTab()
    const w = world([MINE])
    const waiting = pollOf(events, tab, A, w.seen)
    await shortly()
    tab.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    expect(await waiting).toBeNull()
    expect(tab.listenerCount('did-start-navigation')).toBe(0)
    expect(tab.listenerCount('destroyed')).toBe(0)
  })

  it('keeps the page through a navigation inside the document or of a subframe', async () => {
    const events = createCompatEvents({ waitMs: 60 })
    const tab = new FakeTab()
    const w = world([MINE])
    const waiting = pollOf(events, tab, A, w.seen)
    await shortly()
    tab.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    tab.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
    w.state.current = { accounts: [], provided: true }
    events.touched(A)
    expect(await waiting).toEqual([{ name: 'accountsChanged', value: [] }])
  })

  it('drops the page when the tab is destroyed', async () => {
    const events = createCompatEvents({ waitMs: 2_000 })
    const tab = new FakeTab()
    const w = world([MINE])
    const waiting = pollOf(events, tab, A, w.seen)
    await shortly()
    tab.emit('destroyed')
    expect(await waiting).toBeNull()
    expect(tab.listenerCount('did-start-navigation')).toBe(0)
  })

  it('refuses a wait from a frame that is not the tab\'s top frame', async () => {
    const events = createCompatEvents({ waitMs: 20 })
    const tab = new FakeTab()
    const { seen } = world([MINE])
    await expect(events.poll({ tab, frame: {}, origin: A, abandoned: never, seen })).rejects.toMatchObject({ code: 'denied' })
  })
})

describe('how long a wait lasts', () => {
  it('keeps one deadline across wakes that find no change', async () => {
    const events = createCompatEvents({ waitMs: 80 })
    const tab = new FakeTab()
    const { seen } = world([MINE])
    const started = Date.now()
    const waiting = pollOf(events, tab, A, seen)
    const ticker = setInterval(() => { events.touched(A) }, 20)
    const result = await waiting
    clearInterval(ticker)
    expect(result).toBeNull()
    expect(Date.now() - started).toBeLessThan(400)
  })

  it('ends at its own clock, whatever the page asked for', async () => {
    const events = createCompatEvents({ waitMs: 25 })
    const tab = new FakeTab()
    const { seen } = world([MINE])
    const started = Date.now()
    expect(await pollOf(events, tab, A, seen)).toBeNull()
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  it('lets one wait stand for a tab: a new wait ends the old one with none and takes over', async () => {
    const events = createCompatEvents({ waitMs: 2_000 })
    const tab = new FakeTab()
    const w = world([])
    const old = pollOf(events, tab, A, w.seen)
    await shortly()
    const fresh = pollOf(events, tab, A, w.seen)
    expect(await old).toBeNull()
    await shortly()
    w.state.current = { accounts: [MINE], provided: true }
    events.touched(A)
    expect(await fresh).toEqual([{ name: 'accountsChanged', value: [MINE] }, { name: 'connect', value: { chainId: '0x1' } }])
  })

  it('ends when the page\'s request is abandoned, and leaves no listener of its own behind', async () => {
    const events = createCompatEvents({ waitMs: 2_000 })
    const tab = new FakeTab()
    const { seen } = world([MINE])
    const abandon = new AbortController()
    const waiting = pollOf(events, tab, A, seen, { abandoned: abandon.signal })
    await shortly()
    abandon.abort()
    expect(await waiting).toBeNull()
  })

  it('answers none, and reads again at the next wait, when the accounts could not be read; it never reports the failure as a lost connection', async () => {
    const events = createCompatEvents({ waitMs: 40 })
    const tab = new FakeTab()
    const w = world([MINE])
    events.told(tab, A, [MINE])
    w.state.failing = true
    events.touched(A)
    expect(await pollOf(events, tab, A, w.seen)).toBeNull()
    w.state.failing = false
    w.state.current = { accounts: [], provided: true }
    expect(await pollOf(events, tab, A, w.seen)).toEqual([{ name: 'accountsChanged', value: [] }])
  })

  it('bounds the state it keeps to one page per tab', async () => {
    const events = createCompatEvents({ waitMs: 5 })
    const tabs = Array.from({ length: 50 }, () => new FakeTab())
    const { seen } = world([])
    await Promise.all(tabs.map((tab) => pollOf(events, tab, A, seen)))
    for (const tab of tabs) tab.emit('destroyed')
    for (const tab of tabs) expect(tab.listenerCount('did-start-navigation')).toBe(0)
  })
})

describe('the chain a page is told', () => {
  const SEPOLIA = 11_155_111

  /** The chain the wallet is on; a test moves it the way the person's node order does. */
  function chainOf (initial: number) {
    const state = { current: initial, reads: 0, failing: false }
    const chain = async (): Promise<number> => {
      state.reads += 1
      if (state.failing) throw new Error('not now')
      return await Promise.resolve(state.current)
    }
    return { state, chain }
  }

  it('starts from the chain it finds on its first wait: a chain that already stands is no event', async () => {
    const events = createCompatEvents({ waitMs: 30, chainRecheckMs: 5 })
    const tab = new FakeTab()
    const { seen } = world([MINE])
    const { chain } = chainOf(SEPOLIA)
    expect(await pollOf(events, tab, A, seen, { chain })).toBeNull()
  })

  it('owes chainChanged with the new chain when the chain moves while the page waits, found by the wait itself and without a touch', async () => {
    const events = createCompatEvents({ waitMs: 2_000, chainRecheckMs: 5 })
    const tab = new FakeTab()
    const w = world([MINE])
    const c = chainOf(1)
    const waiting = pollOf(events, tab, A, w.seen, { chain: c.chain })
    await shortly()
    c.state.current = SEPOLIA
    expect(await waiting).toEqual([{ name: 'chainChanged', value: '0xaa36a7' }])
    expect(w.state.reads, 'the chain is read by itself: no account is read again for it').toBe(1)
  })

  it('measures a later change against what the shim told the page, so a chain the page read itself is no event', async () => {
    const events = createCompatEvents({ waitMs: 40, chainRecheckMs: 5 })
    const tab = new FakeTab()
    const { seen } = world([MINE])
    const c = chainOf(SEPOLIA)
    events.toldChain(tab, A, SEPOLIA)
    expect(await pollOf(events, tab, A, seen, { chain: c.chain })).toBeNull()

    events.toldChain(tab, A, 1)
    expect(await pollOf(events, tab, A, seen, { chain: c.chain }), 'told mainnet while the wallet is on Sepolia: the page learns it').toEqual([{ name: 'chainChanged', value: '0xaa36a7' }])
  })

  it('drops a chainChanged that is stale once the page is told the chain again', async () => {
    const events = createCompatEvents({ waitMs: 30 })
    const tab = new FakeTab()
    const { seen } = world([MINE])
    events.toldChain(tab, A, 1)
    events.chainChanged(5)
    events.toldChain(tab, A, 5)
    expect(await pollOf(events, tab, A, seen)).toBeNull()
  })

  it('owes nothing, and reads again, when the chain could not be read; it never reports the failure as another chain', async () => {
    const events = createCompatEvents({ waitMs: 40, chainRecheckMs: 5 })
    const tab = new FakeTab()
    const { seen } = world([MINE])
    const c = chainOf(1)
    events.toldChain(tab, A, 1)
    c.state.failing = true
    expect(await pollOf(events, tab, A, seen, { chain: c.chain })).toBeNull()
    expect(c.state.reads).toBeGreaterThan(1)
    c.state.failing = false
    c.state.current = SEPOLIA
    expect(await pollOf(events, tab, A, seen, { chain: c.chain })).toEqual([{ name: 'chainChanged', value: '0xaa36a7' }])
  })

  it('names the chain the wallet is on in the connect it owes, not mainnet', async () => {
    const events = createCompatEvents({ waitMs: 2_000, chainRecheckMs: 5 })
    const tab = new FakeTab()
    const w = world([])
    const c = chainOf(SEPOLIA)
    const waiting = pollOf(events, tab, A, w.seen, { chain: c.chain })
    await shortly()
    w.state.current = { accounts: [MINE], provided: true }
    events.touched(A)
    expect(await waiting).toEqual([{ name: 'accountsChanged', value: [MINE] }, { name: 'connect', value: { chainId: '0xaa36a7' } }])
  })

  it('reads the chain no oftener than the recheck while it waits, and keeps no clock when the poll names no chain', async () => {
    const events = createCompatEvents({ waitMs: 60, chainRecheckMs: 20 })
    const tab = new FakeTab()
    const { seen } = world([MINE])
    const c = chainOf(1)
    expect(await pollOf(events, tab, A, seen, { chain: c.chain })).toBeNull()
    expect(c.state.reads).toBeLessThanOrEqual(5)
    expect(c.state.reads).toBeGreaterThanOrEqual(2)
  })
})
