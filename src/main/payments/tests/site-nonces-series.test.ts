// An EthFS series takes its nonces through the door a site's own transaction uses, so it never signs at a nonce a payment holds and a payment never signs at one of its nonces.
import { describe, expect, it, vi } from 'vitest'
import { ETHFS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { encodeUpload } from '../../../protocols/ethfs/encoding.js'
import { FakeChain } from '../../../protocols/ethfs/tests/chain.test-helpers.js'
import { planWrite, signable } from '../../../protocols/ethfs/write.js'
import type { SiteNonceRequest } from '../../wallet/site-nonces.js'
import { codeOf, ETH_ADDRESS_0, SITE } from '../../wallet/tests/wallet-fixture.js'
import { PROBE_EVERY_MS } from '../executors/nonce-ledger.js'
import { UNCONFIRMED_HOLD_MS } from '../site-nonces.js'
import { KEY, nonceOf, pass, site, waits, world } from './site-nonces-rig.js'
import type { World } from './site-nonces-rig.js'

/** A series of `files` files, two transactions each, as the EthFS node plans it. */
async function series (files: number): Promise<Array<ReturnType<typeof signable>>> {
  const chain = new FakeChain()
  const planned = []
  for (let i = 0; i < files; i++) {
    const upload = encodeUpload(new TextEncoder().encode(`file number ${String(i)}`), `site/f${String(i)}.txt`, { type: 'text/plain' })
    const plan = await planWrite(chain.reader(), { chainId: 1, filename: upload.filename, content: upload.content, metadata: upload.metadata })
    planned.push(...plan.transactions.map(signable))
  }
  return planned
}

/** The series as main asks for it, inside a call that has `deadlineMs` left, for the tab of the site. */
const ask = async (w: World, transactions: unknown, deadlineMs = 60_000): Promise<unknown> =>
  await w.fixture.router.callInternal(ETHFS_PRINCIPAL, 'ETH_0_1', 'signTransactions', [transactions], {
    parent: { caller: SITE, onBehalfOf: SITE, sender: w.tab.id, depth: 1, deadlineAt: Date.now() + deadlineMs }
  })

/** How the EthFS node tells the door each send ended. */
const sent = (w: World, raw: unknown, outcome: 'sent' | 'not-sent' | 'unknown'): void => { w.door.sent(ETH_ADDRESS_0, raw as Uint8Array, outcome) }

describe('a series among the payments of its address', () => {
  it('waits for a payment that holds a nonce and ends with the limit, with no sheet and nothing signed', async () => {
    const w = await world(7)
    w.inFlight(7)
    w.fixture.auto.answer = 'confirm'
    const began = Date.now()
    expect(await codeOf(ask(w, await series(2), 800))).toBe('limit')
    expect(Date.now() - began).toBeLessThan(780)
    expect(w.fixture.sheets).toHaveLength(0)
    expect(w.fixture.operate).not.toHaveBeenCalled()
    expect(w.ledger.heldAt(KEY, 8)).toBe(false)
  })

  it('goes on once the payment is in a block, and signs from the nonce after it', async () => {
    const w = await world(7)
    w.inFlight(7)
    w.fixture.auto.answer = 'confirm'
    const signing = ask(w, await series(1), 5_000)
    expect(await waits(signing)).toBe(true)
    w.node.count = 8
    w.ledger.unhold(KEY, 7)
    expect(((await signing) as Uint8Array[]).map(nonceOf)).toEqual([8, 9])
  })

  it('signs every member at the nonce it holds, the first after the payments and the rest in a row', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raws = await ask(w, await series(2)) as Uint8Array[]
    expect(raws.map(nonceOf)).toEqual([7, 8, 9, 10])
    expect(w.seen.claims).toBe(4)
    expect(w.seen.signed).toBe(4)
    for (const nonce of [7, 8, 9, 10]) expect(w.ledger.heldAt(KEY, nonce)).toBe(true)
  })

  it('makes a payment wait once it is signed, until the sends are told, and the payment then signs after the series', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raws = await ask(w, await series(2)) as Uint8Array[]
    let floor: number | undefined
    const paying = w.payment().then((value) => { floor = value })
    expect(await waits(paying)).toBe(true)
    // Signed and nothing sent for longer than the grace of a transaction sent at once: the series still has bytes to send, so the address stays held.
    await pass(w, UNCONFIRMED_HOLD_MS + PROBE_EVERY_MS)
    expect(floor).toBeUndefined()
    for (const raw of raws) { sent(w, raw, 'sent'); w.pool(raw) }
    await paying
    expect(floor).toBe(11)
  })

  it('leaves nothing held or taken when the person rejects it, when the sheet closes, and when a member is refused', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'reject'
    expect(await codeOf(ask(w, await series(2)))).toBe('denied')
    w.fixture.auto.answer = 'cancelled'
    expect(await codeOf(ask(w, await series(2)))).toBe('closed')
    w.fixture.auto.answer = 'confirm'
    const planned = await series(1)
    expect(await codeOf(ask(w, planned.map((tx, i) => i === 1 ? { ...tx, chainId: 11155111 } : tx)))).toBe('invalid')
    expect(w.seen.claims).toBeGreaterThanOrEqual(6)
    expect(w.seen.unsigned).toBe(w.seen.claims)
    expect(w.ledger.holdsOf(KEY)).toEqual([])
    expect(w.ledger.floorOf(KEY)).toBe(0)
    expect(await w.payment()).toBe(7)
  })

  it('gives every nonce back when the page leaves while the key is still being used, and the floor stays', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const gone = new AbortController()
    w.fixture.operate.mockRestore()
    const { account } = w.fixture
    const original = account.accountOperate.bind(account)
    let used = 0
    const spy = vi.spyOn(account, 'accountOperate').mockImplementation(async (...args) => {
      const answer = await original(...args)
      used += 1
      if (used === 2) gone.abort()
      return answer
    })
    const planned = await series(2)
    const code = await codeOf(w.fixture.router.callInternal(ETHFS_PRINCIPAL, 'ETH_0_1', 'signTransactions', [planned], {
      parent: { caller: SITE, onBehalfOf: SITE, sender: w.tab.id, depth: 1, deadlineAt: Date.now() + 60_000 },
      signal: gone.signal
    }))
    spy.mockRestore()
    expect(code).toBe('closed')
    await vi.waitFor(() => { expect(w.seen.unsigned).toBe(4) })
    expect(w.seen.claims).toBe(4)
    expect(w.ledger.holdsOf(KEY)).toEqual([])
    expect(w.ledger.floorOf(KEY)).toBe(0)
  })
})

describe('the sends of a series, told to the door one by one', () => {
  it('leaves the floor at the first member that was not sent, and a payment signs there', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raws = await ask(w, await series(2)) as Uint8Array[]
    sent(w, raws[0], 'sent')
    w.pool(raws[0])
    sent(w, raws[1], 'sent')
    w.pool(raws[1])
    sent(w, raws[2], 'not-sent')
    sent(w, raws[3], 'not-sent')
    expect(w.ledger.floorOf(KEY)).toBe(9)
    expect(w.ledger.heldAt(KEY, 9)).toBe(false)
    expect(w.ledger.heldAt(KEY, 10)).toBe(false)
    expect(await w.payment()).toBe(9)
  })

  it('keeps a member whose send ended with no answer held until a block has it or the node does not know it, and takes nothing for it', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raws = await ask(w, await series(1)) as Uint8Array[]
    sent(w, raws[0], 'sent')
    w.pool(raws[0])
    sent(w, raws[1], 'unknown')
    expect(w.ledger.floorOf(KEY)).toBe(8)
    const paying = w.payment()
    expect(await waits(paying)).toBe(true)
    await pass(w, UNCONFIRMED_HOLD_MS + PROBE_EVERY_MS)
    expect(await paying).toBe(8)
  })

  it('keeps a member held when the node knows it, past the grace', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raws = await ask(w, await series(1)) as Uint8Array[]
    sent(w, raws[0], 'sent')
    w.pool(raws[0])
    sent(w, raws[1], 'unknown')
    w.pool(raws[1])
    const paying = w.payment()
    await pass(w, UNCONFIRMED_HOLD_MS)
    expect(await waits(paying)).toBe(true)
    w.mine(raws[1])
    await pass(w, PROBE_EVERY_MS)
    expect(await paying).toBe(9)
  })
})

describe('a site\'s own transaction beside a series', () => {
  it('waits for the series, which the wallet\'s single signTransaction asks of the same door, and ends with the limit', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    await ask(w, await series(1))
    const began = Date.now()
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 800 }))).toBe('limit')
    expect(Date.now() - began).toBeLessThan(780)
  })

  it('signs after the series once its sends are told', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raws = await ask(w, await series(1)) as Uint8Array[]
    const signing = w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 5_000 })
    expect(await waits(signing)).toBe(true)
    for (const raw of raws) { sent(w, raw, 'sent'); w.pool(raw) }
    expect(nonceOf(await signing)).toBe(9)
  })

  it('makes a series wait for a transaction of the site whose sheet is open, and end with the limit', async () => {
    const w = await world(7)
    const signing = w.send()
    await waits(signing)
    w.fixture.auto.answer = 'confirm'
    expect(await codeOf(ask(w, await series(1), 800))).toBe('limit')
    w.fixture.sheets[0]?.answer('reject')
    await signing.catch(() => undefined)
  })
})

describe('the room the door keeps for a series', () => {
  /** A claim of the series' kind for the nonce after the ones held, with the node counting 7. */
  const member = (nonce: number | undefined, signal: AbortSignal, ofSeries = true): SiteNonceRequest => ({
    chainId: 1,
    origin: SITE,
    address: ETH_ADDRESS_0,
    latest: async () => 7,
    signal,
    waiting: () => {},
    ...ofSeries ? { sendsLater: true as const } : {},
    ...nonce === undefined ? {} : { given: nonce }
  })

  it('holds a series of 256 members whole beside the transactions of the site that come after, because forgetting one would leave its nonce held by nothing', async () => {
    const w = await world(7)
    const { signal } = new AbortController()
    for (let at = 0; at < 256; at += 1) await w.door.claim(member(at === 0 ? undefined : 7 + at, signal))
    await w.door.claim(member(7 + 256, signal, false))
    // A hold the door no longer knows is another's, and a page that names its nonce waits for it: this claim answers at once only while the series is still the door's own.
    const next = await w.door.claim(member(7 + 257, AbortSignal.timeout(1_000), false))
    expect(next.nonce).toBe(7 + 257)
    for (const nonce of [7, 8, 7 + 255]) expect(w.ledger.heldAt(KEY, nonce)).toBe(true)
  })
})
