// Starting a send from the wallet page: it pays what main kept of the lookup, holds the send in the book from before the payment starts until its payment ends in any way, and ends
// a send the person has not yet paid when the lookup it came from runs out.
import { hexToBytes } from '@noble/hashes/utils.js'
import { serializeTransaction } from 'viem'
import type { TransactionSerializable } from 'viem'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SignRequest } from '../../../wallet/account.js'
import { ethPayload } from '../../../wallet/sign-payloads/eth.js'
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
import { make } from './keystore-support.js'

const ACCOUNT = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const BTC_ACCOUNT = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const tab = (): InternalCaller => ({ page: 'wallet', contents: {} as never })
const never = new AbortController().signal

/** The signature request the payment of a send of `value` wei to `to` asks for. */
const ethRequest = (to: string, value: bigint): SignRequest => ({
  scheme: 'secp256k1-ecdsa', path: "m/44'/60'/0'/0/0", payloadType: 'eth-transaction', context: {},
  payload: ethPayload('eth-transaction', hexToBytes(serializeTransaction({ chainId: 1, type: 'eip1559', nonce: 7, gas: 21_000n, maxFeePerGas: 3_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n, to, value } as TransactionSerializable).slice(2)))
})

function deferred<T> (): { promise: Promise<T>, resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((res) => { resolve = res })
  return { promise, resolve }
}

function rig (options: { door?: boolean, book?: boolean } = {}) {
  const made = make({})
  const clock = { now: 1_000 }
  const state = {
    answer: { recipient: ACCOUNT as string | null, provenance: { by: 'Fixture names', proven: false } },
    status: { status: 'asking' } as OwnSendStatus,
    begin: undefined as undefined | ((call: OwnSendCall) => Promise<OwnSendBegan>),
    asked: 0,
    expired: [] as string[]
  }
  const callInternal = (async () => { state.asked += 1; return await Promise.resolve(state.answer) }) as unknown as StandardRouter['callInternal']
  const lookups = createSendLookups({ callInternal, answererOf: () => 'installed', now: () => clock.now, counts: createSendStats(), noteProblem: () => undefined, log: () => {} })
  const book: SendBook = createSendBook()
  const held: SendEntry[] = []
  const realHold = book.hold.bind(book)
  const spied: SendBook = { ...book, hold: (entry) => { held.push(entry); return realHold(entry) } }
  const calls: OwnSendCall[] = []
  const ending = deferred<OwnSendEnd>()
  const door: OwnSends = {
    begin: async (call) => {
      calls.push(call)
      // What the book held when the door was asked: a send is held before its payment can ask for a signature.
      if (state.begin !== undefined) return await state.begin(call)
      // The door takes a send that is still being asked down and says so; one the person has paid is left to go on.
      return { ok: true, id: `pay_${calls.length}`, ended: ending.promise, expire: (words: string) => { state.expired.push(words); return state.status.status === 'asking' } }
    },
    status: async () => await Promise.resolve(state.status)
  }
  const gone: Array<() => void> = []
  const host: WalletHost = {
    keystore: made.keystore, privateSession: false, allowedInPrivate: () => true, vault: () => undefined,
    clipboard: { copy: async () => await Promise.resolve(true) }, ask: async () => await Promise.resolve({ response: 0, checkboxChecked: false }),
    serving: async () => [], forget: () => {}, lockSigner: () => {},
    send: {
      testNetworks: () => false,
      from: async () => await Promise.resolve(undefined),
      lookups,
      book: () => options.book === false ? undefined : spied,
      door: () => options.door === false ? undefined : door,
      now: () => clock.now,
      pageGone: (_contents, then) => { gone.push(then) }
    }
  }
  const domain = walletDomain(host)
  const page = tab()
  const send = async (command: unknown, from: InternalCaller = page): Promise<any> => await domain.handle(command, from)
  const lookup = async (text = 'shop.fixturens', asset = 'ETH', from: InternalCaller = page): Promise<string> => (await send({ type: 'send.lookup', text, asset }, from)).id
  return { send, lookup, state, clock, book, held, calls, ending, gone, page, lookups }
}

const begin = async (r: ReturnType<typeof rig>, over: Record<string, unknown> = {}, id?: string): Promise<any> =>
  await r.send({ type: 'send.begin', id: id ?? await r.lookup(), asset: 'ETH', amount: '0.5', ...over })

/** What a transaction of `0.5` ETH to the account reads as, for `book.find`. */
const holds = (r: ReturnType<typeof rig>, entry: SendEntry): boolean => r.book.holds(entry)

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('send.begin', () => {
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

  it('shows a typed address as the account alone, with no name rows and no caution', async () => {
    const r = rig()
    await begin(r, {}, await r.lookup(ACCOUNT.toLowerCase()))
    expect(r.calls[0]?.facts).toEqual({ rows: [{ label: 'Account', value: ACCOUNT }], cautions: [], token: expect.any(String) })
  })

  it('holds the entry, with its account in the coin\'s own spelling, before the door is called', async () => {
    const r = rig()
    r.state.answer = { recipient: ACCOUNT.toLowerCase(), provenance: { by: 'Fixture names', proven: true } }
    const seen: boolean[] = []
    r.state.begin = async (call) => { seen.push(r.held.length === 1 && r.held[0]?.account === ACCOUNT && holds(r, r.held[0])); return { ok: true, id: 'pay_9', ended: r.ending.promise, expire: () => false } }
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
    const request = ethRequest(ACCOUNT, 500_000_000_000_000_000n)
    expect(r.book.find(ownSendPayer(token), 'ETH_0_1', request)).toBe(r.held[0])
    expect(r.book.find(OWN_SEND_ORIGIN, 'ETH_0_1', request)).toBeUndefined()
  })
})
