// Ethereum nonces are given out one at a time for each paying address and chain. A payment holds its place from the moment it reads
// the nonce until the signature is made or refused, so two tabs paying at once sign one after the other, and the second reads the
// first's nonce as used. A sequence of sends and receipt waits (a swap's allowances and its swap, the steps of an installed facilitator) is one
// place: it is held through all of them, and what it depends on is read inside it. A nonce that was used stays used here until the chain's
// own count passes it. An Ethereum leg signed and not yet in a block, whether its bytes are held unsent or were sent, holds its address (`ethereum-holds.ts`):
// a payment begun from it meanwhile waits, before it reads the nonce, for the hold to be let go or to run out, because the readers give the latest block, which
// counts neither the leg's nonce nor what it is still to take; and a payment queued behind another's place waits for that place to end. Either wait is two
// minutes at most from the call, since a later nonce taken behind an unsent one is stuck if that one never goes.

import { AddressHeldError, LegError } from './executor.js'

export interface NonceLedger {
  /**
   * Runs `work` alone for `key`, after every earlier run for `key` has ended; `floor` is the lowest nonce the earlier payments left free. It waits for
   * the earlier runs, and then, while a hold on `key` is in force, for the hold to be let go or to run out: for at most `HOLD_WAIT_MS` from this call in all,
   * queued and held together (then it throws `AddressHeldError`, and the run it waited for goes on undisturbed), and for no longer than `signal` allows (then
   * it throws `unavailable`, at once, also while it is queued). Nothing is signed meanwhile. `waiting` is told `true` when it starts to wait, for a run or for a
   * hold, and `false` when it stops.
   */
  exclusive: <T>(key: string, work: (floor: number) => Promise<T>, signal?: AbortSignal, waiting?: (waiting: boolean) => void) => Promise<T>
  /** Records that `nonce` is spoken for. */
  take: (key: string, nonce: number) => void
  /** Gives `nonce` back when the network finally refused its bytes and it is the last one taken; a later nonce held keeps the floor where it is. */
  release: (key: string, nonce: number) => void
  /** Marks `nonce` as signed and not yet in a block, unsent or sent, until `until` (milliseconds on the clock the ledger was made with): no other payment is begun for `key` while any nonce of it is held. */
  hold: (key: string, nonce: number, until: number) => void
  /** Marks `nonce` held as `hold` does, for `ms` milliseconds from now on the ledger's own clock, so that a caller never names a time of its own. */
  holdFor: (key: string, nonce: number, ms: number) => void
  /** Lets a hold go: a block shows the payment, or it ended. */
  unhold: (key: string, nonce: number) => void
  /** Whether a hold is in force on `nonce` of `key`. */
  heldAt: (key: string, nonce: number) => boolean
}

/** The longest a payment waits, queued behind another's place and for a hold on its address to be let go together, before it is told why it did not begin. */
export const HOLD_WAIT_MS = 120_000

const MAX_KEYS = 256

/** Calls `fire` after `ms` milliseconds; the result cancels it. */
export type After = (ms: number, fire: () => void) => () => void

const afterMs: After = (ms, fire) => {
  const timer = setTimeout(fire, ms)
  return () => { clearTimeout(timer) }
}

/** `now` is the clock the holds are given in: the executors' own, so a hold set on their time is read on it. */
export function createNonceLedger (now: () => number = Date.now, after: After = afterMs): NonceLedger {
  const tails = new Map<string, Promise<unknown>>()
  const next = new Map<string, number>()
  const holds = new Map<string, Map<number, number>>()
  /** What waits on a hold of a key, woken when a hold is let go. */
  const watchers = new Map<string, Set<() => void>>()

  /** The soonest time a hold on `key` that is still in force runs out; the ones that already did are dropped. */
  function soonest (key: string): number | undefined {
    const nonces = holds.get(key)
    if (nonces === undefined) return undefined
    for (const [nonce, until] of nonces) if (until <= now()) nonces.delete(nonce)
    if (nonces.size === 0) holds.delete(key)
    return nonces.size === 0 ? undefined : Math.min(...nonces.values())
  }

  const wake = (key: string): void => { for (const watcher of [...(watchers.get(key) ?? [])]) watcher() }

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
      cancel = after(ms, done)
      set.add(done)
      signal?.addEventListener('abort', done, { once: true })
    })
  }

  async function waitForHolds (key: string, signal: AbortSignal | undefined, began: number, tell: (waiting: boolean) => void): Promise<void> {
    for (;;) {
      const until = soonest(key)
      if (until === undefined) return
      if (signal?.aborted === true) throw new LegError('unavailable', 'the payment was cancelled while it waited for an earlier one from this address to go through')
      const patience = began + HOLD_WAIT_MS - now()
      if (patience <= 0) throw new AddressHeldError()
      tell(true)
      await pause(key, Math.min(until - now(), patience), signal)
    }
  }

  /** How a wait for `turn` ended: the turn ended, `signal` aborted, or `ms` passed. The listener and the timer are gone once any has happened. */
  async function behind (turn: Promise<unknown>, signal: AbortSignal | undefined, ms: number): Promise<'ended' | 'aborted' | 'late'> {
    let leave: () => void = () => {}
    const interrupted = new Promise<'aborted' | 'late'>((resolve) => {
      if (signal?.aborted === true) { resolve('aborted'); return }
      const onAbort = (): void => { resolve('aborted') }
      signal?.addEventListener('abort', onAbort, { once: true })
      const cancel = after(Math.max(0, ms), () => { resolve('late') })
      leave = () => { signal?.removeEventListener('abort', onAbort); cancel() }
    })
    try {
      return await Promise.race([turn.then(() => 'ended' as const), interrupted])
    } finally {
      leave()
    }
  }

  return {
    exclusive (key, work, signal, waiting) {
      const began = now()
      const earlier = tails.get(key)
      const run = (async (): Promise<Awaited<ReturnType<typeof work>>> => {
        let told = false
        const tell = (on: boolean): void => {
          if (on === told) return
          told = on
          waiting?.(on)
        }
        try {
          // A payment cancelled while it is queued leaves at once; the runs ahead of it go on, and the ones behind wait for them (below). One queued longer than
          // a payment waits for a hold ends the same way: it is not begun, and says why.
          if (earlier !== undefined) {
            tell(true)
            const left = await behind(earlier, signal, began + HOLD_WAIT_MS - now())
            if (left === 'aborted') throw new LegError('unavailable', 'the payment was cancelled before it was signed')
            if (left === 'late') throw new AddressHeldError()
          }
          await waitForHolds(key, signal, began, tell)
        } finally {
          tell(false)
        }
        return await work(next.get(key) ?? 0)
      })()
      const tail = Promise.all([earlier, run.catch(() => undefined)]).then(() => undefined)
      tails.set(key, tail)
      void tail.then(() => { if (tails.get(key) === tail) tails.delete(key) }) // orivon:floating-ok -- `tail` cannot reject: `earlier` never does and `run` ends in a catch
      return run
    },
    take (key, nonce) {
      if (next.size >= MAX_KEYS && !next.has(key)) next.delete(next.keys().next().value as string)
      next.set(key, Math.max(next.get(key) ?? 0, nonce + 1))
    },
    release (key, nonce) {
      if (next.get(key) === nonce + 1) next.set(key, nonce)
    },
    hold (key, nonce, until) {
      if (holds.size >= MAX_KEYS && !holds.has(key)) holds.delete(holds.keys().next().value as string)
      holds.set(key, (holds.get(key) ?? new Map<number, number>()).set(nonce, until))
    },
    holdFor (key, nonce, ms) {
      this.hold(key, nonce, now() + ms)
    },
    unhold (key, nonce) {
      const nonces = holds.get(key)
      if (nonces === undefined) return
      nonces.delete(nonce)
      if (nonces.size === 0) holds.delete(key)
      wake(key)
    },
    heldAt (key, nonce) {
      soonest(key)
      return holds.get(key)?.has(nonce) === true
    }
  }
}
