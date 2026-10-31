// Ethereum nonces are given out one at a time for each paying address and chain. A payment holds its place from the moment it reads
// the nonce until the signature is made or refused, so two tabs paying at once sign one after the other, and the second reads the
// first's nonce as used. A nonce that was used stays used here until the chain's own count passes it.

export interface NonceLedger {
  /** Runs `work` alone for `key`, after every earlier run for `key` has ended; `floor` is the lowest nonce the earlier payments left free. */
  exclusive: <T>(key: string, work: (floor: number) => Promise<T>) => Promise<T>
  /** Records that `nonce` is spoken for. */
  take: (key: string, nonce: number) => void
  /** Gives `nonce` back when the network finally refused its bytes and it is the last one taken; a later nonce held keeps the floor where it is. */
  release: (key: string, nonce: number) => void
}

const MAX_KEYS = 256

export function createNonceLedger (): NonceLedger {
  const tails = new Map<string, Promise<unknown>>()
  const next = new Map<string, number>()
  return {
    exclusive (key, work) {
      const earlier = tails.get(key) ?? Promise.resolve()
      const run = earlier.then(async () => await work(next.get(key) ?? 0), async () => await work(next.get(key) ?? 0))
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
    }
  }
}
