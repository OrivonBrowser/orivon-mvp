// The nonce ledger as a site's own Ethereum transaction takes it: after every nonce a payment holds, and ahead of the payments that follow. A site's transaction
// waits for the payments of its address like a payment does, and holds the address while the person decides and while the bytes are sent, so a payment begun meanwhile
// does not sign behind a nonce that a Reject gives back. The ledger's floor rises only for bytes the network took: a transaction whose send was never told, or ended
// with no answer, holds the address for a bounded time and then leaves the floor where it was, so no nonce is left behind that nothing will fill.

import { readSignedTransaction } from '../../wallet/eth/eth-signed.js'
import type { AddressHolder, SiteNonceClaim, SiteNonceRequest, SiteNonces } from '../wallet/site-nonces.js'
import { keyOfLeg } from './executors/ethereum-holds.js'
import type { NonceLedger } from './executors/nonce-ledger.js'

/**
 * The longest the address of a site's transaction stays held while nothing tells that its bytes were taken or were not: from the signature, when the page sends
 * them itself and the send is never told, and from a send that ended with no answer. It is longer than a send can last (30 seconds) and shorter than the longest a
 * payment waits for a hold (`HOLD_WAIT_MS`, two minutes), so a payment that waits for it goes on afterwards, never fails for it.
 */
export const UNCONFIRMED_HOLD_MS = 90_000

/** How often a transaction that waits for its address asks the node whether a block already shows the signed transactions that hold it. */
export const BLOCK_WATCH_MS = 5_000

/** The nonces taken for site transactions whose send was not told yet; the oldest is forgotten past this many. */
const MAX_OPEN = 256

const keyOf = (chainId: number, address: string): string => keyOfLeg({ chainId, from: address })

/** A transaction this door placed: the nonce it is signed at, the one the ledger holds for it (the next free one, whatever the page named), and whether the bytes extend the sequence. */
interface Placed {
  readonly key: string
  readonly nonce: number
  readonly slot: number
  readonly take: boolean
  /** Whether it was signed, which is when the bytes can be in a block. */
  signed: boolean
}

export interface SiteNonceOptions {
  /** Where the door writes a line the report can show, with no address or amount in it; the console's warning when left out. */
  readonly log?: (message: string) => void
  /** How often a waiting transaction asks the node for the count; `BLOCK_WATCH_MS` when left out. */
  readonly watchEveryMs?: number
}

const warn = (message: string): void => { console.warn(message) }

/** Every hold here is given by its length, so it is read on the clock the ledger was made with. */
export function createSiteNonces (nonces: NonceLedger, options: SiteNonceOptions = {}): SiteNonces {
  const log = options.log ?? warn
  const watchEveryMs = options.watchEveryMs ?? BLOCK_WATCH_MS
  /** The transactions this door placed that are not told over, by the nonce they were signed at: a send reported for any other changes nothing of the payments'. */
  const open = new Map<string, Placed>()
  const markOf = (key: string, nonce: number): string => `${key}#${String(nonce)}`
  const holderOf = (key: string): AddressHolder => [...open.values()].some((placed) => placed.key === key && nonces.heldAt(key, placed.slot)) ? 'site' : 'other'

  /**
   * While a transaction waits for its address, lets go of the holds of signed transactions that a block shows by now: the node's count passed their nonce, so nothing
   * of them is left to wait for. A transaction whose send is never told (a native app sends the bytes itself) would otherwise hold the address after it was mined.
   * The transaction whose sheet is still open is never let go here.
   */
  function watchBlocks (key: string, request: SiteNonceRequest): () => void {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = async (): Promise<void> => {
      const signed = [...open.entries()].filter(([, placed]) => placed.key === key && placed.signed && nonces.heldAt(key, placed.slot))
      if (signed.length > 0) {
        const count = await request.latest().catch(() => undefined)
        if (count !== undefined) {
          for (const [mark, placed] of signed) {
            if (count <= placed.nonce || open.get(mark) !== placed) continue
            open.delete(mark)
            nonces.unhold(key, placed.slot)
          }
        }
      }
      if (live) timer = setTimeout(() => { void look() }, watchEveryMs) // orivon:floating-ok -- `look` cannot reject: the read ends in a catch
    }
    void look() // orivon:floating-ok -- `look` cannot reject: the read ends in a catch
    return () => {
      live = false
      clearTimeout(timer)
    }
  }

  return {
    async claim (request: SiteNonceRequest): Promise<SiteNonceClaim> {
      const key = keyOf(request.chainId, request.address)
      const unwatch = watchBlocks(key, request)
      const { nonce, ahead, replaces, placed } = await nonces.exclusive(key, async (floor) => {
        // The count of a nonce the page named only tells whether it replaces something, so a node that does not answer here does not stop the page's own choice.
        const count = request.given === undefined ? await request.latest() : await request.latest().catch(() => undefined)
        const free = Math.max(count ?? 0, floor)
        const nonce = request.given ?? free
        // The slot held is the next free one, which no payment holds, and not a nonce the page named, which may be a payment's own.
        nonces.holdFor(key, free, Math.min(request.holdMs(), UNCONFIRMED_HOLD_MS))
        const placed: Placed = { key, nonce, slot: free, take: nonce === free, signed: false }
        if (open.size >= MAX_OPEN) open.delete(open.keys().next().value as string)
        open.set(markOf(key, nonce), placed)
        return {
          nonce,
          placed,
          ahead: request.given === undefined && count !== undefined ? Math.max(0, nonce - count) : 0,
          replaces: request.given !== undefined && count !== undefined && request.given >= count && request.given < floor
        }
      }, request.signal, (waiting) => { request.waiting(waiting, waiting ? holderOf(key) : undefined) }).finally(unwatch)
      const mark = markOf(key, nonce)
      const mine = (): boolean => open.get(mark) === placed
      return {
        nonce,
        ahead,
        replaces,
        signed: () => {
          if (!mine()) return
          placed.signed = true
          nonces.holdFor(key, placed.slot, UNCONFIRMED_HOLD_MS)
        },
        unsigned: () => {
          if (!mine()) return
          open.delete(mark)
          nonces.unhold(key, placed.slot)
        }
      }
    },
    sent (address, raw, outcome) {
      const read = readSignedTransaction(raw)
      if (read === null) return
      const key = keyOf(read.chainId, address)
      const mark = markOf(key, read.nonce)
      const placed = open.get(mark)
      if (placed === undefined) return
      if (outcome === 'unknown') {
        nonces.holdFor(key, placed.slot, UNCONFIRMED_HOLD_MS)
        log(`[payments] a site transaction's send ended with no answer: its nonce is not taken, and its address stays held for up to ${String(UNCONFIRMED_HOLD_MS / 1000)} s`)
        return
      }
      open.delete(mark)
      if (outcome === 'sent' && placed.take) nonces.take(key, read.nonce)
      nonces.unhold(key, placed.slot)
    }
  }
}
