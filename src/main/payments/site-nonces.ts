// The nonce ledger as a site's own Ethereum transaction takes it: after every nonce a payment holds, and ahead of the payments that follow. A site's transaction
// waits for the payments of its address like a payment does, takes its nonce inside the same turn, and keeps the address held while the person decides, so a payment
// begun meanwhile does not sign behind a nonce that a Reject gives back.

import { readSignedTransaction } from '../../wallet/eth/eth-signed.js'
import type { SiteNonceClaim, SiteNonceRequest, SiteNonces } from '../wallet/site-nonces.js'
import { keyOfLeg } from './executors/ethereum-holds.js'
import type { NonceLedger } from './executors/nonce-ledger.js'

/** What the address stays held for once the signature is made: the time to send it. A send that ends tells the ledger before then. */
export const SEND_WINDOW_MS = 15_000

/** What the hold of a request may last at most, however long its call is allowed to run. */
export const MAX_SHEET_HOLD_MS = 600_000

/** The nonces taken for site transactions that are signed and whose send was not told yet; the oldest is forgotten past this many. */
const MAX_OPEN = 256

const keyOf = (chainId: number, address: string): string => keyOfLeg({ chainId, from: address })

/** `now` is the clock the ledger was made with, because the holds are given on it. */
export function createSiteNonces (nonces: NonceLedger, now: () => number): SiteNonces {
  /** The nonces this door took, so that a send reported for a nonce a page named, which a payment may hold, gives back and lets go of nothing of the payment's. */
  const open = new Set<string>()
  const markOf = (key: string, nonce: number): string => `${key}#${String(nonce)}`
  const close = (key: string, nonce: number, giveBack: boolean): void => {
    if (!open.delete(markOf(key, nonce))) return
    if (giveBack) nonces.release(key, nonce)
    nonces.unhold(key, nonce)
  }

  return {
    async claim (request: SiteNonceRequest): Promise<SiteNonceClaim> {
      const key = keyOf(request.chainId, request.address)
      const { nonce, behind, mine } = await nonces.exclusive(key, async (floor) => {
        if (request.given !== undefined) return { nonce: request.given, behind: false, mine: false }
        const count = await request.latest()
        const nonce = Math.max(count, floor)
        nonces.take(key, nonce)
        nonces.hold(key, nonce, now() + Math.min(request.holdMs, MAX_SHEET_HOLD_MS))
        if (open.size >= MAX_OPEN) open.delete(open.values().next().value as string)
        open.add(markOf(key, nonce))
        return { nonce, behind: nonce > count, mine: true }
      }, request.signal, request.waiting)
      return {
        nonce,
        behind,
        signed: () => { if (mine && open.has(markOf(key, nonce))) nonces.hold(key, nonce, now() + SEND_WINDOW_MS) },
        unsigned: () => { if (mine) close(key, nonce, true) }
      }
    },
    sent (address, raw, outcome) {
      const read = readSignedTransaction(raw)
      if (read !== null) close(keyOf(read.chainId, address), read.nonce, outcome === 'not-sent')
    }
  }
}
