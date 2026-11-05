// Ethereum nonces are given out one at a time for each paying address and chain. A payment holds its place from the moment it reads
// the nonce until the signature is made or refused, so two tabs paying at once sign one after the other, and the second reads the
// first's nonce as used. A nonce that was used stays used here until the chain's own count passes it. A payment signed and held unsent
// can hold its address: a payment begun from it meanwhile waits, before it reads the nonce, for the hold to be let go or to run out
// (but for two minutes at most from its call), since a later nonce taken behind an unsent one is stuck if that one never goes.

import { AddressHeldError, LegError } from './executor.js'

export interface NonceLedger {
  /**
   * Runs `work` alone for `key`, after every earlier run for `key` has ended; `floor` is the lowest nonce the earlier payments left free. While a hold on
   * `key` is in force it waits for the hold to be let go or to run out, for at most `HOLD_WAIT_MS` from this call (then it throws `AddressHeldError`), and for
   * no longer than `signal` allows (then it throws `unavailable`, at once, also while it is queued behind earlier runs, which go on undisturbed). Nothing is
   * signed meanwhile. `waiting` is told `true` when it starts to wait for a hold and `false` when it stops.
   */
  exclusive: <T>(key: string, work: (floor: number) => Promise<T>, signal?: AbortSignal, waiting?: (waiting: boolean) => void) => Promise<T>
  /** Records that `nonce` is spoken for. */
  take: (key: string, nonce: number) => void
  /** Gives `nonce` back when the network finally refused its bytes and it is the last one taken; a later nonce held keeps the floor where it is. */
  release: (key: string, nonce: number) => void
  /** Marks `nonce` as signed and held unsent until `until` (milliseconds on the clock the ledger was made with): no other payment is begun for `key` while any nonce of it is held. */
  hold: (key: string, nonce: number, until: number) => void
  /** Lets a hold go: the payment was sent, or it ended. */
  unhold: (key: string, nonce: number) => void
}

/** The longest a payment waits for a hold on its address to be let go before it is told why it did not begin. */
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

  async function waitForHolds (key: string, signal: AbortSignal | undefined, began: number, waiting: ((waiting: boolean) => void) | undefined): Promise<void> {
    let told = false
    try {
      for (;;) {
        const until = soonest(key)
        if (until === undefined) return
        if (signal?.aborted === true) throw new LegError('unavailable', 'the payment was cancelled while it waited for an earlier one from this address to be sent')
        const patience = began + HOLD_WAIT_MS - now()
        if (patience <= 0) throw new AddressHeldError()
        if (!told) { told = true; waiting?.(true) }
        await pause(key, Math.min(until - now(), patience), signal)
      }
    } finally {
      if (told) waiting?.(false)
    }
  }

  /** Resolves with `true` if `signal` aborts before `turn` ends; its listener is gone once either has happened. */
  async function leftBefore (turn: Promise<unknown>, signal: AbortSignal): Promise<boolean> {
    let leave: () => void = () => {}
    const aborted = new Promise<boolean>((resolve) => {
      if (signal.aborted) { resolve(true); return }
      const onAbort = (): void => { resolve(true) }
      signal.addEventListener('abort', onAbort, { once: true })
      leave = () => { signal.removeEventListener('abort', onAbort) }
    })
    try {
      return await Promise.race([turn.then(() => false), aborted])
    } finally {
      leave()
    }
  }

  return {
    exclusive (key, work, signal, waiting) {
      const began = now()
      const earlier = tails.get(key)
      const run = (async (): Promise<Awaited<ReturnType<typeof work>>> => {
        // A payment cancelled while it is queued leaves at once; the runs ahead of it go on, and the ones behind wait for them (below).
        if (earlier !== undefined) {
          if (signal === undefined) await earlier
          else if (await leftBefore(earlier, signal)) throw new LegError('unavailable', 'the payment was cancelled before it was signed')
        }
        await waitForHolds(key, signal, began, waiting)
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
    unhold (key, nonce) {
      const nonces = holds.get(key)
      if (nonces === undefined) return
      nonces.delete(nonce)
      if (nonces.size === 0) holds.delete(key)
      wake(key)
    }
  }
}
