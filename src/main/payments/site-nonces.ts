// The nonce ledger as a site's own Ethereum transaction takes it: after every nonce a payment holds, and ahead of the payments that follow. A site's transaction waits for
// the payments of its address like a payment does, and holds the address while the person decides and from the signature on, so a payment begun meanwhile does not sign
// behind a nonce that a Reject gives back, nor at the nonce of bytes that are in a pool. The floor rises only for bytes the network took. A hold is asked of the chain, as a
// leg's is (`ethereum-holds.ts`): it goes when a block has the nonce, or when the node does not know the transaction a grace after it was signed or its send ended, and it stays
// while the node knows a transaction no block has, so the next payment is told why it did not begin rather than replacing the transaction.

import { readSignedTransaction } from '../../wallet/eth/eth-signed.js'
import type { AddressHolder, SiteNonceClaim, SiteNonceRequest, SiteNonces } from '../wallet/site-nonces.js'
import { keyOfLeg, PENDING_STEP_HOLD_MS } from './executors/ethereum-holds.js'
import type { NonceLedger } from './executors/nonce-ledger.js'
import type { EthPort } from './executors/ports.js'

/**
 * How long the address of a site's transaction stays held for its sheet, and how long a signed transaction the node does not know holds it, counted from the signature and
 * again from the end of a send that gave no answer. It is longer than a send lasts (30 seconds) and shorter than the longest a payment waits for a hold (`HOLD_WAIT_MS`, two
 * minutes), so a payment that waits for a transaction the node never learns of goes on afterwards, and never fails for it.
 */
export const UNCONFIRMED_HOLD_MS = 90_000

/** The transactions this door holds an address for at once; the oldest is forgotten past this many. */
const MAX_OPEN = 256

const keyOf = (chainId: number, address: string): string => keyOfLeg({ chainId, from: address })

/** A transaction this door holds its address for: the nonce it is signed at, which is the next free one, and how long the ledger keeps the hold. */
interface Placed {
  readonly key: string
  readonly origin: string
  readonly address: string
  readonly nonce: number
  /** Whether it was signed, which is when the bytes can be in a pool. */
  signed: boolean
  /** The hash of the signed bytes, when the answer was a transaction that could be read. */
  txid: string | undefined
  /** When the grace of a transaction the node does not know began, on the ledger's clock. */
  since: number
  /** When the ledger drops the hold by time alone, on its clock. */
  until: number
}

export interface SiteNonceOptions {
  /** The reads of the node that show whether a block has a nonce and whether the node knows a transaction, made for the site at `origin` as the payments make theirs. */
  readonly reads: (origin: string) => Pick<EthPort, 'transactionCount' | 'isKnown'>
  /** Where the door writes a line the report can show, with no address or amount in it; the console's warning when left out. */
  readonly log?: (message: string) => void
}

const warn = (message: string): void => { console.warn(message) }

/** Every time here is read on the clock the ledger was made with. */
export function createSiteNonces (nonces: NonceLedger, options: SiteNonceOptions): SiteNonces {
  const log = options.log ?? warn
  /** What this door holds, by the address and the nonce: a send reported for a transaction it did not place changes nothing of the payments'. */
  const holders = new Map<string, Placed>()
  const slotOf = (placed: Placed): string => `${placed.key}#${String(placed.nonce)}`

  /** Forgets `placed` when it is still what holds its nonce; false when it no longer is. */
  function forget (placed: Placed): boolean {
    if (holders.get(slotOf(placed)) !== placed) return false
    holders.delete(slotOf(placed))
    return true
  }

  /** Lets go of the hold of `placed` unless another transaction took the nonce over. */
  function release (placed: Placed): void {
    if (forget(placed)) nonces.unhold(placed.key, placed.nonce)
  }

  /** What a payment that waits asks the chain of this hold: a block has the nonce, or the node does not know the transaction a grace after it was signed or sent. */
  const settled = (placed: Placed) => async (signal: AbortSignal): Promise<boolean> => {
    const reads = options.reads(placed.origin)
    if (await reads.transactionCount(placed.address, signal) > placed.nonce) {
      if (forget(placed)) log('[payments] the hold of a site transaction on its address ended: a block has its nonce')
      return true
    }
    if (!placed.signed) return false
    if (placed.txid !== undefined && await reads.isKnown(placed.txid, signal)) return false
    if (nonces.now() - placed.since < UNCONFIRMED_HOLD_MS) return false
    if (forget(placed)) log('[payments] the hold of a site transaction on its address ended with no block: the node does not know the transaction, so its nonce stays free')
    return true
  }

  function holdUntil (placed: Placed, until: number): void {
    placed.until = until
    if (holders.size >= MAX_OPEN && !holders.has(slotOf(placed))) holders.delete(holders.keys().next().value as string)
    holders.set(slotOf(placed), placed)
    nonces.hold(placed.key, placed.nonce, until, { settled: settled(placed), ...placed.txid === undefined ? {} : { txid: placed.txid } })
  }

  /** Whether a site's transaction is what a wait for `key` waits for: the transaction the ledger names, or a sheet that is open when it names none. */
  const holderOf = (key: string, txid: string | undefined): AddressHolder =>
    [...holders.values()].some((placed) => placed.key === key && placed.until > nonces.now() && nonces.heldAt(key, placed.nonce) && (txid === undefined ? !placed.signed : placed.txid === txid)) ? 'site' : 'other'

  return {
    async claim (request: SiteNonceRequest): Promise<SiteNonceClaim> {
      const key = keyOf(request.chainId, request.address)
      const named = request.given
      const place = async (floor: number): Promise<{ readonly nonce: number, readonly ahead: number, readonly replaces: boolean, readonly placed: Placed | undefined }> => {
        // The count of a nonce the page named only tells whether it replaces something, so a node that does not answer here does not stop the page's own choice.
        const count = named === undefined ? await request.latest() : await request.latest().catch((): undefined => undefined)
        const free = Math.max(count ?? 0, floor)
        const nonce = named ?? free
        const replaces = named !== undefined && count !== undefined && named >= count && (named < floor || nonces.heldAt(key, named))
        const ahead = named === undefined && count !== undefined ? Math.max(0, nonce - count) : 0
        // A nonce the page named is held only when it is the next free one, which a payment would take: below it the nonce is an earlier transaction's, which holds it,
        // and above it a payment collides with nothing until it reaches it.
        if (nonce !== free) return { nonce, ahead, replaces, placed: undefined }
        const placed: Placed = { key, origin: request.origin, address: request.address, nonce, signed: false, txid: undefined, since: nonces.now(), until: 0 }
        holdUntil(placed, nonces.now() + UNCONFIRMED_HOLD_MS)
        return { nonce, ahead, replaces, placed }
      }
      // A page that names its nonce speeds up or cancels an earlier transaction, or sends the one after it: it never waits for the holds of the address, which would end
      // those calls for the very transaction they mean to replace.
      const { nonce, ahead, replaces, placed } = named === undefined
        ? await nonces.exclusive(key, place, request.signal, (waiting, holder) => { request.waiting(waiting, waiting ? holderOf(key, holder) : undefined) })
        : await place(nonces.floorOf(key))
      return {
        nonce,
        ahead,
        replaces,
        signed: (raw) => {
          if (placed === undefined || holders.get(slotOf(placed)) !== placed) return
          placed.signed = true
          placed.since = nonces.now()
          placed.txid = raw === undefined ? undefined : readSignedTransaction(raw)?.txid
          holdUntil(placed, nonces.now() + PENDING_STEP_HOLD_MS)
        },
        unsigned: () => {
          if (placed !== undefined) release(placed)
        }
      }
    },
    sent (address, raw, outcome) {
      const read = readSignedTransaction(raw)
      if (read === null) return
      const key = keyOf(read.chainId, address)
      const placed = [...holders.values()].find((entry) => entry.key === key && entry.txid === read.txid)
      if (placed === undefined) return
      if (outcome === 'unknown') {
        placed.since = nonces.now()
        log(`[payments] a site transaction's send ended with no answer: its nonce is not taken, and its address stays held until a block has it or the node does not know it (${String(UNCONFIRMED_HOLD_MS / 1000)} s)`)
        return
      }
      if (outcome === 'sent') nonces.take(key, placed.nonce)
      release(placed)
    }
  }
}
