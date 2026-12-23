// Places in line (the nonces of an Ethereum address) are given out one at a time for each paying address and line. A payment holds its turn from the moment it reads
// the place until the signature is made or refused, so two tabs paying at once sign one after the other, and the second reads the
// first's place as used. A sequence of sends and receipt waits (a swap's allowances and its swap, the steps of an installed facilitator) is one
// turn: it is held through all of them, and what it depends on is read inside it. A place that was used stays used here until the chain's
// own count passes it. A transaction signed and not yet in a block, whether its bytes are held unsent or were sent, holds its address (`place-holds.ts`): a
// payment begun from it meanwhile waits, before it reads the place, for the hold to be let go, to be shown over by the chain, or to run out, because the readers
// give the latest block, which counts neither the place nor what the transaction is still to take; and a payment queued behind another's turn waits for that turn
// to end. Either wait is two minutes at most from the call, since a later place taken behind an unsent one is stuck if that one never goes. A hold of a request of a site that the
// person has not answered (`awaiting`) is no wait for a payment: no block ends it, so a payment that meets it is told at once, naming the site. A site's own transaction (`patient`) waits
// for it with no clock instead, since the person works through a site's requests in order, and the two minutes count from the end of that wait. Every time here, a hold's
// end and a wait's, is read on the clock the ledger was made with, which the executors give as the monotonic one, so a wall clock stepped forward ends none. A signer whose transaction was sent and is not in a block
// holds its place passively: it is tracked, the place is spoken for and the chain ends it, but no payment waits for it. The person
// can let go of the address of a transaction that waits behind a place nothing is known at (`letGo`): the transaction may still be mined, so it holds nothing from then on,
// is still followed, and keeps its own place spoken for.

import { AddressHeldError, LegError } from './executor.js'
import type { RequestHold } from './executor.js'

/** What a hold may carry beyond how long it lasts. */
export interface HoldOptions {
  /** The transaction the hold is for: a payment that waits for the hold and the panel name it by this. */
  readonly txid?: string
  /**
   * Asked while a payment waits for the hold: true when the chain shows the hold over (a block has the place, or the network dropped the transaction), which lets
   * the hold go. A hold of a transaction that nothing else watches has one; it is asked no more often than `PROBE_EVERY_MS`, and an answer that fails is no.
   */
  readonly settled?: (signal: AbortSignal) => Promise<boolean>
  /**
   * The hold only tracks a transaction that was sent: `heldAt` and `holdsOf` count it, the place is spoken for, and the probe still ends it, but no payment waits for it, since the
   * payments go on behind it at the next place. A hold made again without this is the one a payment waits for.
   */
  readonly passive?: boolean
  /** The hold is of a transaction its signer sends later and has not sent yet: the signer will still send it, so the person has nothing to let go of. */
  readonly unsent?: boolean
  /**
   * The hold is of a request of a site that the person has not answered, which nothing but the person ends (a signature, a refusal, a Cancel, or the page leaving): no block, node or
   * time lets it go. Asked each time a call meets the hold, it returns what the call is told, or undefined once the request is no longer the person's to answer or the Account's
   * to sign. A payment that meets such a hold is not made to wait for it: it ends at once, since a wait would prove nothing. A `patient` call waits for it as long as the person takes.
   */
  readonly awaiting?: () => RequestHold | undefined
}

/**
 * What the ledger knows of a transaction that holds an address beyond the fact: `missing` is the place no transaction is known at, behind which it has waited for
 * `GAP_AFTER_MS`; `letGo` is the place a transaction the person let go waits behind, which holds nothing now and is still followed: the one it waited behind when it was let
 * go, and then the one the chain's count stands at while no transaction of the address is on it. `taken` is set once one is (or the transaction is first in line), so that
 * no number is left to send; `first` is set with it when nothing of the address is ahead of the transaction: the count has reached the lowest place of its leg. `passive` is
 * set on a hold that only tracks a sent transaction: no payment waits for it, so there is nothing for the person to let go of. `unsent` is set on a hold of a transaction its signer will
 * still send: letting go of it would hand its place to a payment.
 */
export interface HoldNote {
  readonly missing?: number
  readonly letGo?: number
  readonly taken?: true
  readonly first?: true
  readonly passive?: true
  readonly unsent?: true
}

export interface PlaceLedger {
  /**
   * Runs `work` alone for `key`, after every earlier run for `key` has ended; `floor` is the lowest place the earlier payments left free. It waits for
   * the earlier runs, and then, while a hold on `key` is in force, for the hold to be let go, to be shown over, or to run out: for at most `HOLD_WAIT_MS` from this
   * call in all, queued and held together (then it throws `AddressHeldError`, and the run it waited for goes on undisturbed), and for no longer than `signal`
   * allows (then it throws `unavailable`, at once, also while it is queued). A hold of a request the person has not answered (`awaiting`) is not waited for: the call
   * throws `AddressHeldError` naming the request at once, unless it is `patient`, which waits for the request and for the runs ahead of it with no limit but `signal`, and whose
   * `HOLD_WAIT_MS` counts from the end of that wait. Nothing is signed meanwhile. `waiting` is told `true` when it starts to wait, for a run
   * or for a hold, and `false` when it stops; while it waits for a hold it is also given the id of the transaction that holds the address, when the hold has one, and the request
   * when the hold is one the person has not answered (which only a `patient` call waits for).
   */
  exclusive: <T>(key: string, work: (floor: number) => Promise<T>, signal?: AbortSignal, waiting?: (waiting: boolean, holder?: string, request?: RequestHold) => void, patient?: boolean) => Promise<T>
  /** Records that `place` is spoken for. */
  take: (key: string, place: number) => void
  /**
   * Gives `place` back when the network finally refused its bytes and it is the last one taken: the floor then stands at it, over the places that a transaction the person let
   * go or a passive hold speaks for. A later place taken past the ones spoken for keeps the floor where it is. A hold on a later place that nothing took yet does not:
   * whoever holds it takes the place when its transaction is sent, and only while the floor is where it was.
   */
  release: (key: string, place: number) => void
  /**
   * Marks `place` as signed and not yet in a block, unsent or sent, until `until` (on the ledger's clock, `now`): no other payment is begun for `key` while any place
   * of it is held. Held again for the same place, it lasts the new time and keeps the transaction and the gap the ledger knows of it, but not its probe: that is the
   * hold's of the signer that gave it, so a hold made without one is never taken for that signer's. A transaction the person let go (`letGo`) is not held again.
   */
  hold: (key: string, place: number, until: number, options?: HoldOptions) => void
  /**
   * Lets a hold go: a block shows the payment, or it ended. The transaction let go at `place` that `txid` names is no longer followed, and its places are no longer spoken
   * for; a transaction let go at `place` that another transaction, or none, names stays followed.
   */
  unhold: (key: string, place: number, txid?: string) => void
  /** The time the ledger reads, which `hold` is given in. */
  now: () => number
  /** The lowest place the payments of `key` left free, as `exclusive` hands it to its work, read at once and without waiting for any run or hold. */
  floorOf: (key: string) => number
  /** Whether a transaction is tracked at `place` of `key`: a hold is in force on it, or a transaction the person let go is still followed there. */
  heldAt: (key: string, place: number) => boolean
  /**
   * The holds in force on `key`, lowest place first, each with the probe it carries. A signer that does not queue tells its own holds from a payment's by the probe it gave: a
   * hold made again for the place has the probe it is given and none otherwise, so a payment's hold over the signer's has none of the signer's.
   */
  holdsOf: (key: string) => ReadonlyArray<{ readonly place: number, readonly settled?: HoldOptions['settled'] }>
  /**
   * Whether the work of a run for `key` is going on: it was let past the earlier runs and the holds, and has not ended. It may have read the place it will sign at and
   * not yet taken it, so nothing else signs for `key` meanwhile. A run that still waits is not working.
   */
  working: (key: string) => boolean
  /**
   * The first place at or after `place` of `key` that no transaction the person let go may still be mined at, nor a sent transaction a passive hold tracks. Every place a payment chooses to sign at goes through it, the
   * one it reads from the chain and the floor as well as the one after a step of its own, because the floor alone is not read when the chain's count has reached such a place.
   */
  free: (key: string, place: number) => number
  /**
   * Asks the probe of the passive hold at `place` of `key` whether the chain shows it over, and lets the hold go when it does. A passive hold is waited for by no payment, so
   * no wait asks it: a leg that stands behind a place asks it for the place the chain's count stands at, to know whether that place is held by a transaction that is gone. It is
   * asked no more than once in `PROBE_EVERY_MS` for a hold, as a wait asks, however often the legs step. A hold that is not passive, has no probe, or whose probe fails is left as it is.
   */
  askPassive: (key: string, place: number, signal?: AbortSignal) => Promise<void>
  /**
   * Notes that the transaction holding `place` of `key` has the chain's count below its place while no hold is on the place the count stands at, `missing`, or that it no
   * longer has: told after every step of a sent leg. The note counts from the first time it was told for that place. `first` says, when `missing` is undefined, that the
   * count has reached the lowest place of the leg, so that nothing of the address is ahead of it.
   */
  behind: (key: string, place: number, missing: number | undefined, first?: boolean) => void
  /**
   * The places a transaction the person let go may still be mined at: its own and those of its leg signed before it (`also`), or none for a transaction not let go. The
   * lowest is the place it is first in line at: below the chain's count no other transaction of the address is ahead of it.
   */
  letGoPlaces: (txid: string) => readonly number[]
  /** What the ledger knows of the hold on `txid`, while one is in force, or of the transaction the person let go, while it is followed. */
  holdOn: (txid: string) => HoldNote | undefined
  /**
   * Lets the address go of `txid` on the person's word. A transaction that waited behind a missing place may still be mined, so it is let go of the address and
   * not of the payment: the hold ends and no later `hold` of its id renews it, its place stays spoken for (no later place is given out on it), and the floor goes
   * back to the missing place when no other hold is on it or past it, so the next payment takes the place the transaction waits for. `behind` is that missing place,
   * given for a transaction the payment sent ahead of its own, which goes on with it; the stuck transaction itself needs none. `also` are the places of the same leg
   * signed before the transaction and not held on their own (the allowance before a deposit): they are spoken for with it. Any other transaction gives its place
   * back when it was the last one taken: the next payment may then be signed with the same number, and only one of the two is mined; a passive hold gives none back, because
   * the network took the transaction. A passive hold is no payment to keep the floor above the place a stuck transaction waited behind.
   */
  letGo: (txid: string, behind?: number, also?: readonly number[]) => void
}

/** The longest a payment waits, queued behind another's turn and for a hold on its address to be let go together, before it is told why it did not begin. */
export const HOLD_WAIT_MS = 120_000

/** How often a payment that waits asks the chain whether the hold it waits for is over. */
export const PROBE_EVERY_MS = 15_000

/** How long a leg waits behind a place no transaction is known at before it is said to be stuck there. */
export const GAP_AFTER_MS = 600_000

const MAX_KEYS = 256

/** How many transactions let go the ledger remembers: the newest are kept. */
const MAX_LET_GO = 64

/** Calls `fire` after `ms` milliseconds; the result cancels it. */
export type After = (ms: number, fire: () => void) => () => void

const afterMs: After = (ms, fire) => {
  const timer = setTimeout(fire, ms)
  return () => { clearTimeout(timer) }
}

interface Hold {
  readonly until: number
  readonly txid?: string
  readonly settled?: HoldOptions['settled']
  readonly passive?: boolean
  readonly unsent?: boolean
  readonly awaiting?: HoldOptions['awaiting']
  readonly gap?: { readonly missing: number, readonly since: number }
}

/** `clock` is the time the holds and the waits are given in: the executors' monotonic one, so a hold set on their time is read on it. */
export function createPlaceLedger (clock: () => number = () => performance.now(), after: After = afterMs): PlaceLedger {
  const now = clock
  const tails = new Map<string, Promise<unknown>>()
  const next = new Map<string, number>()
  const holds = new Map<string, Map<number, Hold>>()
  /** The keys whose run has been let past the queue and the holds, and has not ended. */
  const running = new Set<string>()
  /** What waits on a hold of a key, woken when a hold is let go. */
  const watchers = new Map<string, Set<() => void>>()
  /** When the probe of a passive hold was last asked by `askPassive`, on the ledger's clock: a hold made again is a new one. */
  const askedAt = new WeakMap<Hold, number>()
  /** The transactions the person let go while they waited behind a missing place, by id: their leg is still followed, and their place is spoken for until a block shows it or it is dropped. */
  const letGone = new Map<string, { readonly key: string, readonly place: number, readonly missing: number, readonly also: readonly number[], readonly taken: boolean, readonly first?: boolean }>()

  /** The first place at or after `place` of `key` that no transaction let go may still be mined at, nor a sent transaction a passive hold tracks. */
  function pastLetGo (key: string, place: number): number {
    const spoken = new Set([...letGone.values()].filter((gone) => gone.key === key).flatMap((gone) => [gone.place, ...gone.also]))
    for (const [held, hold] of holds.get(key) ?? []) if (hold.passive === true) spoken.add(held)
    let at = place
    while (spoken.has(at)) at += 1
    return at
  }

  /** Moves the next place of `key` past the ones a transaction let go may still be mined at. */
  function lift (key: string): void {
    const next0 = next.get(key)
    if (next0 !== undefined) next.set(key, pastLetGo(key, next0))
  }

  /** The soonest time a hold on `key` that is still in force runs out; the ones that already did are dropped. */
  function soonest (key: string): number | undefined {
    const places = holds.get(key)
    if (places === undefined) return undefined
    for (const [place, hold] of places) if (hold.until <= now()) places.delete(place)
    if (places.size === 0) holds.delete(key)
    const waited = [...places.values()].filter((hold) => hold.passive !== true)
    return waited.length === 0 ? undefined : Math.min(...waited.map((hold) => hold.until))
  }

  /** The hold a payment that waits is waiting for: the lowest place held that it waits for, which the chain's count reaches first. */
  function holderOf (key: string): string | undefined {
    const places = [...holds.get(key)?.entries() ?? []].filter(([, hold]) => hold.passive !== true).sort(([a], [b]) => a - b)
    return places.find(([, hold]) => hold.txid !== undefined)?.[1].txid
  }

  /** The request of a site the person has not answered that holds `key` and that a payment waits for, lowest place first: only the person ends it. */
  function unansweredOn (key: string): RequestHold | undefined {
    for (const [, hold] of [...holds.get(key)?.entries() ?? []].filter(([, each]) => each.passive !== true).sort(([a], [b]) => a - b)) {
      const request = hold.awaiting?.()
      if (request !== undefined) return request
    }
    return undefined
  }

  /** The keys a `patient` call waits on for a request nobody has answered, and how many: a payment queued behind one is told of that request at once. */
  const onRequests = new Map<string, number>()
  const wake = (key: string): void => { for (const watcher of [...(watchers.get(key) ?? [])]) watcher() }

  /** Ends the hold on `place` of `key` and wakes what waits for it. */
  function drop (key: string, place: number): void {
    const places = holds.get(key)
    if (places === undefined) return
    places.delete(place)
    if (places.size === 0) holds.delete(key)
    wake(key)
  }

  function unhold (key: string, place: number, txid?: string): void {
    const gone = txid === undefined ? undefined : letGone.get(txid)
    if (txid !== undefined && gone?.key === key && gone.place === place) letGone.delete(txid)
    drop(key, place)
  }

  /** Asks the probe of `hold`, the hold on `place` of `key`, and lets the hold go when the chain shows it over. False when the hold stays. */
  async function askHold (key: string, place: number, hold: Hold, signal: AbortSignal | undefined): Promise<boolean> {
    const over = await hold.settled?.(signal ?? new AbortController().signal).catch(() => false) === true
    if (over && holds.get(key)?.get(place) === hold) drop(key, place)
    return over
  }

  /** Asks the holds of `key` that the chain can show over whether they are, and lets go of the ones it does. True when one can still be asked. */
  async function askChain (key: string, signal: AbortSignal | undefined): Promise<boolean> {
    let more = false
    for (const [place, hold] of [...holds.get(key) ?? []]) {
      if (hold.settled !== undefined && !await askHold(key, place, hold, signal)) more = true
    }
    return more
  }

  /** Resolves when the hold on `key` is let go, a hold runs out, `ms` pass, or `signal` aborts. */
  async function pause (key: string, ms: number, signal: AbortSignal | undefined): Promise<void> {
    await new Promise<void>((resolve) => {
      const set = watchers.get(key) ?? new Set<() => void>()
      watchers.set(key, set)
      let cancel: () => void = () => {}
      const done = (): void => {
        cancel()
        signal?.removeEventListener('abort', done)
        set.delete(done)
        if (set.size === 0 && watchers.get(key) === set) watchers.delete(key)
        resolve()
      }
      // A wait with no end of its own (`Infinity`) ends with a hold let go or `signal`: a timer given it would fire at once.
      if (Number.isFinite(ms)) cancel = after(ms, done)
      set.add(done)
      signal?.addEventListener('abort', done, { once: true })
    })
  }

  /**
   * Waits for the holds of `key` to be gone and calls `mark` in the same step that finds none, so that nothing which reads `working` can fall between the two.
   */
  async function waitForHolds (key: string, signal: AbortSignal | undefined, began0: number, tell: (waiting: boolean, holder?: string, request?: RequestHold) => void, mark: () => void, patient: boolean): Promise<void> {
    let began = began0
    for (;;) {
      if (signal?.aborted === true) {
        if (soonest(key) === undefined) { mark(); return }
        throw new LegError('unavailable', 'the payment was cancelled while it waited for an earlier one from this address to go through')
      }
      const asking = await askChain(key, signal)
      const until = soonest(key)
      if (until === undefined) { mark(); return }
      // Asked of the chain first, so a request whose place a block has since taken is let go of rather than told. What is left is held by a person's answer, which no wait ends.
      const unanswered = unansweredOn(key)
      if (unanswered !== undefined) {
        if (!patient) throw new AddressHeldError(undefined, unanswered)
        // The person's turn: no clock runs, and the two minutes a chain's hold may be waited for count from the end of it.
        tell(true, holderOf(key), unanswered)
        onRequests.set(key, (onRequests.get(key) ?? 0) + 1)
        try {
          await pause(key, asking ? PROBE_EVERY_MS : Number.POSITIVE_INFINITY, signal)
        } finally {
          const left = (onRequests.get(key) ?? 1) - 1
          if (left > 0) onRequests.set(key, left)
          else onRequests.delete(key)
        }
        began = now()
        continue
      }
      const patience = began + HOLD_WAIT_MS - now()
      if (patience <= 0) throw new AddressHeldError(holderOf(key))
      tell(true, holderOf(key))
      await pause(key, Math.min(until - now(), patience, asking ? PROBE_EVERY_MS : Number.POSITIVE_INFINITY), signal)
    }
  }

  /** How a wait for `turn` ended: the turn ended, `signal` aborted, or `ms` passed. The listener and the timer are gone once any has happened. */
  async function waitBehind (turn: Promise<unknown>, signal: AbortSignal | undefined, ms: number): Promise<'ended' | 'aborted' | 'late'> {
    let leave: () => void = () => {}
    const interrupted = new Promise<'aborted' | 'late'>((resolve) => {
      if (signal?.aborted === true) { resolve('aborted'); return }
      const onAbort = (): void => { resolve('aborted') }
      signal?.addEventListener('abort', onAbort, { once: true })
      const cancel = Number.isFinite(ms) ? after(Math.max(0, ms), () => { resolve('late') }) : () => {}
      leave = () => { signal?.removeEventListener('abort', onAbort); cancel() }
    })
    try {
      return await Promise.race([turn.then(() => 'ended' as const), interrupted])
    } finally {
      leave()
    }
  }

  const found = (txid: string): { readonly key: string, readonly place: number, readonly hold: Hold } | undefined => {
    for (const key of [...holds.keys()]) {
      soonest(key)
      for (const [place, hold] of holds.get(key) ?? []) if (hold.txid === txid) return { key, place, hold }
    }
    return undefined
  }

  return {
    exclusive (key, work, signal, waiting, patient = false) {
      let began = now()
      const earlier = tails.get(key)
      const run = (async (): Promise<Awaited<ReturnType<typeof work>>> => {
        let told: { readonly holder: string | undefined, readonly request: boolean } | undefined
        const tell = (on: boolean, holder?: string, request?: RequestHold): void => {
          if (on ? told !== undefined && told.holder === holder && told.request === (request !== undefined) : told === undefined) return
          told = on ? { holder, request: request !== undefined } : undefined
          if (on) waiting?.(true, holder, request)
          else waiting?.(false)
        }
        let marked = false
        try {
          try {
            // A payment cancelled while it is queued leaves at once; the runs ahead of it go on, and the ones behind wait for them (below). One queued longer than
            // a payment waits for a hold ends the same way: it is not begun, and says why.
            if (earlier !== undefined) {
              // A run ahead that waits for a request nobody has answered waits for the person: a payment behind it is told which request, not made to wait out its two minutes.
              const blocking = patient || !onRequests.has(key) ? undefined : unansweredOn(key)
              if (blocking !== undefined) throw new AddressHeldError(undefined, blocking)
              tell(true)
              const left = await waitBehind(earlier, signal, patient ? Number.POSITIVE_INFINITY : began + HOLD_WAIT_MS - now())
              if (left === 'aborted') throw new LegError('unavailable', 'the payment was cancelled before it was signed')
              if (left === 'late') throw new AddressHeldError()
              if (patient) began = now()
            }
            await waitForHolds(key, signal, began, tell, () => { marked = true; running.add(key) }, patient)
          } finally {
            tell(false)
          }
          return await work(next.get(key) ?? 0)
        } finally {
          if (marked) running.delete(key)
        }
      })()
      const tail = Promise.all([earlier, run.catch(() => undefined)]).then(() => undefined)
      tails.set(key, tail)
      void tail.then(() => { if (tails.get(key) === tail) tails.delete(key) }) // orivon:floating-ok -- `tail` cannot reject: `earlier` never does and `run` ends in a catch
      return run
    },
    take (key, place) {
      if (next.size >= MAX_KEYS && !next.has(key)) next.delete(next.keys().next().value as string)
      next.set(key, Math.max(next.get(key) ?? 0, place + 1))
      lift(key)
    },
    release (key, place) {
      if (next.get(key) === pastLetGo(key, place + 1)) next.set(key, place)
    },
    hold (key, place, until, options = {}) {
      if (options.txid !== undefined && letGone.has(options.txid)) return
      if (holds.size >= MAX_KEYS && !holds.has(key)) holds.delete(holds.keys().next().value as string)
      const places = holds.get(key) ?? new Map<number, Hold>()
      // A hold that ran out is gone, though nothing has looked at the key since: what it carried (its transaction, its probe, its gap) is not the new hold's.
      const found = places.get(place)
      const before = found !== undefined && found.until > now() ? found : undefined
      const txid = options.txid ?? before?.txid
      const settled = options.settled
      places.set(place, { until, ...txid === undefined ? {} : { txid }, ...settled === undefined ? {} : { settled }, ...options.passive === true ? { passive: true } : {}, ...options.unsent === true ? { unsent: true } : {}, ...options.awaiting === undefined ? {} : { awaiting: options.awaiting }, ...before?.gap === undefined ? {} : { gap: before.gap } })
      holds.set(key, places)
      // A hold that nothing waits for any more lets the payments that waited for it go on, and so does a request that is no longer the person's to answer: what waited for it
      // looks again, and goes on to wait for what the chain ends.
      if (options.passive === true || (options.awaiting !== undefined && options.awaiting() === undefined)) wake(key)
    },
    floorOf: (key) => next.get(key) ?? 0,
    unhold,
    now,
    heldAt (key, place) {
      soonest(key)
      return holds.get(key)?.has(place) === true || [...letGone.values()].some((gone) => gone.key === key && (gone.place === place || gone.also.includes(place)))
    },
    holdsOf (key) {
      soonest(key)
      return [...holds.get(key)?.entries() ?? []].sort(([a], [b]) => a - b).map(([place, hold]) => ({ place, ...hold.settled === undefined ? {} : { settled: hold.settled } }))
    },
    working: (key) => running.has(key),
    free: pastLetGo,
    async askPassive (key, place, signal) {
      const hold = holds.get(key)?.get(place)
      if (hold?.passive !== true) return
      const last = askedAt.get(hold)
      if (last !== undefined && now() - last < PROBE_EVERY_MS) return
      askedAt.set(hold, now())
      await askHold(key, place, hold, signal)
    },
    behind (key, place, missing, first) {
      const hold = holds.get(key)?.get(place)
      if (hold === undefined) {
        // A transaction let go holds nothing, and is told what the chain's count stands at all the same: that is the number to send.
        for (const [txid, gone] of letGone) if (gone.key === key && gone.place === place) letGone.set(txid, { ...gone, missing: missing ?? gone.missing, taken: missing === undefined, first: missing === undefined && first === true })
        return
      }
      const { gap: _before, ...rest } = hold
      const gap = missing === undefined ? undefined : hold.gap?.missing === missing ? hold.gap : { missing, since: now() }
      holds.get(key)?.set(place, { ...rest, ...gap === undefined ? {} : { gap } })
    },
    holdOn (txid) {
      const gone = letGone.get(txid)
      if (gone !== undefined) return { letGo: gone.missing, ...gone.taken ? { taken: true as const } : {}, ...gone.first === true ? { first: true as const } : {} }
      const at = found(txid)
      if (at === undefined) return undefined
      const { gap, passive, unsent } = at.hold
      return { ...gap !== undefined && now() - gap.since >= GAP_AFTER_MS ? { missing: gap.missing } : {}, ...passive === true ? { passive: true as const } : {}, ...unsent === true ? { unsent: true as const } : {} }
    },
    letGoPlaces (txid) {
      const gone = letGone.get(txid)
      return gone === undefined ? [] : [gone.place, ...gone.also]
    },
    letGo (txid, behind, also = []) {
      const at = found(txid)
      if (at === undefined) return
      const { key, place, hold } = at
      const stuck = behind ?? (hold.gap !== undefined && now() - hold.gap.since >= GAP_AFTER_MS ? hold.gap.missing : undefined)
      drop(key, place)
      if (stuck === undefined) {
        // A hold that only tracks a sent transaction ends without the give-back, as the network took the transaction. Nothing speaks for its place once the hold is gone, so a floor
        // that stands below it (a lower place was given back) would hand it out over the transaction: the panel offers no Let go for a hold that no payment waits for (`passive`).
        if (hold.passive !== true && next.get(key) === place + 1) next.set(key, place)
        return
      }
      // It may still be mined, once the place it waits behind is taken: it stays followed, and no later place is given out on its own.
      if (letGone.size >= MAX_LET_GO) letGone.delete(letGone.keys().next().value as string)
      letGone.set(txid, { key, place, missing: stuck, also, taken: false })
      // A hold that only tracks a sent transaction does not keep the floor up: the payment that takes the missing place goes on past it, as `free` skips what it speaks for.
      const others = [...holds.get(key)?.entries() ?? []].filter(([other, each]) => other >= stuck && each.passive !== true)
      if (others.length === 0 && (next.get(key) ?? 0) > stuck) next.set(key, stuck)
      lift(key)
    }
  }
}
