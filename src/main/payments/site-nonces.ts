// The nonce ledger as a site's own Ethereum transaction takes it: after every nonce a payment holds, and ahead of the payments that follow. A site's transaction waits for
// the payments of its address like a payment does, and holds the address while the person decides and from the signature on, so a payment begun meanwhile does not sign
// behind a nonce that a Reject gives back, nor at the nonce of bytes that are in a pool. The floor rises only for bytes the network took. A hold is asked of the chain, as a
// leg's is (`place-holds.ts`): it goes when a block has the nonce, or when the node knows none of the transactions signed at it a grace after the last was signed or its
// send ended, and it stays while the node knows one that no block has, so the next payment is told why it did not begin rather than replacing the transaction. Once the
// send at a nonce is told taken, the hold only tracks the transactions placed there: the payments go on behind them, and the nonce is not handed to one. A page that
// names its nonce is let past the holds of this door alone: a payment that is going on or that holds a nonce is waited for like any other, because the page may name its nonce, and so
// is a series from its claim to the end of its send: a member is held before it is signed as well as after.
// The floor rises for a nonce above the free one only once every nonce below it is taken or a block has it, so a transaction queued behind a gap leaves the gap for a payment.
// While nothing of a slot is signed its sheet is open or its Account is at work, and only the person ends that (a signature, a refusal, a Cancel or the page leaving): the hold
// says so to the ledger (`awaiting`). A payment or a series that meets it is told at once what holds the address, not made to wait for it, and a site's own transaction waits for it
// with no clock but its call's signal, since a page's requests (an approval, then the swap) are answered in order.

import { AddressAwaitsAnswer } from '../wallet/site-nonces.js'
import type { AddressHolder, Follow, SiteNonceClaim, SiteNonceRequest, SiteNonces } from '../wallet/site-nonces.js'
import { PENDING_STEP_HOLD_MS } from './executors/place-holds.js'
import { AddressHeldError } from './executors/executor.js'
import type { RequestHold } from './executors/executor.js'
import type { PlaceLedger } from './executors/place-ledger.js'

/**
 * How long a signed transaction the node does not know holds the address, counted from the signature and again from the end of a send that gave no answer. It is longer than a
 * send lasts (30 seconds). A sheet that is open holds it for as long as it is open, with no time of its own: the person takes what they take, and the end of the sheet (a signature,
 * a refusal, a Cancel or the page leaving) is what lets it go; a payment that meets it is not made to wait for it, and a site's transaction waits for it with no clock. The grace counts from the signature, so a payment begun after it
 * waits for the bytes at most `HOLD_WAIT_MS` (two minutes), is told why when they are still there, and the hold is let go for the next one once the grace is over.
 */
export const UNCONFIRMED_HOLD_MS = 90_000

/** The nonces of the transactions beside a series that this door holds at once; the oldest is forgotten past this many. */
const MAX_OPEN = 256

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])

const idOf = (key: string, nonce: number): string => `${key}#${String(nonce)}`

/** One transaction this door holds its address for: a sheet that is open or bytes that were signed. */
interface Placed {
  /** The site the transaction is for, on whose behalf the node is asked about it. */
  readonly origin: string
  /** Whether it was signed, which is when the bytes can be in a pool. */
  signed: boolean
  /** Whether its send was told to have been taken by the network. */
  sent: boolean
  /** Whether the caller signs it to send it later and has not told how that send ended: the node cannot know it yet, and it is held until the send is told. */
  later: boolean
  /** Whether the person confirmed its sheet, so that its Account is at work and nothing waits for the person's answer. */
  confirmed: boolean
  /** Whether its nonce was the free one when it was placed, which a payment would have taken; a named nonce above it may sit behind a gap. */
  readonly atFree: boolean
  /** The ledger's floor when it was placed: a floor that has dropped below it since gave a lower nonce back, which a take of this one would jump over. */
  readonly floor: number
  /** Whether the tab its sheet waits in is not in front of its window, as the wallet tells it; undefined when the transaction has no tab. */
  readonly inBackground: (() => boolean) | undefined
  /** The signed bytes, when the answer was some. */
  raw: Uint8Array | undefined
  /** The name the Crypto gave the signed transaction. */
  txid: string | undefined
  /** How the chain is asked about it. */
  readonly follow: Follow | undefined
  /** When the grace of a transaction the node does not know began, on the ledger's clock. */
  since: number
  /** When the ledger would drop the hold for this transaction by time alone, on its clock: never while its sheet is open. */
  until: number
}

/** A nonce of an address that this door holds, and every transaction placed at it that is still in force: a speed-up never takes the place of the transaction it speeds up. */
interface Slot {
  readonly key: string
  /** The address, as the caller spells it, without its case. */
  readonly address: string
  readonly nonce: number
  readonly entries: Placed[]
  /** Whether the slot is over: the door forgot it, or the node's answer ended its hold. It ends once, and only the ask that ends it gives its nonce back. */
  ended: boolean
  /** Whether the last ask of the node for this hold failed, so that one line is logged for a spell of failures. */
  failing: boolean
  /** What a payment that waits asks the chain of this hold. */
  readonly settled: (signal: AbortSignal) => Promise<boolean>
}

export interface SiteNonceOptions {
  /** Where the door writes a line the report can show, with no address or amount in it; the console's warning when left out. */
  readonly log?: (message: string) => void
}

const warn = (message: string): void => { console.warn(message) }

/** Every time here is read on the clock the ledger was made with. */
export function createSiteNonces (nonces: PlaceLedger, options: SiteNonceOptions = {}): SiteNonces {
  const log = options.log ?? warn
  /** What this door holds, by the address and the nonce: a hold of a payment is not here, and a send reported for a transaction this door did not place changes nothing of the payments'. */
  const holders = new Map<string, Slot>()

  /**
   * Ends `slot`, and forgets it when it is still what this door holds its nonce by. False when it had ended already. A slot shed for room is no longer among `holders` and ends
   * here all the same, once, since the ledger still holds its nonce for the door.
   */
  function end (slot: Slot): boolean {
    if (slot.ended) return false
    slot.ended = true
    if (holders.get(idOf(slot.key, slot.nonce)) === slot) holders.delete(idOf(slot.key, slot.nonce))
    return true
  }

  /**
   * Whose hold the ledger has on the nonce of `slot`: this door's (its probe is the slot's), none, or another's. A hold the ledger let go on the person's word or by time, and
   * that a payment made again, is another's though this door still has the slot.
   */
  function whose (slot: Slot): 'ours' | 'none' | 'other' {
    const hold = nonces.holdsOf(slot.key).find((candidate) => candidate.place === slot.nonce)
    return hold === undefined ? 'none' : hold.settled === slot.settled ? 'ours' : 'other'
  }

  /** Whether this door holds `nonce` of `key` and the ledger still holds it for the door. */
  function ours (key: string, nonce: number): boolean {
    const held = holders.get(idOf(key, nonce))
    return held !== undefined && whose(held) === 'ours'
  }

  /** The id of the newest signed transaction placed at the nonce of `slot`, which is the one the ledger names its hold by. */
  const newestTxid = (slot: Slot): string | undefined => [...slot.entries].reverse().find((entry) => entry.txid !== undefined)?.txid

  /** Whether `slot` holds a transaction the caller signs now and sends later, whose send is not told yet. */
  const waitsForSend = (slot: Slot): boolean => slot.entries.some((entry) => entry.later)

  /**
   * Makes room for `slot` among the slots this door holds: past `MAX_OPEN` the oldest are forgotten, and a slot forgotten for room still ends once when the node drops its transaction.
   * A slot that waits for a send is a series' and is neither counted nor forgotten: it is not for the room of the transactions beside it (the contract caps a series), and forgetting
   * one would leave its nonce held by nothing that can end it. Its claim trims the slots counted to `MAX_OPEN` all the same, so the slots of uploads on other addresses do not pile up.
   */
  function shed (slot: Slot): void {
    if (holders.has(idOf(slot.key, slot.nonce))) return
    const room = waitsForSend(slot) ? MAX_OPEN : MAX_OPEN - 1
    const open = [...holders].filter(([, held]) => !waitsForSend(held))
    for (const [id] of open.slice(0, Math.max(0, open.length - room))) holders.delete(id)
  }

  /**
   * The request a call is told of when it meets the hold of `slot`: the site of the first transaction placed there whose sheet is still to be answered (else the first), while none of
   * them is signed, since only the person ends that. `signing` once every sheet there was confirmed: the Account is at work. Undefined once one is signed: the bytes are the chain's to
   * end, and a payment waits for them as before.
   */
  function requestOf (slot: Slot): RequestHold | undefined {
    const open = slot.entries.find((entry) => !entry.confirmed) ?? slot.entries[0]
    if (slot.ended || open === undefined || slot.entries.some((entry) => entry.signed)) return undefined
    return open.confirmed ? { origin: open.origin, elsewhere: false, signing: true } : { origin: open.origin, elsewhere: open.inBackground?.() === true }
  }

  /** Gives the ledger the hold of `slot` as its transactions ask for it: the longest, with the newest signed transaction's id. */
  function holdSlot (slot: Slot): void {
    if (whose(slot) === 'other') {
      end(slot)
      return
    }
    const until = Math.max(...slot.entries.map((entry) => entry.until))
    const txid = newestTxid(slot)
    shed(slot)
    holders.set(idOf(slot.key, slot.nonce), slot)
    // Once a transaction placed at the nonce was sent, payments go on behind it: the hold only tracks the transactions there, so no leg behind is called stuck at a nonce the
    // network has, and a speed-up that is still to be signed, or is signed late, does not stop the payments that go on.
    nonces.hold(slot.key, slot.nonce, until, { settled: slot.settled, ...txid === undefined ? {} : { txid }, ...slot.entries.some((entry) => entry.sent) ? { passive: true } : {}, ...waitsForSend(slot) ? { unsent: true } : {}, awaiting: () => requestOf(slot) })
  }

  /** Takes `entry` out of its slot, and lets the nonce go when it was the last one placed there; an earlier transaction at the nonce keeps it held. */
  function drop (slot: Slot, entry: Placed): void {
    const at = slot.entries.indexOf(entry)
    if (at === -1 || holders.get(idOf(slot.key, slot.nonce)) !== slot) return
    const txid = newestTxid(slot)
    slot.entries.splice(at, 1)
    // What is left of the slot is held only while the ledger still holds the nonce for it: the person let it go or it ran out, and the end of a sibling does not hold it again.
    if (slot.entries.length > 0 && whose(slot) !== 'none') {
      holdSlot(slot)
      return
    }
    end(slot)
    if (whose(slot) === 'ours') nonces.unhold(slot.key, slot.nonce, txid)
  }

  /**
   * Whether a block has the nonce of `slot`, the chain may still take a transaction signed at it, or its grace is over with no node knowing it. Nothing signed and no way to ask keeps the
   * hold, and so do bytes the Crypto gave no name, which cannot be looked up: only a block, or the hold's own end, lets those go. A read that fails throws, which keeps the hold too.
   */
  async function verdict (slot: Slot, signal: AbortSignal): Promise<'mined' | 'held' | 'gone'> {
    const follow = [...slot.entries].reverse().find((entry) => entry.follow !== undefined)?.follow
    if (follow === undefined) return 'held'
    if (await follow.count(signal) > slot.nonce) return 'mined'
    for (const entry of slot.entries) {
      if (!entry.signed || entry.later) return 'held'
      if (entry.raw !== undefined) {
        if (entry.txid === undefined || entry.follow === undefined) return 'held'
        const state = await entry.follow.look(entry.txid, entry.raw, signal)
        if (state === 'mined' || state === 'failed' || state === 'replaced') return 'mined'
        if (state === 'known') return 'held'
      }
      if (nonces.now() - entry.since < UNCONFIRMED_HOLD_MS) return 'held'
    }
    return 'gone'
  }

  /** What a payment that waits asks the chain of this hold: true when the hold is over. */
  async function settle (slot: Slot, signal: AbortSignal): Promise<boolean> {
    if (slot.entries.length === 0) {
      end(slot)
      return true
    }
    let seen: 'mined' | 'held' | 'gone'
    try {
      signal.throwIfAborted()
      seen = await verdict(slot, signal)
      slot.failing = false
    } catch (error) {
      if (!signal.aborted && !slot.failing) {
        slot.failing = true
        log('[payments] the hold of a site transaction on its address could not be checked because the node did not answer: it stays until the node does')
      }
      throw error
    }
    if (seen === 'held') return false
    // A block that has the nonce takes it, as the end of a send does: a reorg or a node that disagrees with the one that answered would otherwise let a payment sign at it.
    if (seen === 'mined') nonces.take(slot.key, slot.nonce)
    // The nonce of bytes the network took and then dropped is free again, as the end of an earlier step's hold makes it: left taken, the next payment would sign behind a gap.
    // Asks of the node that were made together end together, and only the first to end gives the nonce back: a later one would undo a payment that took it meanwhile. A slot shed for room
    // is not among `holders`, so it is not by being there that an ask knows it is the first.
    if (!end(slot)) return true
    const taken = seen === 'gone' && slot.entries.some((entry) => entry.sent)
    if (taken) nonces.release(slot.key, slot.nonce)
    log(seen === 'mined' ? '[payments] the hold of a site transaction on its address ended: a block has its nonce' : `[payments] the hold of a site transaction on its address ended with no block: the node does not know the transaction, so its nonce ${taken ? 'is free again' : 'stays free'}`)
    return true
  }

  /** Puts a transaction that is to be signed at `nonce` among the ones this door holds the address for, after the ones it already holds there. */
  function enter (key: string, request: Pick<SiteNonceRequest, 'address' | 'follow' | 'inBackground' | 'origin' | 'sendsLater'>, nonce: number, atFree: boolean): { readonly slot: Slot, readonly entry: Placed } {
    const held = holders.get(idOf(key, nonce))
    // A nonce the ledger no longer holds for this door (the person let it go, or it ran out) took the door's earlier transactions at it with it.
    const slot: Slot = held !== undefined && whose(held) === 'ours'
      ? held
      : { key, address: request.address.toLowerCase(), nonce, entries: [], ended: false, failing: false, settled: async (signal) => await settle(slot, signal) }
    // The slot this one takes the place of is over: an ask of the node still going on about it must not give the nonce back from under the new one.
    if (held !== undefined && held !== slot) end(held)
    const entry: Placed = { origin: request.origin, signed: false, sent: false, later: request.sendsLater === true, confirmed: false, atFree, floor: nonces.floorOf(key), inBackground: request.inBackground, raw: undefined, txid: undefined, follow: request.follow, since: nonces.now(), until: Number.POSITIVE_INFINITY }
    slot.entries.push(entry)
    holdSlot(slot)
    return { slot, entry }
  }

  /** Whether the ledger holds `key` for something other than this door: a payment's run that may have read a nonce it has not taken, or a hold of a payment on a nonce. */
  const foreign = (key: string): boolean => nonces.working(key) || nonces.holdsOf(key).some((hold) => hold.settled === undefined || holders.get(idOf(key, hold.place))?.settled !== hold.settled)

  /** Whether `nonce` of `key` is held for a transaction of a series whose send is not told yet. */
  const unsentSeriesAt = (key: string, nonce: number): boolean => {
    const held = holders.get(idOf(key, nonce))
    return held !== undefined && waitsForSend(held)
  }

  /** Whether every nonce from `from` up to, not including, `to` is held. It stops at the first that is not, so a nonce far above costs nothing. */
  function heldUpTo (key: string, from: number, to: number): boolean {
    for (let nonce = from; nonce < to; nonce += 1) if (!nonces.heldAt(key, nonce)) return false
    return true
  }

  /** Whether a transaction on this holder's nonce is what a wait for `key` waits for: the transaction the ledger names, or a sheet that is open when it names none. */
  const holderOf = (key: string, txid: string | undefined): AddressHolder => {
    const held = [...holders.values()].filter((slot) => slot.key === key)
    // A series that signed and has not sent every transaction holds its nonces until each send is told, whatever the ledger names as the transaction waited for.
    if (held.some(waitsForSend)) return 'series'
    return held.some((slot) => whose(slot) === 'ours' && slot.entries.some((entry) => entry.until > nonces.now() && (txid === undefined ? !entry.signed : entry.txid === txid))) ? 'site' : 'other'
  }

  return {
    async claim (request: SiteNonceRequest): Promise<SiteNonceClaim> {
      const key = request.line
      const named = request.given
      /** The nonce the transaction signs at, whether it replaces something, and the place it holds. Nothing is awaited here. */
      const decide = (count: number | undefined, floor: number) => {
        const free = Math.max(count ?? 0, floor)
        // An unnamed transaction takes the next nonce the ledger gives: a payment let go of its address is still followed at its nonce, and a transaction signed over it would replace it.
        const nonce = named ?? nonces.free(key, free)
        const replaces = named !== undefined && count !== undefined && named >= count && (named < floor || nonces.heldAt(key, named))
        const ahead = named === undefined && count !== undefined ? Math.max(0, nonce - count) : 0
        // A nonce the page named is held when it is the next free one, which a payment would take, or the one after nonces that are all held, which a payment reaches once they
        // are over, or one this door already holds (a speed-up or a cancel joins the slot of the transaction it replaces): below the free one the nonce is an earlier
        // transaction's, and past a gap nothing is held, since a payment collides with nothing until it reaches it.
        const holdable = named === undefined || ours(key, named) || (count !== undefined && (nonce === free || (nonce > free && heldUpTo(key, free, nonce))))
        return { nonce, ahead, replaces, ...holdable ? enter(key, request, nonce, named === undefined || nonce === free) : { slot: undefined, entry: undefined } }
      }
      // The count of a nonce the page named only tells whether it replaces something, so a node that does not answer here does not stop the page's own choice.
      const place = async (floor: number): Promise<ReturnType<typeof decide>> => decide(named === undefined ? await request.latest() : await request.latest().catch((): undefined => undefined), floor)
      // A page that names its nonce speeds up or cancels an earlier transaction, or sends the one after it, so it is not made to wait for the holds of its own earlier transactions,
      // which would end those calls for the very transaction they mean to replace. A payment is another matter: it reads its nonce, signs, and only then takes it, and the hold it
      // leaves is on a nonce the page may name, so the page waits for it as any other transaction does. It is looked at again when the count is back: a payment may have begun meanwhile.
      // The nonce of a transaction a series has signed or will sign and has not sent is not let past either: nothing replaces a series, so the page waits for its sends and ends `limit`.
      const letPast = (): boolean => !foreign(key) && !(named !== undefined && unsentSeriesAt(key, named))
      let taken: Awaited<ReturnType<typeof place>> | undefined
      if (named !== undefined && letPast()) {
        const count = await request.latest().catch((): undefined => undefined)
        if (letPast()) taken = decide(count, nonces.floorOf(key))
      }
      // A site's transaction waits for a request nobody has answered, as long as the person takes; a series, which holds the address for its whole send, is told at once instead.
      const told = (waiting: boolean, holder?: string, asked?: RequestHold): void => { request.waiting(waiting, waiting ? asked === undefined ? holderOf(key, holder) : 'request' : undefined) }
      const { nonce, ahead, replaces, slot, entry } = taken ?? await nonces.exclusive(key, place, request.signal, told, request.sendsLater !== true).catch((error: unknown) => {
        // A request nobody has answered holds the address: the wallet is told at once, in its own words, and a payment's own words for it stay the payments'.
        throw error instanceof AddressHeldError && error.request !== undefined ? new AddressAwaitsAnswer(error.request.elsewhere, error.request.signing === true) : error
      })
      return {
        nonce,
        ahead,
        replaces,
        signed: (raw, id) => {
          if (slot === undefined || entry === undefined || holders.get(idOf(slot.key, slot.nonce)) !== slot) return
          // A sheet that lapsed while a probe looked at the hold was dropped from the slot, and its transaction is signed all the same: it joins the slot again while the ledger
          // still holds the nonce for it, or the bytes would be in a pool with nothing tracking them.
          if (!slot.entries.includes(entry)) {
            if (whose(slot) !== 'ours') return
            slot.entries.push(entry)
          }
          // A nonce the ledger no longer holds for the slot was let go or ran out with the transactions placed at it: only this one is held again.
          if (whose(slot) === 'none') slot.entries.splice(0, slot.entries.length, entry)
          entry.signed = true
          entry.since = nonces.now()
          entry.raw = raw?.slice()
          entry.txid = raw === undefined ? undefined : id
          entry.until = nonces.now() + PENDING_STEP_HOLD_MS
          holdSlot(slot)
        },
        confirmed: () => {
          if (entry !== undefined) entry.confirmed = true
        },
        unsigned: () => {
          if (slot !== undefined && entry !== undefined) drop(slot, entry)
        }
      }
    },
    sent (address, raw, outcome) {
      const from = address?.toLowerCase()
      const signedAs = (candidate: Placed): boolean => candidate.raw !== undefined && sameBytes(candidate.raw, raw)
      for (const slot of holders.values()) {
        if (from !== undefined && slot.address !== from) continue
        const entry = slot.entries.find(signedAs)
        if (entry === undefined) continue
        const key = slot.key
        entry.later = false
        if (outcome === 'unknown') {
          entry.since = nonces.now()
          log(`[payments] a site transaction's send ended with no answer: its nonce is not taken, and its address stays held until a block has it or the node does not know it (${String(UNCONFIRMED_HOLD_MS / 1000)} s)`)
          // Its signer has no more to send, so the hold no longer carries `unsent` and the person may let go of it as of a plain transaction signed and not sent.
          if (whose(slot) === 'ours') holdSlot(slot)
          return
        }
        // The nonce is taken for bytes the network took, when it is the free one or every nonce below it is taken: above a nonce not taken yet a payment fills the gap, and a
        // block that has the nonce takes it. The free one stops being so when the floor fell below where it was placed, since a lower nonce was given back meanwhile and a take
        // of this one would leave it a gap. The transaction stays tracked until a block has it or the node does not know it, but no payment waits for it. An earlier
        // transaction at the same nonce stays held until its own send or the chain ends it.
        if (outcome === 'sent') {
          const floor = nonces.floorOf(key)
          if ((entry.atFree && floor >= entry.floor) || floor >= slot.nonce) nonces.take(key, slot.nonce)
          else log('[payments] a site transaction was sent above a nonce that is not taken yet: its own nonce is not taken, and it stays tracked until a block has it or the node does not know it')
          entry.sent = true
          entry.since = nonces.now()
          holdSlot(slot)
          return
        }
        drop(slot, entry)
        return
      }
    }
  }
}
