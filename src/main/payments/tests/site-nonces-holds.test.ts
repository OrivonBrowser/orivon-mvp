// The hold a site's signed transaction keeps on its address, as the chain shows it over, and what a page that names its nonce may take of an address that payments hold.
import { describe, expect, it } from 'vitest'
import { codeOf, ETH_ADDRESS_0, nextSheet, SITE } from '../../wallet/tests/wallet-fixture.js'
import { holdLeg } from '../executors/ethereum-holds.js'
import { AddressHeldError } from '../executors/executor.js'
import { HOLD_WAIT_MS, PROBE_EVERY_MS } from '../executors/nonce-ledger.js'
import { UNCONFIRMED_HOLD_MS } from '../site-nonces.js'
import { KEY, later, nonceOf, pass, site, txidOf, waits, world } from './site-nonces-rig.js'

describe('the hold of a signed transaction, asked of the chain', () => {
  it('lets go for a payment that waits, once a block has the nonce, though the hold has hours to run and no site transaction asks again', async () => {
    const w = await world(7)
    const signing = w.send()
    const sheet = await nextSheet(w.fixture)
    w.time.advance(1_000)
    let began: { readonly floor: number, readonly at: number } | undefined
    const paying = w.payment().then((floor) => { began = { floor, at: w.time.now() } })
    const t0 = w.time.now()
    await pass(w, 39_000)
    sheet.answer('confirm')
    const raw = await signing as Uint8Array
    w.pool(raw)
    await pass(w, 12_000)
    expect(began).toBeUndefined()
    w.mine(raw)
    await pass(w, 2 * PROBE_EVERY_MS)
    await paying
    expect(began?.floor).toBe(8)
    expect((began?.at ?? Infinity) - t0 + 1_000).toBeLessThan(HOLD_WAIT_MS)
  })

  it('lets the next transaction of the app go on at once when a block has the first, because nothing of it is left to wait for', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.pool(raw)
    w.mine(raw)
    const began = Date.now()
    expect(nonceOf(await w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 5_000 }))).toBe(8)
    expect(Date.now() - began).toBeLessThan(2_000)
    expect(w.doorLogs.some((line) => line.includes('a block has its nonce'))).toBe(true)
  })

  it('keeps the address held while the node knows a transaction no block has, past the grace, and ends a payment that waits for it with the words of the hold', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.pool(raw)
    const paying = w.payment().then(() => 'began', (error: unknown) => error)
    await pass(w, UNCONFIRMED_HOLD_MS + PROBE_EVERY_MS)
    expect(await waits(paying)).toBe(true)
    await pass(w, HOLD_WAIT_MS)
    expect(await paying).toBeInstanceOf(AddressHeldError)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    expect(await waits(w.payment())).toBe(true)
  })

  it('lets go when the node does not know the transaction a grace after the signature, so an app that never sent its bytes leaves no gap', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    await w.send()
    const paying = w.payment()
    await pass(w, UNCONFIRMED_HOLD_MS - PROBE_EVERY_MS)
    expect(await waits(paying)).toBe(true)
    await pass(w, 2 * PROBE_EVERY_MS)
    expect(await paying).toBe(7)
  })

  it('does not let go of a hold while the count has not passed the nonce and the node knows the transaction', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    w.pool(await w.send() as Uint8Array)
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 600 }))).toBe('limit')
  })

  it('lets go of the hold of an open sheet whose nonce a block already has, which is no longer free', async () => {
    const w = await world(7)
    const signing = w.send()
    const sheet = await nextSheet(w.fixture)
    w.node.count = 9
    w.fixture.auto.answer = 'confirm'
    expect(nonceOf(await w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 5_000 }))).toBe(9)
    sheet.answer('reject')
    expect(await codeOf(signing)).toBe('denied')
  })

  it('keeps the hold when the node does not answer, and a payment that waits ends by the longest it waits', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.pool(raw)
    w.mine(raw)
    w.node.down = true
    const paying = w.payment().then(() => 'began', (error: unknown) => error)
    await pass(w, HOLD_WAIT_MS + PROBE_EVERY_MS)
    expect(await paying).toBeInstanceOf(AddressHeldError)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
  })

  it('asks the node for the site that made the transaction, once the call that made it is over', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    await w.send()
    const paying = w.payment()
    await pass(w, UNCONFIRMED_HOLD_MS + 2 * PROBE_EVERY_MS)
    await paying
    expect(w.node.origins.length).toBeGreaterThan(0)
    expect(new Set(w.node.origins).size).toBe(1)
    expect(w.node.origins[0]).toContain(new URL(SITE).hostname)
  })

  it('names, to the payment that waits, a transaction of a site as what holds the address, and a payment of its own as what holds it when it does', async () => {
    const siteHeld = await world(7)
    siteHeld.fixture.auto.answer = 'confirm'
    siteHeld.pool(await siteHeld.send() as Uint8Array)
    await codeOf(siteHeld.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: siteHeld.tab, deadlineMs: 600 }))
    expect(siteHeld.fixture.logs.some((line) => line.includes('held by an earlier transaction of a site'))).toBe(true)

    const paid = await world(7)
    paid.fixture.auto.answer = 'confirm'
    const raw = await paid.send() as Uint8Array
    paid.pool(raw)
    paid.door.sent(ETH_ADDRESS_0, raw, 'not-sent')
    paid.inFlight(7)
    await codeOf(paid.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: paid.tab, deadlineMs: 600 }))
    expect(paid.fixture.logs.some((line) => line.includes('held by a payment'))).toBe(true)
    expect(paid.fixture.logs.some((line) => line.includes('held by an earlier transaction of a site'))).toBe(false)
  })
})

describe('the holds of a payment that a site\'s transaction never lets go of', () => {
  it('keeps a payment\'s hold on nonce 9 when a native speed-up names nonce 7 below it and a block later has 7, and says a payment holds the address', async () => {
    const w = await world(7)
    w.ledger.take(KEY, 7)
    w.ledger.take(KEY, 8)
    w.fixture.auto.answer = 'confirm'
    const speedUp = await w.fixture.call('ETH_0_1', 'signTransaction', [{ ...site, nonce: 7 }], { tab: w.tab }) as Uint8Array
    expect(nonceOf(speedUp)).toBe(7)
    w.inFlight(9)
    w.node.count = 8
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 600 }))).toBe('limit')
    expect(w.ledger.heldAt(KEY, 9)).toBe(true)
    expect(await waits(w.payment())).toBe(true)
    expect(w.fixture.logs.some((line) => line.includes('held by a payment'))).toBe(true)
    expect(w.fixture.logs.some((line) => line.includes('held by an earlier transaction of a site'))).toBe(false)
  })

  it('does not blame a site for a payment that holds a nonce a site\'s transaction held before it went', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    await w.send()
    const paying = w.payment()
    await pass(w, UNCONFIRMED_HOLD_MS + PROBE_EVERY_MS)
    expect(await paying).toBe(7)
    w.inFlight(7)
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 600 }))).toBe('limit')
    expect(w.fixture.logs.some((line) => line.includes('held by a payment'))).toBe(true)
    expect(w.fixture.logs.some((line) => line.includes('held by an earlier transaction of a site'))).toBe(false)
  })
})

describe('a nonce the page names while a payment of the address is going on or holds a nonce', () => {
  const named = (nonce: number) => ({ ...site, nonce })

  it('is not signed at the nonce a payment inside its turn has read, and the payment goes on to sign and hold it', async () => {
    const w = await world(7)
    const turn = await w.insideTurn()
    expect(turn.read.nonce).toBe(7)
    w.fixture.auto.answer = 'confirm'
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [named(7)], { tab: w.tab, deadlineMs: 800 }))).toBe('limit')
    expect(w.fixture.sheets).toHaveLength(0)
    expect(w.fixture.operate).not.toHaveBeenCalled()
    expect(await turn.signs()).toBe(7)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
  })

  it('keeps waiting when the payment has taken the nonce and holds it, and never lets go of the payment\'s hold', async () => {
    const w = await world(7)
    const turn = await w.insideTurn()
    w.fixture.auto.answer = 'confirm'
    const signing = w.fixture.call('ETH_0_1', 'signTransaction', [named(7)], { tab: w.tab, deadlineMs: 1_000 })
    await later(30)
    expect(w.fixture.sheets).toHaveLength(0)
    expect(await turn.signs()).toBe(7)
    expect(await codeOf(signing)).toBe('limit')
    expect(w.fixture.sheets).toHaveLength(0)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    expect(await waits(w.payment())).toBe(true)
  })

  it('is not signed at the nonce a payment holds, which a page that reads its count from the node names because the node does not show the payment yet', async () => {
    const w = await world(7)
    w.inFlight(7)
    w.fixture.auto.answer = 'confirm'
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [named(7)], { tab: w.tab, deadlineMs: 800 }))).toBe('limit')
    expect(w.fixture.sheets).toHaveLength(0)
    expect(w.fixture.operate).not.toHaveBeenCalled()
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    expect(w.fixture.logs.some((line) => line.includes('held by a payment'))).toBe(true)
  })

  it('is not signed at the nonce of a leg that is signed and held unsent either', async () => {
    const w = await world(7)
    w.ledger.take(KEY, 7)
    holdLeg(w.ledger, { chainId: 1, from: ETH_ADDRESS_0, nonce: 7, txid: `0x${'07'.repeat(32)}`, signedAt: w.time.now() }, w.time.now())
    w.fixture.auto.answer = 'confirm'
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [named(7)], { tab: w.tab, deadlineMs: 800 }))).toBe('limit')
    expect(w.fixture.operate).not.toHaveBeenCalled()
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
  })

  it('looks again for a payment once the node has answered the count, because one may have begun while the page waited for it', async () => {
    const w = await world(7)
    let answer: (count: number) => void = () => {}
    const slow = new Promise<number>((resolve) => { answer = resolve })
    const base = w.fixture.reply.eth
    w.fixture.reply.eth = (fn, args) => fn === 'getTransactionCount' ? slow : base(fn, args)
    w.fixture.auto.answer = 'confirm'
    const signing = w.fixture.call('ETH_0_1', 'signTransaction', [named(7)], { tab: w.tab, deadlineMs: 2_000 })
    await later(30)
    const turn = await w.insideTurn()
    answer(7)
    expect(await codeOf(signing)).toBe('limit')
    expect(w.fixture.sheets).toHaveLength(0)
    expect(await turn.signs()).toBe(7)
  })

  it('is not signed at a nonce a payment holds after the person let go of the site\'s hold on it, and the site\'s late word does not let go of the payment\'s hold', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const first = await w.send() as Uint8Array
    w.pool(first)
    w.ledger.letGo(txidOf(first))
    const turn = await w.insideTurn()
    expect(turn.read.nonce).toBe(7)
    expect(await turn.signs()).toBe(7)
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [named(7)], { tab: w.tab, deadlineMs: 800 }))).toBe('limit')
    expect(w.fixture.operate).toHaveBeenCalledTimes(1)
    w.door.sent(ETH_ADDRESS_0, first, 'not-sent')
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
  })

  it('is not signed at a nonce that a payment holds with a probe of its own after the person let go of the site\'s hold on it', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const first = await w.send() as Uint8Array
    w.pool(first)
    w.ledger.letGo(txidOf(first))
    w.ledger.take(KEY, 7)
    w.ledger.hold(KEY, 7, w.time.now() + 90_000, { txid: `0x${'7'.repeat(64)}`, settled: async () => false })
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [named(7)], { tab: w.tab, deadlineMs: 800 }))).toBe('limit')
    expect(w.fixture.operate).toHaveBeenCalledTimes(1)
  })

  it('is not signed at a nonce a payment holds once a sheet that stayed open past the grace was under it, and that sheet\'s late end does not let go of the payment\'s hold', async () => {
    const w = await world(7)
    const claim = await w.door.claim({ chainId: 1, origin: SITE, address: ETH_ADDRESS_0, latest: async () => 7, signal: new AbortController().signal, waiting: () => {} })
    w.time.advance(UNCONFIRMED_HOLD_MS + 1)
    w.inFlight(7)
    w.fixture.auto.answer = 'confirm'
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [named(7)], { tab: w.tab, deadlineMs: 800 }))).toBe('limit')
    expect(w.fixture.sheets).toHaveLength(0)
    claim.unsigned()
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
  })

  it('goes at once when only its own earlier transactions hold the address, which is a speed-up, a cancel or the next transaction of an app', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    w.pool(await w.send() as Uint8Array)
    const began = Date.now()
    expect(nonceOf(await w.fixture.call('ETH_0_1', 'signTransaction', [named(7)], { tab: w.tab, deadlineMs: 5_000 }))).toBe(7)
    expect(Date.now() - began).toBeLessThan(2_000)
  })
})

describe('the transactions a site signed at one nonce', () => {
  const fast = { ...site, nonce: 7, maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00' }

  it('keeps the hold of the first while the node knows it when a speed-up of it is rejected, so no payment is begun at its nonce', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const first = await w.send() as Uint8Array
    w.pool(first)
    w.time.advance(5_000)
    w.fixture.auto.answer = 'reject'
    expect(await codeOf(w.send(fast))).toBe('denied')
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    const paying = w.payment()
    await pass(w, 60_000)
    expect(await waits(paying)).toBe(true)
    w.node.pool.clear()
    await pass(w, 2 * PROBE_EVERY_MS)
    expect(await paying).toBe(7)
  })

  it('keeps the hold of the first while the node knows it when a speed-up of it is signed and never sent', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const first = await w.send() as Uint8Array
    w.pool(first)
    w.time.advance(5_000)
    const faster = await w.send(fast) as Uint8Array
    expect(txidOf(faster)).not.toBe(txidOf(first))
    const paying = w.payment()
    await pass(w, 100_000)
    expect(await waits(paying)).toBe(true)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    w.node.pool.clear()
    await pass(w, PROBE_EVERY_MS)
    expect(await paying).toBe(7)
  })

  it('keeps the hold of the first when its own send is told after the speed-up was signed, until the speed-up is told too', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const first = await w.send() as Uint8Array
    w.pool(first)
    const faster = await w.send(fast) as Uint8Array
    w.door.sent(ETH_ADDRESS_0, first, 'not-sent')
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    w.door.sent(ETH_ADDRESS_0, faster, 'not-sent')
    expect(w.ledger.heldAt(KEY, 7)).toBe(false)
  })

  it('holds a nonce the page names above the free one when every nonce up to it is held, and takes it when its send is told after the send of the nonce below it', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const first = await w.send() as Uint8Array
    w.pool(first)
    const swap = await w.send({ ...site, nonce: 8 }) as Uint8Array
    expect(nonceOf(swap)).toBe(8)
    w.pool(swap)
    expect(w.ledger.heldAt(KEY, 8)).toBe(true)
    w.door.sent(ETH_ADDRESS_0, first, 'sent')
    w.door.sent(ETH_ADDRESS_0, swap, 'sent')
    expect(w.ledger.heldAt(KEY, 8)).toBe(true)
    expect(w.ledger.floorOf(KEY)).toBe(9)
    expect(await w.payment()).toBe(9)
  })

  it('holds that nonce while its sheet is open, and gives it back when the person rejects it, with the first transaction still held', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    w.pool(await w.send() as Uint8Array)
    w.fixture.auto.answer = undefined
    const signing = w.send({ ...site, nonce: 8 })
    const sheet = await nextSheet(w.fixture, 1)
    expect(w.ledger.heldAt(KEY, 8)).toBe(true)
    sheet.answer('reject')
    expect(await codeOf(signing)).toBe('denied')
    expect(w.ledger.heldAt(KEY, 8)).toBe(false)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
  })

  /** An unnamed sheet holds 7 and the page names 8, which is held because 7 is; the person rejects 7, approves 8, and the send of 8 is told. */
  async function eightSentWithSevenGone () {
    const w = await world(7)
    const unnamed = w.send()
    const first = await nextSheet(w.fixture, 0)
    const named = w.send({ ...site, nonce: 8 })
    const second = await nextSheet(w.fixture, 1)
    expect(w.ledger.heldAt(KEY, 8)).toBe(true)
    first.answer('reject')
    expect(await codeOf(unnamed)).toBe('denied')
    second.answer('confirm')
    const raw = await named as Uint8Array
    w.pool(raw)
    w.door.sent(ETH_ADDRESS_0, raw, 'sent')
    return { w, raw }
  }

  it('does not take a nonce above the free one when its send is told while the nonce below it was rejected, tracks it without making a payment wait, and has the floor pass it once the gap is filled', async () => {
    const { w } = await eightSentWithSevenGone()
    expect(w.ledger.floorOf(KEY)).toBe(0)
    expect(w.ledger.heldAt(KEY, 8)).toBe(true)
    expect(await w.payment()).toBe(7)
    w.ledger.take(KEY, 7)
    expect(w.ledger.floorOf(KEY)).toBe(9)
  })

  it('begins a payment after both once a block has them, and stops tracking the nonce', async () => {
    const { w } = await eightSentWithSevenGone()
    w.node.count = 9
    w.node.pool.clear()
    expect(await w.payment()).toBe(9)
    expect(w.ledger.floorOf(KEY)).toBe(9)
    expect(w.ledger.heldAt(KEY, 8)).toBe(false)
  })

  it('does not hold a nonce past a gap, which nothing will fill, and takes nothing for it', async () => {
    const free = await world(7)
    free.fixture.auto.answer = 'confirm'
    const skipped = await free.send({ ...site, nonce: 8 }) as Uint8Array
    expect(free.ledger.heldAt(KEY, 8)).toBe(false)
    free.door.sent(ETH_ADDRESS_0, skipped, 'sent')
    expect(await free.payment()).toBe(7)

    const gap = await world(7)
    gap.fixture.auto.answer = 'confirm'
    gap.pool(await gap.send() as Uint8Array)
    await gap.send({ ...site, nonce: 9 })
    expect(gap.ledger.heldAt(KEY, 9)).toBe(false)
  })
})

describe('the end of the hold of a site\'s transaction', () => {
  it('does not hold a nonce again for a transaction the person let go of when a later one at it comes to nothing', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const first = await w.send() as Uint8Array
    w.pool(first)
    w.ledger.letGo(txidOf(first))
    expect(w.ledger.heldAt(KEY, 7)).toBe(false)
    w.fixture.auto.answer = 'reject'
    expect(await codeOf(w.fixture.call('ETH_0_1', 'signTransaction', [{ ...site, nonce: 7 }], { tab: w.tab, deadlineMs: 5_000 }))).toBe('denied')
    expect(w.ledger.heldAt(KEY, 7)).toBe(false)
  })

  it('does not put the hold of a stale claim over the hold a payment made at its nonce when the claim is signed late', async () => {
    const w = await world(7)
    const claim = await w.door.claim({ chainId: 1, origin: SITE, address: ETH_ADDRESS_0, latest: async () => 7, signal: new AbortController().signal, waiting: () => {} })
    w.time.advance(UNCONFIRMED_HOLD_MS + 1)
    w.inFlight(7)
    claim.signed()
    expect(w.ledger.holdsOf(KEY)).toEqual([{ nonce: 7 }])
  })

  it('holds the address for as long as the sheet is open, however long the person takes, and a payment goes on at the nonce once the sheet ends without a signature', async () => {
    const w = await world(7)
    const claim = await w.door.claim({ chainId: 1, origin: SITE, address: ETH_ADDRESS_0, latest: async () => 7, signal: new AbortController().signal, waiting: () => {} })
    expect(claim.nonce).toBe(7)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    w.time.advance(100 * UNCONFIRMED_HOLD_MS)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    const paying = w.payment()
    expect(await waits(paying)).toBe(true)
    claim.unsigned()
    expect(w.ledger.heldAt(KEY, 7)).toBe(false)
    expect(await paying).toBe(7)
  })

  it('keeps the hold of a sheet that stayed open past the grace until the signature, and counts the grace from the signature', async () => {
    const w = await world(7)
    const claim = await w.door.claim({ chainId: 1, origin: SITE, address: ETH_ADDRESS_0, latest: async () => 7, signal: new AbortController().signal, waiting: () => {} })
    w.time.advance(10 * UNCONFIRMED_HOLD_MS)
    claim.signed()
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    const paying = w.payment()
    await pass(w, UNCONFIRMED_HOLD_MS - PROBE_EVERY_MS)
    expect(await waits(paying)).toBe(true)
    await pass(w, 2 * PROBE_EVERY_MS)
    expect(await paying).toBe(7)
  })

  it('ends a payment that waits behind a sheet that stays open with the words of the hold at the wait\'s own limit, and leaves the sheet\'s hold in force', async () => {
    const w = await world(7)
    const signing = w.send()
    const sheet = await nextSheet(w.fixture)
    const paying = w.payment().then(() => 'began', (error: unknown) => error)
    await pass(w, 2 * HOLD_WAIT_MS)
    expect(await paying).toBeInstanceOf(AddressHeldError)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    sheet.answer('reject')
    expect(await codeOf(signing)).toBe('denied')
    expect(w.ledger.heldAt(KEY, 7)).toBe(false)
    expect(await w.payment()).toBe(7)
  })


  it('takes the nonce when a block has it, so a node that later shows a lower count does not let a payment sign at it', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.pool(raw)
    const paying = w.payment()
    w.mine(raw)
    await pass(w, 2 * PROBE_EVERY_MS)
    expect(await paying).toBe(8)
    expect(w.ledger.floorOf(KEY)).toBe(8)
    w.node.count = 7
    expect(await w.payment()).toBe(8)
  })

  it('counts the grace from the signature, so the time the sheet was open adds to the wait of a payment begun before it', async () => {
    const w = await world(7)
    const signing = w.send()
    const sheet = await nextSheet(w.fixture)
    w.time.advance(1_000)
    const paying = w.payment().then(() => 'began', (error: unknown) => error)
    await pass(w, 39_000)
    sheet.answer('confirm')
    await signing
    // A second at a time, so that the end of the payment's patience, 120 seconds after it began, is not stepped over.
    for (let second = 0; second < 85; second += 1) { w.time.advance(1_000); await later(1) }
    expect(await paying).toBeInstanceOf(AddressHeldError)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    await pass(w, 2 * PROBE_EVERY_MS)
    expect(await w.payment()).toBe(7)
  })

  it('logs once that the node could not be asked, without the address, the transaction or an amount, and keeps the hold', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.pool(raw)
    w.node.down = true
    const paying = w.payment().then(() => 'began', (error: unknown) => error)
    await pass(w, HOLD_WAIT_MS + PROBE_EVERY_MS)
    expect(await paying).toBeInstanceOf(AddressHeldError)
    const lines = w.doorLogs.filter((line) => line.includes('could not be checked'))
    expect(lines).toHaveLength(1)
    const text = w.doorLogs.join('\n').toLowerCase()
    for (const secret of [ETH_ADDRESS_0.toLowerCase(), txidOf(raw).toLowerCase(), SITE]) expect(text).not.toContain(secret.toLowerCase())
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
  })
})

describe('a transaction of a site that ends late, after the person let go of the hold it was part of', () => {
  const fast = { ...site, nonce: 7, maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00' }
  const PAYMENT_TX = `0x${'7'.padStart(64, '0')}`

  /** A transaction signed at 7 that the node knows, and a speed-up of it whose sheet is open when the person lets go of the first. */
  async function speedUpOpenAfterLetGo () {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const first = await w.send() as Uint8Array
    w.pool(first)
    w.fixture.auto.answer = undefined
    const signing = w.send(fast)
    const sheet = await nextSheet(w.fixture, 1)
    w.ledger.letGo(txidOf(first))
    expect(w.ledger.heldAt(KEY, 7)).toBe(false)
    return { w, first, signing, sheet }
  }

  it('keeps the hold of a payment that read its nonce after the Let go as the payment\'s own when the speed-up is signed and then sent, so no payment is begun over it', async () => {
    const { w, first, signing, sheet } = await speedUpOpenAfterLetGo()
    const turn = await w.insideTurn()
    expect(turn.read.nonce).toBe(7)
    sheet.answer('confirm')
    const faster = await signing as Uint8Array
    w.pool(faster)
    expect(await turn.signs()).toBe(7)
    expect(w.ledger.holdsOf(KEY)).toEqual([{ nonce: 7 }])
    w.door.sent(ETH_ADDRESS_0, faster, 'sent')
    expect(w.ledger.holdsOf(KEY)).toEqual([{ nonce: 7 }])
    expect(w.ledger.holdOn(PAYMENT_TX)).toBeDefined()
    expect(w.ledger.holdOn(txidOf(first))).toBeUndefined()
    w.node.pool.clear()
    w.node.pool.add(PAYMENT_TX)
    w.time.advance(UNCONFIRMED_HOLD_MS + 1)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    const next = w.payment()
    await pass(w, 2 * PROBE_EVERY_MS)
    expect(await waits(next)).toBe(true)
  })

  it('does not hold a nonce again for the transaction the person let go of when the speed-up that was open is rejected afterwards', async () => {
    const { w, signing, sheet } = await speedUpOpenAfterLetGo()
    sheet.answer('reject')
    expect(await codeOf(signing)).toBe('denied')
    expect(w.ledger.heldAt(KEY, 7)).toBe(false)
    expect(await w.payment()).toBe(7)
  })

  it('does not hold a nonce again for the transaction the person let go of when the send of a signed speed-up is told not to have been taken', async () => {
    const { w, signing, sheet } = await speedUpOpenAfterLetGo()
    sheet.answer('confirm')
    const faster = await signing as Uint8Array
    w.door.sent(ETH_ADDRESS_0, faster, 'not-sent')
    expect(w.ledger.heldAt(KEY, 7)).toBe(false)
  })
})
