// A site's transaction beside the transactions the person let go of: a payment that waited behind a missing nonce and was let go of its address is still followed at its
// nonce, so no transaction of a site is signed over it unless the page names that nonce, and the Let go of a site's own transaction is not followed at all.
import { describe, expect, it } from 'vitest'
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
