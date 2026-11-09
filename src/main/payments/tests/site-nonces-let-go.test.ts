// A site's transaction beside the transactions the person let go of: a payment that waited behind a missing nonce and was let go of its address is still followed at its
// nonce, so no transaction of a site is signed over it unless the page names that nonce, and the Let go of a site's own transaction is not followed at all.
import { describe, expect, it } from 'vitest'
import type { LegState } from '../executors/executor.js'
import { watchGap } from '../executors/ethereum-holds.js'
import { GAP_AFTER_MS } from '../executors/nonce-ledger.js'
import { codeOf, ETH_ADDRESS_0, nextSheet } from '../../wallet/tests/wallet-fixture.js'
import { KEY, nonceOf, site, txidOf, world } from './site-nonces-rig.js'

const LET_GO_TX = `0x${'6c'.repeat(32)}`
const HOURS = 3_600_000

/** A payment's transaction at nonce 8 that waited behind the missing 7 and was let go of its address, which the ledger goes on following. */
async function followedAtEight (count = 7) {
  const w = await world(count)
  w.ledger.take(KEY, 8)
  w.ledger.hold(KEY, 8, w.time.now() + 70 * HOURS, { txid: LET_GO_TX })
  w.ledger.letGo(LET_GO_TX, 7)
  expect(w.ledger.heldAt(KEY, 8)).toBe(true)
  expect(w.ledger.floorOf(KEY)).toBe(7)
  w.fixture.auto.answer = 'confirm'
  return w
}

describe('a site\'s transaction beside a transaction the person let go of', () => {
  it('is signed at the missing nonce the payment waited behind, and at the one after the followed nonce once the missing one is taken', async () => {
    const w = await followedAtEight()
    const filling = await w.send() as Uint8Array
    expect(nonceOf(filling)).toBe(7)
    w.pool(filling)
    w.door.sent(ETH_ADDRESS_0, filling, 'sent')
    expect(w.ledger.floorOf(KEY)).toBe(9)
    expect(nonceOf(await w.send())).toBe(9)
  })

  it('is not signed at the followed nonce when a block has the missing one, which a node counting past it and a floor behind it would hand out', async () => {
    const w = await followedAtEight()
    w.node.count = 8
    const raw = await w.send() as Uint8Array
    expect(nonceOf(raw)).toBe(9)
    expect(w.ledger.heldAt(KEY, 8)).toBe(true)
  })

  it('is signed at the followed nonce only when the page names it, and the sheet says it replaces a transaction', async () => {
    const w = await followedAtEight()
    w.node.count = 8
    const raw = await w.fixture.call('ETH_0_1', 'signTransaction', [{ ...site, nonce: 8 }], { tab: w.tab }) as Uint8Array
    expect(nonceOf(raw)).toBe(8)
    expect(w.fixture.sheets.at(-1)?.spec.facts.rows).toContainEqual({ label: 'Order', value: 'Replaces an earlier transaction from this address that is not in a block yet', shell: true })
  })

  it('keeps the followed transaction when the page named its nonce and the sheet was rejected, as it does when the transaction was signed and its send never made', async () => {
    const w = await followedAtEight()
    w.node.count = 8
    w.fixture.auto.answer = undefined
    const pending = w.send({ ...site, nonce: 8 })
    const sheet = await nextSheet(w.fixture, 0)
    expect(w.ledger.holdsOf(KEY).map((hold) => hold.nonce)).toEqual([8])
    sheet.answer('reject')
    await codeOf(pending)
    expect(w.ledger.holdsOf(KEY)).toEqual([])
    expect(w.ledger.holdOn(LET_GO_TX)).toEqual({ letGo: 7 })
    expect(w.ledger.heldAt(KEY, 8)).toBe(true)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send({ ...site, nonce: 8 }) as Uint8Array
    expect(w.ledger.holdOn(txidOf(raw))).toEqual({})
    w.door.sent(ETH_ADDRESS_0, raw, 'not-sent')
    expect(w.ledger.holdsOf(KEY)).toEqual([])
    expect(w.ledger.holdOn(LET_GO_TX)).toEqual({ letGo: 7 })
    expect(w.ledger.heldAt(KEY, 8)).toBe(true)
    expect(nonceOf(await w.send())).toBe(9)
  })
})

describe('the Let go of a site\'s own transaction', () => {
  it('hands the hold back without following the transaction, so the next payment is signed at its nonce', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.pool(raw)
    const txid = txidOf(raw)
    expect(w.ledger.holdOn(txid)).toBeDefined()
    w.ledger.letGo(txid)
    expect(w.ledger.holdOn(txid)).toBeUndefined()
    expect(w.ledger.heldAt(KEY, 7)).toBe(false)
    expect(w.ledger.floorOf(KEY)).toBe(0)
    expect(await w.payment()).toBe(7)
  })

  it('does not follow a site\'s transaction that was sent above a nonce not taken yet, and leaves the floor where it was', async () => {
    const w = await world(7)
    const unnamed = w.send()
    const first = await nextSheet(w.fixture, 0)
    const named = w.send({ ...site, nonce: 8 })
    const second = await nextSheet(w.fixture, 1)
    first.answer('reject')
    await codeOf(unnamed)
    second.answer('confirm')
    const raw = await named as Uint8Array
    w.pool(raw)
    w.door.sent(ETH_ADDRESS_0, raw, 'sent')
    expect(w.ledger.heldAt(KEY, 8)).toBe(true)
    w.ledger.letGo(txidOf(raw))
    expect(w.ledger.holdOn(txidOf(raw))).toBeUndefined()
    expect(w.ledger.heldAt(KEY, 8)).toBe(false)
    expect(w.ledger.floorOf(KEY)).toBe(0)
    expect(await w.payment()).toBe(7)
  })
})

describe('a site\'s transaction that was sent and no block has yet', () => {
  const LEG_TX = `0x${'1e'.repeat(32)}`
  const leg = { phase: 'broadcast', chainId: 1, from: ETH_ADDRESS_0, nonce: 8, txid: LEG_TX } as unknown as LegState

  it('stays tracked at its nonce for as long as the node knows it, so a payment behind it is never said to wait for a missing transaction and none is signed over it', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.pool(raw)
    w.door.sent(ETH_ADDRESS_0, raw, 'sent')
    expect(w.ledger.floorOf(KEY)).toBe(8)
    w.ledger.take(KEY, 8)
    w.ledger.hold(KEY, 8, w.time.now() + 70 * HOURS, { txid: LEG_TX })
    const behind = new AbortController().signal
    const deps = { nonces: w.ledger, now: w.time.now, eth: { transactionCount: async () => w.node.count } }
    await watchGap(deps, leg, behind)
    w.time.advance(GAP_AFTER_MS + 1)
    await watchGap(deps, leg, behind)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    expect(w.ledger.holdOn(LEG_TX)).toEqual({})
    expect(w.ledger.holdOn(txidOf(raw))).toEqual({ passive: true })
  })

  it('does not make a payment or the next transaction of the site wait, which go on behind it', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.pool(raw)
    w.door.sent(ETH_ADDRESS_0, raw, 'sent')
    expect(await w.payment()).toBe(8)
    expect(nonceOf(await w.fixture.call('ETH_0_1', 'signTransaction', [site], { tab: w.tab, deadlineMs: 2_000 }))).toBe(8)
  })

  it('is let go of by a block, which the next payment finds, and then the nonce is no longer tracked', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.pool(raw)
    w.door.sent(ETH_ADDRESS_0, raw, 'sent')
    w.mine(raw)
    expect(await w.payment()).toBe(8)
    expect(w.ledger.heldAt(KEY, 7)).toBe(false)
  })

  it('still lets the page speed it up, naming its nonce, and the payments go on at the nonce after it', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const first = await w.send() as Uint8Array
    w.pool(first)
    w.door.sent(ETH_ADDRESS_0, first, 'sent')
    const faster = await w.send({ ...site, nonce: 7, maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00' }) as Uint8Array
    expect(nonceOf(faster)).toBe(7)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    w.door.sent(ETH_ADDRESS_0, faster, 'sent')
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    expect(await w.payment()).toBe(8)
  })

  it('tracks a speed-up in the slot of the transaction it speeds up, so the nonce stays held when the original leaves the pool and the speed-up is still in it', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const first = await w.send() as Uint8Array
    w.pool(first)
    w.door.sent(ETH_ADDRESS_0, first, 'sent')
    const faster = await w.send({ ...site, nonce: 7, maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00' }) as Uint8Array
    w.node.pool.delete(txidOf(first))
    w.pool(faster)
    w.door.sent(ETH_ADDRESS_0, faster, 'sent')
    w.time.advance(100_000)
    const probe = w.ledger.holdsOf(KEY)[0]?.settled
    expect(await probe?.(new AbortController().signal)).toBe(false)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    expect(w.doorLogs.filter((line) => line.includes('ended'))).toEqual([])
    w.time.advance(100_000)
    w.node.pool.delete(txidOf(faster))
    expect(await probe?.(new AbortController().signal)).toBe(true)
  })

  it('is not given back to the payments by a Let go pressed on its hold, which a card that was drawn before the send was told may still offer', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.pool(raw)
    w.door.sent(ETH_ADDRESS_0, raw, 'sent')
    w.ledger.letGo(txidOf(raw))
    expect(await w.payment()).toBe(8)
    expect(w.ledger.floorOf(KEY)).toBe(8)
  })

  it('is given the grace again from the end of its send, for a node that learns of it a moment after the network took it', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.time.advance(80_000)
    w.door.sent(ETH_ADDRESS_0, raw, 'sent')
    w.time.advance(30_000)
    const probe = w.ledger.holdsOf(KEY)[0]?.settled
    expect(await probe?.(new AbortController().signal)).toBe(false)
    w.time.advance(61_000)
    expect(await probe?.(new AbortController().signal)).toBe(true)
  })
})
