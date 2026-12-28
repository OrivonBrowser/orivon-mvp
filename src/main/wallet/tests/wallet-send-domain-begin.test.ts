// Starting a send from the wallet page: it pays what main kept of the lookup, holds the send in the book from before the payment starts until its payment ends in any way, and ends
// a send the person has not yet paid when the lookup it came from runs out.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InternalCaller } from '../../pages/internal-ipc.js'
import type { StandardRouter } from '../../standards/standard-router.js'
import { ownSendPayer } from '../own-send-origin.js'
import { createSendBook, OWN_SEND_ORIGIN } from '../send-book.js'
import type { SendBook, SendEntry } from '../send-book.js'
import { LOOKUP_EXPIRED_WORDS } from '../send-begin.js'
import type { OwnSendBegan, OwnSendCall, OwnSendEnd, OwnSends, OwnSendStatus } from '../send-door.js'
import { createSendLookups, RECHECK_CHANGED_WORDS, RECHECK_UNREAD_WORDS, SEND_HELD_LIMIT, SEND_HELD_MS } from '../send-lookups.js'
import { createSendStats } from '../send-stats.js'
import { walletDomain } from '../wallet-domain.js'
import type { WalletHost } from '../wallet-domain.js'
import { DECLARED, judgeRecipient } from './send-asset-rows.js'


const ACCOUNT = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const BTC_ACCOUNT = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const tab = (): InternalCaller => ({ page: 'wallet', contents: {} as never })
const never = new AbortController().signal

/** The signature request the payment of a send of `value` wei to `to` asks for. */
function deferred<T> (): { promise: Promise<T>, resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((res) => { resolve = res })
  return { promise, resolve }
}

function rig (options: { door?: boolean, book?: boolean } = {}) {
  const clock = { now: 1_000 }
  const state = {
    answer: { recipient: ACCOUNT as string | null, provenance: { by: 'Fixture names', proven: false } },
    status: { status: 'asking' } as OwnSendStatus,
    left: false,
    begin: undefined as undefined | ((call: OwnSendCall) => Promise<OwnSendBegan>),
    testNetworks: false,
    chain: 1 as number | null,
    asked: 0,
    expired: [] as string[]
  }
  const callInternal = (async () => { state.asked += 1; return await Promise.resolve(state.answer) }) as unknown as StandardRouter['callInternal']
  const stats = createSendStats()
  const lookups = createSendLookups({ callInternal, recipient: judgeRecipient, now: () => clock.now, counts: stats, noteProblem: () => undefined, log: () => {} })
  const book: SendBook = createSendBook()
  const held: SendEntry[] = []
  const realHold = book.hold.bind(book)
  const spied: SendBook = { ...book, hold: (entry) => { held.push(entry); return realHold(entry) } }
  const calls: OwnSendCall[] = []
  const ending = deferred<OwnSendEnd>()
  const clicks = { taken: 0, givenBack: 0, chainReadsWhenTaken: -1 }
  let chainReads = 0
  const door: OwnSends = {
    takeClick: () => {
      clicks.taken += 1
      clicks.chainReadsWhenTaken = chainReads
      return { fresh: true, giveBack: () => { clicks.givenBack += 1 } }
    },
    begin: async (call) => {
      calls.push(call)
      // What the book held when the door was asked: a send is held before its payment can ask for a signature.
      if (state.begin !== undefined) return await state.begin(call)
      // The door takes a send that is still being asked down and says so; one the person has paid is left to go on.
      return { ok: true, id: `pay_${calls.length}`, ended: ending.promise, expire: (words: string) => { state.expired.push(words); return state.status.status === 'asking' }, left: () => state.left }
    },
    status: async () => await Promise.resolve(state.status),
    ethereumChain: async () => { chainReads += 1; return await Promise.resolve(state.chain) }
  }
  const gone: Array<() => void> = []
  const lines: string[] = []
  const host: WalletHost = {
    privateSession: false, vault: () => undefined,
     ask: async () => await Promise.resolve({ response: 0, checkboxChecked: false }),
    
    send: {
      assets: () => DECLARED,
      testNetworks: () => state.testNetworks,
      ethereumChain: async () => await Promise.resolve(state.chain),
      from: async () => await Promise.resolve(undefined),
      lookups,
      book: () => options.book === false ? undefined : spied,
      door: () => options.door === false ? undefined : door,
      now: () => clock.now,
      counts: stats,
      log: (line) => { lines.push(line) },
      pageGone: (_contents, then) => { gone.push(then) }
    }
  }
  const domain = walletDomain(host)
  const page = tab()
  const send = async (command: unknown, from: InternalCaller = page): Promise<any> => await domain.handle(command, from)
  const lookup = async (text = 'shop.fixturens', asset = 'ETH', from: InternalCaller = page): Promise<string> => (await send({ type: 'send.lookup', text, asset }, from)).id
  return { send, lookup, state, clock, book, held, calls, ending, gone, page, lookups, stats, lines, clicks, reads: () => chainReads }
}

const begin = async (r: ReturnType<typeof rig>, over: Record<string, unknown> = {}, id?: string): Promise<any> =>
  await r.send({ type: 'send.begin', id: id ?? await r.lookup(), asset: 'ETH', amount: '0.5', ...over })

/** What a transaction of `0.5` ETH to the account reads as, for `book.find`. */
const holds = (r: ReturnType<typeof rig>, entry: SendEntry): boolean => r.book.holds(entry)

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('send.begin', () => {
  it('takes the person\'s click before the network is read, and hands it to the door', async () => {
    const r = rig()
    const id = await r.lookup()
    const before = r.clicks.taken
    const read = r.reads()
    await begin(r, {}, id)
    expect(r.clicks.chainReadsWhenTaken).toBe(read)
    expect(r.clicks.taken).toBe(before + 1)
    expect(r.calls[0]?.click?.fresh).toBe(true)
    expect(r.clicks.givenBack).toBe(0)
  })

  it('gives the click back when the door is never asked', async () => {
    const r = rig()
    await begin(r, {}, 'no-such-lookup')
    await begin(r, { asset: 'NONE' }, await r.lookup())
    expect(r.calls).toEqual([])
    expect(r.clicks).toMatchObject({ taken: 2, givenBack: 2 })
  })

  it('pays main\'s held answer: the door is given the account main read, the amount and the facts of the name, and answers the id of the payment', async () => {
    const r = rig()
    const answer = await begin(r)
    expect(answer).toEqual({ sendId: 'pay_1' })
    const [call] = r.calls
    expect(call).toMatchObject({ amount: '0.5', account: ACCOUNT, asset: { id: 'ETH' } })
    expect(call?.facts.rows.map((row) => row.label)).toEqual(['Paid to', 'Account', 'Answered by', 'Proof'])
    expect(call?.facts.rows.find((row) => row.label === 'Account')?.value).toBe(ACCOUNT)
    expect(call?.facts.cautions).toHaveLength(1)
  })

  it('refuses a send in an asset the browser\'s Ethereum is not on, and starts one in an asset it is on', async () => {
    const r = rig()
    r.state.testNetworks = true
    expect(await begin(r, { asset: 'ETH@sepolia' }, await r.lookup())).toEqual({ ok: false, reason: 'invalid-request' })
    expect(r.calls).toHaveLength(0)
    r.state.chain = 11_155_111
    const sepolia = await r.lookup('shop.fixturens', 'ETH@sepolia')
    expect(await begin(r, { asset: 'ETH@sepolia' }, sepolia)).toEqual({ sendId: 'pay_1' })
    expect(r.calls[0]).toMatchObject({ asset: { id: 'ETH@sepolia' } })
  })

  it('shows a typed address as that above the account, with no answerer, no proof and no caution', async () => {
    const r = rig()
    await begin(r, {}, await r.lookup(ACCOUNT.toLowerCase()))
    expect(r.calls[0]?.facts).toEqual({ rows: [{ label: 'Paid to', value: 'An address you typed' }, { label: 'Account', value: ACCOUNT }], cautions: [], token: expect.any(String) })
  })

  it('holds the entry, with its account in the coin\'s own spelling, before the door is called', async () => {
    const r = rig()
    r.state.answer = { recipient: ACCOUNT.toLowerCase(), provenance: { by: 'Fixture names', proven: true } }
    const seen: boolean[] = []
    r.state.begin = async (call) => { seen.push(r.held.length === 1 && r.held[0]?.account === ACCOUNT && holds(r, r.held[0])); return { ok: true, id: 'pay_9', ended: r.ending.promise, expire: () => false, left: () => false } }
    await begin(r)
    expect(seen).toEqual([true])
    expect(r.held[0]).toMatchObject({ kind: 'name', account: ACCOUNT, amount: 500_000_000_000_000_000n, asset: { kind: 'ether', chainId: 1 } })
  })

  it('holds a typed address as a typed entry and a name as a name entry with its recheck', async () => {
    const r = rig()
    await begin(r, {}, await r.lookup(ACCOUNT))
    expect(r.held[0]?.kind).toBe('typed')
    const named = rig()
    await begin(named)
    expect(named.held[0]?.kind).toBe('name')
  })

  it.each([
    ['an id main never issued', { id: 'nope' }],
    ['an asset of another coin than the lookup was made for', { asset: 'BTC' }]
  ])('refuses %s as stale and holds and starts nothing', async (_what, over) => {
    const r = rig()
    expect(await begin(r, over)).toEqual({ refused: 'stale' })
    expect(r.held).toEqual([])
    expect(r.calls).toEqual([])
  })

  it('refuses a lookup of another page as stale', async () => {
    const r = rig()
    const id = await r.lookup()
    expect(await begin(r, {}, id).then(() => r.send({ type: 'send.begin', id, asset: 'ETH', amount: '1' }, tab()))).toEqual({ refused: 'stale' })
  })

  it('refuses a lookup that expired as stale', async () => {
    const r = rig()
    const id = await r.lookup()
    r.clock.now += SEND_HELD_MS
    expect(await begin(r, {}, id)).toEqual({ refused: 'stale' })
    expect(r.held).toEqual([])
  })

  it.each([
    ['an amount that is no number', { amount: 'lots' }],
    ['a zero amount', { amount: '0' }],
    ['an amount with more places than the asset has', { amount: '0.0000000000000000001' }],
    ['an amount that is no string', { amount: 5 }],
    ['an id that is no string', { id: 5 }],
    ['an asset the form does not offer', { asset: 'DOGE' }],
    ['an amount of a thousand characters', { amount: '1'.repeat(1000) }]
  ])('refuses %s as an invalid request, holding nothing', async (_what, over) => {
    const r = rig()
    const answer = await begin(r, over)
    expect(answer.ok === false || answer.refused !== undefined).toBe(true)
    expect(r.held).toEqual([])
    expect(r.calls).toEqual([])
  })

  it('refuses a send while the book or the door is not there, holding nothing', async () => {
    for (const options of [{ book: false }, { door: false }]) {
      const r = rig(options)
      expect(await begin(r)).toEqual({ refused: 'unavailable' })
      expect(r.held).toEqual([])
    }
  })

  it('refuses `busy` for an account another send holds, and lets the first one go on', async () => {
    const r = rig()
    expect(await begin(r)).toEqual({ sendId: 'pay_1' })
    expect(await begin(r)).toEqual({ refused: 'busy' })
    expect(holds(r, r.held[0] as SendEntry)).toBe(true)
  })

  it('releases the hold when the door refuses the send, and answers the door\'s reason', async () => {
    const r = rig()
    r.state.begin = async () => await Promise.resolve({ ok: false, reason: 'busy' })
    expect(await begin(r)).toEqual({ refused: 'busy' })
    expect(holds(r, r.held[0] as SendEntry)).toBe(false)
  })

  it('releases the hold when the door throws', async () => {
    const r = rig()
    r.state.begin = async () => await Promise.reject(new Error('boom'))
    expect(await begin(r)).toEqual({ refused: 'unavailable' })
    expect(holds(r, r.held[0] as SendEntry)).toBe(false)
  })

  it('pays a Bitcoin address through the same path, an account in lower case', async () => {
    const r = rig()
    r.state.answer = { recipient: BTC_ACCOUNT.toUpperCase(), provenance: { by: 'Fixture names', proven: false } }
    const id = await r.lookup('shop.fixturens', 'BTC')
    expect(await begin(r, { asset: 'BTC', amount: '0.001' }, id)).toMatchObject({ sendId: expect.any(String) })
    expect(r.held[0]).toMatchObject({ account: BTC_ACCOUNT, asset: { kind: 'bitcoin' }, amount: 100_000n })
  })
})

describe('the end of a send releases its hold', () => {
  const ends: Array<[string, OwnSendEnd]> = [['paid', { status: 'paid', txid: '0xabc' }], ['denied', { status: 'denied' }], ['failed', { status: 'failed' }]]
  it.each(ends)('when the door says it ended %s', async (_word, end) => {
    const r = rig()
    await begin(r)
    expect(holds(r, r.held[0] as SendEntry)).toBe(true)
    r.ending.resolve(end)
    await vi.advanceTimersByTimeAsync(0)
    expect(holds(r, r.held[0] as SendEntry)).toBe(false)
  })

  it('not when the key signed once: a payment that is tried again after its executor failed is signed under the same entry', async () => {
    const r = rig()
    await begin(r)
    const entry = r.held[0] as SendEntry
    r.state.status = { status: 'paying' }
    await vi.advanceTimersByTimeAsync(60_000)
    expect(holds(r, entry)).toBe(true)
    expect('signed' in entry).toBe(false)
  })

  it('when the page that made it is gone: the sheet still asking is taken down, and the entry is let go with the payment that ends', async () => {
    const r = rig()
    await begin(r)
    expect(r.calls[0]?.ends.aborted).toBe(false)
    for (const then of r.gone) then()
    expect(r.calls[0]?.ends.aborted).toBe(true)
    r.ending.resolve({ status: 'denied' })
    await vi.advanceTimersByTimeAsync(0)
    expect(holds(r, r.held[0] as SendEntry)).toBe(false)
  })

  it('not while the person\'s payment goes on after its page is gone: it is signed under the entry it began with', async () => {
    const r = rig()
    await begin(r)
    r.state.status = { status: 'paying' }
    for (const then of r.gone) then()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(holds(r, r.held[0] as SendEntry)).toBe(true)
    r.ending.resolve({ status: 'paid', txid: '0xabc' })
    await vi.advanceTimersByTimeAsync(0)
    expect(holds(r, r.held[0] as SendEntry)).toBe(false)
  })

  it('and lets the same account be paid again once it has ended', async () => {
    const r = rig()
    await begin(r)
    r.ending.resolve({ status: 'paid', txid: '0xabc' })
    await vi.advanceTimersByTimeAsync(0)
    expect(await begin(r)).toMatchObject({ sendId: expect.any(String) })
  })
})

describe('the lookup running out', () => {
  it('ends a send the person has not paid, with the words that say why: the door is told, and the page reads `expired`', async () => {
    const r = rig()
    const { sendId } = await begin(r)
    await vi.advanceTimersByTimeAsync(SEND_HELD_MS - 1)
    expect(r.state.expired).toEqual([])
    r.clock.now += SEND_HELD_MS - 1
    await vi.advanceTimersByTimeAsync(1)
    expect(r.state.expired).toEqual([LOOKUP_EXPIRED_WORDS])
    expect(LOOKUP_EXPIRED_WORDS).toMatch(/looked up too long ago: look it up again/)
    expect(await r.send({ type: 'send.status', sendId })).toEqual({ status: 'expired' })
  })

  it('lets the entry go with the payment the door ends, not before', async () => {
    const r = rig()
    await begin(r)
    const entry = r.held[0] as SendEntry
    r.clock.now += SEND_HELD_MS
    await vi.advanceTimersByTimeAsync(SEND_HELD_MS)
    expect(holds(r, entry)).toBe(true)
    r.ending.resolve({ status: 'denied' })
    await vi.advanceTimersByTimeAsync(0)
    expect(holds(r, entry)).toBe(false)
  })

  it('counts from the lookup, not from the send: a lookup read five minutes ago gives the send five', async () => {
    const r = rig()
    const id = await r.lookup()
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    r.clock.now += 5 * 60_000
    await begin(r, {}, id)
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1)
    expect(r.state.expired).toEqual([])
    r.clock.now += 5 * 60_000
    await vi.advanceTimersByTimeAsync(1)
    expect(r.state.expired).toHaveLength(1)
  })

  it('does not end a send the person pressed Pay on: its entry stays, it is not called expired, and the key signs under it after the ten minutes', async () => {
    const r = rig()
    const { sendId } = await begin(r)
    const entry = r.held[0] as Extract<SendEntry, { kind: 'name' }>
    r.state.status = { status: 'paying' }
    r.clock.now += SEND_HELD_MS
    await vi.advanceTimersByTimeAsync(SEND_HELD_MS)
    expect(holds(r, entry)).toBe(true)
    expect(await r.send({ type: 'send.status', sendId })).toEqual({ status: 'paying' })
    // The name is read again right before the key is used, however long ago it was looked up.
    expect(await entry.recheck(never)).toBeUndefined()
    r.ending.resolve({ status: 'paid', txid: '0xabc' })
    await vi.advanceTimersByTimeAsync(0)
    expect(holds(r, entry)).toBe(false)
    expect(await r.send({ type: 'send.status', sendId })).toEqual({ status: 'paid', txid: '0xabc' })
  })

  it('holds a typed address no longer than its lookup either, while it is only asked', async () => {
    const r = rig()
    await begin(r, {}, await r.lookup(ACCOUNT))
    r.clock.now += SEND_HELD_MS
    await vi.advanceTimersByTimeAsync(SEND_HELD_MS)
    expect(r.state.expired).toEqual([LOOKUP_EXPIRED_WORDS])
  })
})

describe('what ties an entry to its payment', () => {
  it('gives each send its own token, in the facts the door is given and in the entry the book holds', async () => {
    const r = rig()
    await begin(r)
    const other = '0x2222222222222222222222222222222222222222'
    r.state.answer = { recipient: other, provenance: { by: 'Fixture names', proven: false } }
    await begin(r, {}, await r.lookup('other.fixturens'))
    const [first, second] = r.calls
    expect(first?.facts.token).toEqual(expect.any(String))
    expect(first?.facts.token).not.toBe('')
    expect(second?.facts.token).not.toBe(first?.facts.token)
    expect(r.held[0]).toMatchObject({ token: first?.facts.token })
    expect(r.held[1]).toMatchObject({ token: second?.facts.token })
  })

  it('finds the entry for the payer of its own payment alone', async () => {
    const r = rig()
    await begin(r, {}, await r.lookup(ACCOUNT))
    const token = r.calls[0]?.facts.token as string
    const found = r.book.find(ownSendPayer(token), 'ETH_0_1')
    expect(found).toBe(r.held[0])
    expect(r.book.find(OWN_SEND_ORIGIN, 'ETH_0_1')).toBeUndefined()
  })
})

describe('how every send ends is counted for the report and told in the log', () => {
  const sendCounts = (r: ReturnType<typeof rig>) => Object.fromEntries(Object.entries(r.stats.read()).filter(([key, value]) => key.startsWith('send') && value > 0))
  const told = (r: ReturnType<typeof rig>) => r.lines.filter((line) => line.startsWith('[wallet] send'))
  const ended = async (r: ReturnType<typeof rig>, end: OwnSendEnd) => { r.ending.resolve(end); await vi.advanceTimersByTimeAsync(0) }

  it('counts a send that started, and tells it by its number and fixed words that name no one', async () => {
    const r = rig()
    await begin(r)
    expect(r.stats.read().begun).toBe(1)
    expect(told(r)).toEqual(['[wallet] send #1: started'])
  })

  it.each([
    ['paid', { status: 'paid', txid: '0xabc' }, 'sendPaid', 'ended, paid'],
    ['failed', { status: 'failed' }, 'sendFailed', 'ended, failed'],
    ['not read', { status: 'unknown' }, 'sendUnknown', 'ended, its payment could not be read'],
    ['declined', { status: 'denied' }, 'sendDeclined', 'ended, declined']
  ] as const)('counts a send whose payment ended %s once, and no other ending', async (_what, end, key, words) => {
    const r = rig()
    await begin(r)
    await ended(r, end)
    expect(sendCounts(r)).toEqual({ [key]: 1 })
    expect(told(r)).toEqual(['[wallet] send #1: started', `[wallet] send #1: ${words}`])
  })

  it('counts a sheet closed because the tab went to another page apart from one the person declined', async () => {
    const r = rig()
    await begin(r)
    r.state.left = true
    await ended(r, { status: 'denied' })
    expect(sendCounts(r)).toEqual({ sendNavigated: 1 })
    expect(told(r)[1]).toBe('[wallet] send #1: ended, the tab went to another page')
  })

  it('counts the wallet page closing while a send went, and the send it takes down is a send of a closed page', async () => {
    const r = rig()
    await begin(r)
    for (const then of r.gone) then()
    expect(told(r)).toContain('[wallet] send #1: the wallet page was closed while it went')
    await ended(r, { status: 'denied' })
    expect(sendCounts(r)).toEqual({ sendPageGone: 1 })
  })

  it('counts a send paid after its page was closed as paid', async () => {
    const r = rig()
    await begin(r)
    r.state.status = { status: 'paying' }
    for (const then of r.gone) then()
    await ended(r, { status: 'paid', txid: '0xabc' })
    expect(sendCounts(r)).toEqual({ sendPaid: 1 })
  })

  it('counts a send the lookup ran out for, and one the name read again stopped, as the wallet stopped them', async () => {
    const expired = rig()
    await begin(expired)
    expired.clock.now += SEND_HELD_MS
    await vi.advanceTimersByTimeAsync(SEND_HELD_MS)
    await ended(expired, { status: 'denied' })
    expect(sendCounts(expired)).toEqual({ sendExpired: 1 })
    expect(told(expired)).toContain('[wallet] send #1: ended, the lookup ran out before it was paid')
    const changed = rig()
    await begin(changed)
    changed.state.answer = { recipient: '0x2222222222222222222222222222222222222222', provenance: { by: 'Fixture names', proven: false } }
    await (changed.held[0] as Extract<SendEntry, { kind: 'name' }>).recheck(never)
    await ended(changed, { status: 'denied' })
    expect(sendCounts(changed)).toEqual({ sendChanged: 1 })
    const unread = rig()
    await begin(unread)
    unread.state.answer = null as never
    await (unread.held[0] as Extract<SendEntry, { kind: 'name' }>).recheck(never)
    await ended(unread, { status: 'denied' })
    expect(sendCounts(unread)).toEqual({ sendUnread: 1 })
  })

  it.each([
    ['a lookup main never issued', { id: 'nope' }, 'sendStale', '[wallet] send: not started, stale'],
    ['an amount that is no payment', { amount: 'lots' }, 'sendInvalid', '[wallet] send #1: not started, invalid']
  ] as const)('counts a send refused for %s and starts nothing', async (_what, over, key, line) => {
    const r = rig()
    await begin(r, over)
    expect(sendCounts(r)).toEqual({ [key]: 1 })
    expect(r.stats.read().begun).toBe(0)
    expect(told(r)).toEqual([line])
  })

  it('counts a send refused for the account another send holds, a door that is not there, and a door that refused', async () => {
    const busy = rig()
    await begin(busy)
    await begin(busy)
    expect(sendCounts(busy)).toEqual({ sendBusy: 1 })
    expect(told(busy)).toEqual(['[wallet] send #1: started', '[wallet] send #2: not started, busy'])
    const away = rig({ door: false })
    await begin(away)
    expect(sendCounts(away)).toEqual({ sendUnavailable: 1 })
    const noClick = rig()
    noClick.state.begin = async () => await Promise.resolve({ ok: false, reason: 'denied' })
    await begin(noClick)
    expect(sendCounts(noClick)).toEqual({ sendRefused: 1 })
    expect(told(noClick)).toEqual(['[wallet] send #1: not started, refused (no click seen, or the tab is not the wallet page)'])
    const unavailable = rig()
    unavailable.state.begin = async () => await Promise.reject(new Error('boom'))
    await begin(unavailable)
    expect(sendCounts(unavailable)).toEqual({ sendUnavailable: 1 })
  })

  it('counts a send the gate closed before its sheet was shown apart from a click not seen, in words of its own, and answers the page as it answers a click not seen', async () => {
    const r = rig()
    r.state.begin = async () => await Promise.resolve({ ok: false, reason: 'closed' })
    expect(await begin(r)).toEqual({ refused: 'denied' })
    expect(sendCounts(r)).toEqual({ sendClosed: 1 })
    expect(told(r)).toEqual(['[wallet] send #1: not started, closed before its sheet was shown (the tab left the wallet page, or the page was closed)'])
  })

  it('names a send by the number of its lookup, the one the lookup\'s own lines carry, so that the lines of a send read as one thread', async () => {
    const r = rig()
    await r.lookup('first.fixturens')
    const id = await r.lookup()
    await begin(r, {}, id)
    expect(told(r)).toEqual(['[wallet] send #2: started'])
  })

  it('names no name, account, amount or answerer in a line, and numbers the sends one after another', async () => {
    const r = rig()
    await begin(r)
    r.ending.resolve({ status: 'paid', txid: '0xabc' })
    await vi.advanceTimersByTimeAsync(0)
    await begin(r)
    const lines = told(r).join('\n')
    expect(lines).toMatch(/send #1: started/)
    expect(lines).toMatch(/send #2: started/)
    for (const secret of ['shop.fixturens', ACCOUNT, '0.5', 'Fixture names', '0xabc']) expect(lines).not.toContain(secret)
  })
})

describe('the lookup a send was made from', () => {
  it('is never pushed out by newer lookups of the page: the name is still read again right before the key is used', async () => {
    const r = rig()
    await begin(r)
    const entry = r.held[0] as Extract<SendEntry, { kind: 'name' }>
    for (let at = 0; at < SEND_HELD_LIMIT + 3; at += 1) await r.lookup(`n${String(at)}.fixturens`)
    expect(await entry.recheck(never)).toBeUndefined()
  })

  it('is let go when the send ends, and the newer lookups of the page then push it out as any other', async () => {
    const r = rig()
    const id = await r.lookup()
    await begin(r, {}, id)
    r.ending.resolve({ status: 'denied' })
    await vi.advanceTimersByTimeAsync(0)
    for (let at = 0; at < SEND_HELD_LIMIT; at += 1) await r.lookup(`n${String(at)}.fixturens`)
    expect(r.lookups.held(r.page.contents, id)).toBeUndefined()
  })
})

describe('the recheck of a name', () => {
  const named = async (r: ReturnType<typeof rig>) => {
    const { sendId } = await begin(r)
    return { sendId, entry: r.held[0] as Extract<SendEntry, { kind: 'name' }> }
  }

  it('lets the send go on when the name still answers as it did', async () => {
    const r = rig()
    const { entry } = await named(r)
    expect(await entry.recheck(never)).toBeUndefined()
  })

  it('stops the send with words when the account changed, and the page reads `changed`', async () => {
    const r = rig()
    const { sendId, entry } = await named(r)
    r.state.answer = { recipient: '0x2222222222222222222222222222222222222222', provenance: { by: 'Fixture names', proven: false } }
    expect(await entry.recheck(never)).toBe(RECHECK_CHANGED_WORDS)
    expect(await r.send({ type: 'send.status', sendId })).toEqual({ status: 'changed' })
  })

  it('stops the send with words when the name could not be read again, and the page reads `unread`', async () => {
    const r = rig()
    const { sendId, entry } = await named(r)
    r.state.answer = null as never
    expect(await entry.recheck(never)).toBe(RECHECK_UNREAD_WORDS)
    expect(await r.send({ type: 'send.status', sendId })).toEqual({ status: 'unread' })
  })
})

describe('send.status', () => {
  it('answers where the payment is: asking, paying, then paid with its transaction, denied or failed', async () => {
    const r = rig()
    const { sendId } = await begin(r)
    expect(await r.send({ type: 'send.status', sendId })).toEqual({ status: 'asking' })
    r.state.status = { status: 'paying' }
    expect(await r.send({ type: 'send.status', sendId })).toEqual({ status: 'paying' })
    r.ending.resolve({ status: 'paid', txid: '0xabc' })
    await vi.advanceTimersByTimeAsync(0)
    expect(await r.send({ type: 'send.status', sendId })).toEqual({ status: 'paid', txid: '0xabc' })
  })

  it.each(['denied', 'failed'] as const)('answers %s once the payment ended so', async (status) => {
    const r = rig()
    const { sendId } = await begin(r)
    r.ending.resolve({ status })
    await vi.advanceTimersByTimeAsync(0)
    expect(await r.send({ type: 'send.status', sendId })).toEqual({ status })
  })

  it('answers one and the same for an id nobody issued and for the id of another page', async () => {
    const r = rig()
    const { sendId } = await begin(r)
    expect(await r.send({ type: 'send.status', sendId: 'pay_unknown' })).toEqual({ status: 'denied' })
    expect(await r.send({ type: 'send.status', sendId }, tab())).toEqual({ status: 'denied' })
  })

  it('refuses a status request with no id as invalid', async () => {
    const r = rig()
    expect(await r.send({ type: 'send.status' })).toEqual({ ok: false, reason: 'invalid-request' })
  })
})

describe('the wallet page\'s own origin', () => {
  it('is the origin the book finds an entry for', () => {
    expect(OWN_SEND_ORIGIN).toBe('orivon://wallet')
  })
})
