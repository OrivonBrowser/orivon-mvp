// Ethereum nonces are given out one at a time for each paying address and chain. A payment holds its place from the moment it reads
// the nonce until the signature is made or refused, so two tabs paying at once sign one after the other, and the second reads the
// first's nonce as used. A nonce that was used stays used here until the chain's own count passes it. A payment signed and held unsent
// can hold its address: no other payment is begun from it meanwhile, since a later nonce taken behind an unsent one is stuck if that one never goes.

import { LegError } from './executor.js'

export interface NonceLedger {
  /** Runs `work` alone for `key`, after every earlier run for `key` has ended; `floor` is the lowest nonce the earlier payments left free. */
  exclusive: <T>(key: string, work: (floor: number) => Promise<T>) => Promise<T>
  /** Records that `nonce` is spoken for. */
  take: (key: string, nonce: number) => void
  /** Gives `nonce` back when the network finally refused its bytes and it is the last one taken; a later nonce held keeps the floor where it is. */
  release: (key: string, nonce: number) => void
  /** Marks `nonce` as signed and held unsent until `until` (milliseconds since the epoch): no other payment is begun for `key` while any nonce of it is held. */
  hold: (key: string, nonce: number, until: number) => void
  /** Lets a hold go: the payment was sent, or it ended. */
  unhold: (key: string, nonce: number) => void
}

export const HELD_UNSENT_WORDS = 'an earlier payment from this address is signed and not sent yet'

const MAX_KEYS = 256

export function createNonceLedger (now: () => number = Date.now): NonceLedger {
  const tails = new Map<string, Promise<unknown>>()
  const next = new Map<string, number>()
  const holds = new Map<string, Map<number, number>>()

  /** Whether a hold on `key` is still in force; the ones that ran out are dropped. */
  function held (key: string): boolean {
    const nonces = holds.get(key)
    if (nonces === undefined) return false
    for (const [nonce, until] of nonces) if (until <= now()) nonces.delete(nonce)
    if (nonces.size === 0) holds.delete(key)
    return nonces.size > 0
  }

  return {
    exclusive (key, work) {
      const earlier = tails.get(key) ?? Promise.resolve()
      const begin = async (): Promise<Awaited<ReturnType<typeof work>>> => {
        if (held(key)) throw new LegError('unavailable', HELD_UNSENT_WORDS)
        return await work(next.get(key) ?? 0)
      }
      const run = earlier.then(begin, begin)
      const tail = run.catch(() => undefined)
      tails.set(key, tail)
      void tail.then(() => { if (tails.get(key) === tail) tails.delete(key) }) // orivon:floating-ok -- `tail` cannot reject: it ends in a catch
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
    }
  }
}
