// A site's transaction the network took and then dropped: its nonce goes back to the payments, or the gap it leaves is told to the payment stuck behind it, so no payment
// waits for a transaction that is gone and none signs at a number that is still taken.
import { describe, expect, it } from 'vitest'
import { ETH_ADDRESS_0, nextSheet, SITE } from '../../wallet/tests/wallet-fixture.js'
import { PENDING_STEP_HOLD_MS, watchGap } from '../executors/ethereum-holds.js'
import type { LegState } from '../executors/executor.js'
import { GAP_AFTER_MS } from '../executors/nonce-ledger.js'
import { claimOf, KEY, later, nonceOf, rawAt, requestTold, site, txidOf, world } from './site-nonces-rig.js'
import type { World } from './site-nonces-rig.js'

/** A site's transaction sent at the free nonce and in the node's pool. */
async function sentAndPooled (w: World): Promise<Uint8Array> {
  w.fixture.auto.answer = 'confirm'
  const raw = await w.send() as Uint8Array
  w.pool(raw)
  w.door.sent(ETH_ADDRESS_0, raw, 'sent')
  return raw
}

describe('a site\'s transaction the network took and then dropped', () => {
  it('gives its nonce back when no later nonce was taken, so the next payment signs at it and not behind a gap', async () => {
    const w = await world(7)
    const raw = await sentAndPooled(w)
    expect(w.ledger.floorOf(KEY)).toBe(8)
    w.node.pool.delete(txidOf(raw))
    w.time.advance(100_000)
    expect(await w.payment()).toBe(7)
    expect(w.ledger.heldAt(KEY, 7)).toBe(false)
    expect(w.doorLogs.filter((line) => line.includes('ended with no block'))).toEqual([expect.stringContaining('its nonce is free again')])
  })

  it('does not give a nonce back that a payment took after it: the gap is the payment\'s to be told of', async () => {
    const w = await world(7)
    const raw = await sentAndPooled(w)
    w.inFlight(8)
    w.node.pool.delete(txidOf(raw))
    w.time.advance(100_000)
    await w.ledger.askPassive(KEY, 7)
    expect(w.ledger.floorOf(KEY)).toBe(9)
    expect(w.ledger.heldAt(KEY, 7)).toBe(false)
  })

  it('does not take a nonce above the one it gave back under the hold of an open sheet, so the payment that goes on signs at the nonce given back and not behind a gap', async () => {
    const w = await world(7)
    const first = await sentAndPooled(w)
    w.time.advance(60_000)
    w.fixture.auto.answer = undefined
    const signing = w.send()
    const sheet = await nextSheet(w.fixture, 1)
    w.node.pool.delete(txidOf(first))
    w.time.advance(31_000)
    // A payment begun while the sheet is open is told at once, and has asked the node about the first on the way: its nonce is given back.
    expect(await requestTold(w.payment())).toEqual({ origin: SITE, elsewhere: false })
    expect(w.ledger.floorOf(KEY)).toBe(7)
    sheet.answer('confirm')
    const second = await signing as Uint8Array
    expect(nonceOf(second)).toBe(8)
    w.pool(second)
    w.door.sent(ETH_ADDRESS_0, second, 'sent')
    expect(await Promise.race([w.payment(), later(500).then(() => -1)])).toBe(7)
    expect(w.ledger.heldAt(KEY, 8)).toBe(true)
    expect(w.ledger.floorOf(KEY)).toBe(7)
    expect(w.doorLogs.filter((line) => line.includes('above a nonce that is not taken yet'))).toHaveLength(1)
  })

  it('gives a nonce back once when two asks of the node about the same hold end together, so the second does not undo a payment that took the nonce meanwhile', async () => {
    const w = await world(7)
    const raw = await sentAndPooled(w)
    w.node.pool.delete(txidOf(raw))
    w.time.advance(100_000)
    const gates: Array<() => void> = []
    w.node.stall = async () => { await new Promise<void>((resolve) => { gates.push(resolve) }) }
    const probe = w.ledger.holdsOf(KEY)[0]?.settled
    const signal = new AbortController().signal
    const first = probe?.(signal)
    const second = probe?.(signal)
    expect(gates).toHaveLength(2)
    gates[0]?.()
    expect(await first).toBe(true)
    expect(w.ledger.floorOf(KEY)).toBe(7)
    w.ledger.take(KEY, 7)
    gates[1]?.()
    expect(await second).toBe(true)
    expect(w.ledger.floorOf(KEY)).toBe(8)
    expect(w.doorLogs.filter((line) => line.includes('ended with no block'))).toHaveLength(1)
  })

  it('does not give back a nonce that a newer transaction of the site took since, when an ask about the slot it replaced ends late', async () => {
    const w = await world(7)
    const raw = await sentAndPooled(w)
    w.node.pool.delete(txidOf(raw))
    w.time.advance(100_000)
    const gates: Array<() => void> = []
    w.node.stall = async () => { await new Promise<void>((resolve) => { gates.push(resolve) }) }
    const probe = w.ledger.holdsOf(KEY)[0]?.settled
    const asked = probe?.(new AbortController().signal)
    expect(gates).toHaveLength(1)
    // The hold runs out while the ask is out, the nonce is given back some other way, and the next transaction of the site is signed at it and sent.
    w.time.advance(PENDING_STEP_HOLD_MS)
    expect(w.ledger.heldAt(KEY, 7)).toBe(false)
    w.ledger.release(KEY, 7)
    const claim = await w.door.claim(claimOf(ETH_ADDRESS_0))
    expect(claim.nonce).toBe(7)
    const newer = rawAt(7, 2_000_000_000n)
    claim.signed(newer)
    w.pool(newer)
    w.door.sent(ETH_ADDRESS_0, newer, 'sent')
    expect(w.ledger.floorOf(KEY)).toBe(8)
    gates[0]?.()
    expect(await asked).toBe(true)
    expect(w.ledger.floorOf(KEY)).toBe(8)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
  })

  describe('when the door has shed its slot for room', () => {
    /** 257 transactions of the site, each sent and in the node's pool: the door holds 256 slots, so the first is shed and the ledger still holds its nonce for the door. */
    async function pastTheRoom (): Promise<{ readonly w: World, readonly first: Uint8Array }> {
      const w = await world(7)
      const sentAll: Uint8Array[] = []
      for (let at = 0; at <= 256; at += 1) {
        const claim = await w.door.claim(claimOf(ETH_ADDRESS_0))
        const raw = rawAt(claim.nonce)
        claim.signed(raw)
        w.pool(raw)
        w.door.sent(ETH_ADDRESS_0, raw, 'sent')
        sentAll.push(raw)
      }
      return { w, first: sentAll[0] as Uint8Array }
    }

    it('gives its nonce back when the node drops its transaction, so the next payment signs at it and not behind a gap', async () => {
      const { w, first } = await pastTheRoom()
      expect(w.ledger.floorOf(KEY)).toBe(264)
      w.node.pool.delete(txidOf(first))
      w.time.advance(100_000)
      await w.ledger.askPassive(KEY, 7)
      expect(w.ledger.floorOf(KEY)).toBe(7)
      expect(w.ledger.heldAt(KEY, 7)).toBe(false)
      expect(await w.payment()).toBe(7)
      expect(w.doorLogs.filter((line) => line.includes('ended with no block'))).toEqual([expect.stringContaining('its nonce is free again')])
    })

    it('gives it back once when two asks of the node about the same hold end together', async () => {
      const { w, first } = await pastTheRoom()
      w.node.pool.delete(txidOf(first))
      w.time.advance(100_000)
      const gates: Array<() => void> = []
      w.node.stall = async () => { await new Promise<void>((resolve) => { gates.push(resolve) }) }
      const probe = w.ledger.holdsOf(KEY)[0]?.settled
      const signal = new AbortController().signal
      const firstAsk = probe?.(signal)
      const secondAsk = probe?.(signal)
      expect(gates).toHaveLength(2)
      gates[0]?.()
      expect(await firstAsk).toBe(true)
      expect(w.ledger.floorOf(KEY)).toBe(7)
      w.ledger.take(KEY, 7)
      const floor = w.ledger.floorOf(KEY)
      gates[1]?.()
      expect(await secondAsk).toBe(true)
      expect(w.ledger.floorOf(KEY)).toBe(floor)
      expect(w.doorLogs.filter((line) => line.includes('ended with no block'))).toHaveLength(1)
    })
  })

  it('does not give back the nonce of bytes the network never took, whose send ended with no answer and that the node does not know', async () => {
    const w = await world(7)
    w.fixture.auto.answer = 'confirm'
    const raw = await w.send() as Uint8Array
    w.door.sent(ETH_ADDRESS_0, raw, 'unknown')
    w.time.advance(100_000)
    expect(await w.payment()).toBe(7)
    expect(w.ledger.floorOf(KEY)).toBeLessThanOrEqual(7)
    expect(w.doorLogs.filter((line) => line.includes('ended with no block'))).toEqual([expect.stringContaining('its nonce stays free')])
  })

  it('does not give back the nonce while the speed-up of the dropped transaction is still in the pool', async () => {
    const w = await world(7)
    const first = await sentAndPooled(w)
    const faster = await w.send({ ...site, nonce: 7, maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00' }) as Uint8Array
    w.node.pool.delete(txidOf(first))
    w.pool(faster)
    w.door.sent(ETH_ADDRESS_0, faster, 'sent')
    w.time.advance(100_000)
    expect(await w.payment()).toBe(8)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    expect(nonceOf(faster)).toBe(7)
  })
})

describe('a payment stuck behind the nonce of a site\'s transaction that the network dropped', () => {
  const idAt = (nonce: number): string => `0x${String(nonce).padStart(64, '0')}`

  /** The payment at `nonce`, sent and in no block, stepped every 15 seconds for `ms`: its hold is given again and its gap is looked at, as after each step of a leg. */
  async function stepped (w: World, nonce: number, ms: number): Promise<void> {
    const leg = { phase: 'broadcast', nonce, from: ETH_ADDRESS_0, chainId: 1 } as unknown as LegState
    const eth = { transactionCount: async () => w.node.count }
    for (let waited = 0; waited < ms; waited += 15_000) {
      w.time.advance(15_000)
      w.ledger.hold(KEY, nonce, w.time.now() + 120_000, { txid: idAt(nonce) })
      await watchGap({ nonces: w.ledger, now: w.time.now, eth }, leg, new AbortController().signal)
    }
  }

  it('is told the nonce is missing within the usual wait, not after the hours the dropped transaction would have been tracked for', async () => {
    const w = await world(7)
    const raw = await sentAndPooled(w)
    w.inFlight(8)
    w.node.pool.delete(txidOf(raw))
    await stepped(w, 8, 20 * 60_000)
    expect(w.ledger.heldAt(KEY, 7)).toBe(false)
    expect(w.ledger.holdOn(idAt(8))).toEqual({ missing: 7 })
  })

  it('is told nothing while the site\'s transaction is still in the pool, which a block may yet take', async () => {
    const w = await world(7)
    await sentAndPooled(w)
    w.inFlight(8)
    await stepped(w, 8, 20 * 60_000)
    expect(w.ledger.heldAt(KEY, 7)).toBe(true)
    expect(w.ledger.holdOn(idAt(8))).toEqual({})
  })

  it('floors back to the missing nonce when the person lets it go, though a later transaction of the site is still tracked above the gap', async () => {
    const w = await world(7)
    const first = await sentAndPooled(w)
    const above = await w.send({ ...site, nonce: 8 }) as Uint8Array
    expect(nonceOf(above)).toBe(8)
    w.pool(above)
    w.door.sent(ETH_ADDRESS_0, above, 'sent')
    w.inFlight(9)
    w.node.pool.delete(txidOf(first))
    await stepped(w, 9, GAP_AFTER_MS + 180_000)
    expect(w.ledger.holdOn(idAt(9))).toEqual({ missing: 7 })
    expect(w.ledger.heldAt(KEY, 8)).toBe(true)
    w.ledger.letGo(idAt(9))
    expect(w.ledger.floorOf(KEY)).toBe(7)
    expect(w.ledger.free(KEY, 7)).toBe(7)
  })
})
