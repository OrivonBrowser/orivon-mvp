// A speed-up or a cancel of a site's transaction that was sent joins that transaction's nonce: while its sheet is open, however long that is, and after it was answered late, the
// payments of the address go on at the nonce after it and are never stopped for it, and the nonce stays tracked for as long as either transaction is in the node's pool.
import { describe, expect, it } from 'vitest'
import { codeOf, ETH_ADDRESS_0, nextSheet } from '../../wallet/tests/wallet-fixture.js'
import { UNCONFIRMED_HOLD_MS } from '../site-nonces.js'
import { KEY, later, pass, site, txidOf, world } from './site-nonces-rig.js'
import type { World } from './site-nonces-rig.js'

const fast = { ...site, nonce: 7, maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00' }

/** What `work` gives when it is let past the holds at once, and 'waits' when it is still waiting for the address after a moment. */
const soon = async <T>(work: Promise<T>): Promise<T | 'waits'> => await Promise.race([work, later(50).then(() => 'waits' as const)])

/** A transaction of the site sent at 7 and in the node's pool, and the speed-up of it whose sheet is open. */
async function speedUpOpen (): Promise<{ readonly w: World, readonly first: Uint8Array, readonly signing: Promise<unknown>, readonly sheet: Awaited<ReturnType<typeof nextSheet>> }> {
  const w = await world(7)
  w.fixture.auto.answer = 'confirm'
  const first = await w.send() as Uint8Array
  w.pool(first)
  w.door.sent(ETH_ADDRESS_0, first, 'sent')
  w.fixture.auto.answer = undefined
  const signing = w.send(fast)
  const sheet = await nextSheet(w.fixture, 1)
  return { w, first, signing, sheet }
}

describe('the speed-up of a site\'s transaction that was sent', () => {
  it('does not make a payment wait while its sheet is open, nor however long it stays open, nor after it was rejected late: the payment signs at the nonce after, and the original stays tracked', async () => {
    const { w, first, signing, sheet } = await speedUpOpen()
    w.time.advance(60_000)
    expect(await soon(w.payment())).toBe(8)
    await pass(w, UNCONFIRMED_HOLD_MS - 60_000 + 15_000)
    expect(await soon(w.payment())).toBe(8)
    sheet.answer('reject')
    expect(await codeOf(signing)).toBe('denied')
    expect(await soon(w.payment())).toBe(8)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    expect(w.ledger.holdOn(txidOf(first))).toBeDefined()
  })

  it('is tracked in the slot of the original when it is signed after its sheet stayed open past the grace and a payment looked at the hold meanwhile, so the nonce stays held when the original leaves the pool and the next payment signs after it', async () => {
    const { w, first, signing, sheet } = await speedUpOpen()
    w.time.advance(60_000)
    expect(await soon(w.payment())).toBe(8)
    await pass(w, UNCONFIRMED_HOLD_MS - 60_000 + 15_000)
    expect(await soon(w.payment())).toBe(8)
    sheet.answer('confirm')
    const faster = await signing as Uint8Array
    w.node.pool.delete(txidOf(first))
    w.pool(faster)
    w.door.sent(ETH_ADDRESS_0, faster, 'sent')
    await pass(w, 2 * UNCONFIRMED_HOLD_MS)
    expect(await soon(w.payment())).toBe(8)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    expect(w.ledger.floorOf(KEY)).toBe(8)
    expect(w.doorLogs.filter((line) => line.includes('ended'))).toEqual([])
    w.node.pool.delete(txidOf(faster))
    await pass(w, 2 * UNCONFIRMED_HOLD_MS)
    expect(await soon(w.payment())).toBe(7)
    expect(w.ledger.heldAt(KEY, 7)).toBe(false)
  })

  it('is tracked in the slot of the original when it is signed after the hold was asked of the chain while its sheet was open past the grace', async () => {
    const { w, first, signing, sheet } = await speedUpOpen()
    w.time.advance(UNCONFIRMED_HOLD_MS + 1)
    const probe = w.ledger.holdsOf(KEY)[0]?.settled
    expect(await probe?.(new AbortController().signal)).toBe(false)
    sheet.answer('confirm')
    const faster = await signing as Uint8Array
    w.node.pool.delete(txidOf(first))
    w.pool(faster)
    w.door.sent(ETH_ADDRESS_0, faster, 'sent')
    w.time.advance(UNCONFIRMED_HOLD_MS + 1)
    expect(await probe?.(new AbortController().signal)).toBe(false)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    expect(w.doorLogs.filter((line) => line.includes('ended'))).toEqual([])
    w.node.pool.delete(txidOf(faster))
    expect(await probe?.(new AbortController().signal)).toBe(true)
  })
})
