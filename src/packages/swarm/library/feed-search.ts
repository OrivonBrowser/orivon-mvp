// The search for a feed's newest update, over nothing but "is there one at this index": several indexes are asked at
// once, and a request is cancelled as soon as another answer makes it pointless. An index with no answer is never read
// as one with no update, so a search that cannot tell ends as `unavailable`, never at an older update.

import { ResolutionError } from '../../../protocols/resolution/records.js'

export interface FeedSearch<T> {
  /** The highest index seen before: nothing lower is asked. */
  readonly floor: bigint | undefined
  /**
   * The update at `index`, or undefined when every endpoint said it has none. Rejects `unavailable` when that could not
   * be told, and with anything else to end the search.
   */
  readonly probe: (index: bigint, signal: AbortSignal) => Promise<T | undefined>
  /** An index worth probing, whenever it arrives. Never rejects and is never waited for while there is an update in hand. */
  readonly guess: Promise<bigint | undefined>
  /** The most probes the whole search may make, the cancelled ones included. */
  readonly maxProbes: number
  /** Told of each update found that is higher than any before it. */
  readonly onFound?: (index: bigint) => void
}

export interface Found<T> {
  readonly index: bigint
  readonly update: T
}

/** How many times one index is asked while it gives no answer, the search still needs it and other indexes are answered. */
export const ASKS_PER_INDEX = 2
/** Probes in flight while the gap between the highest update and the lowest index with none is closed. */
const AT_ONCE_IN_GAP = 3
/** The doubling steps past the floor asked together: 3, 7, ... 255 first, then the next seven, and so on. */
const STEPS_AT_ONCE = 7

type Arrival<T> =
  | { readonly guess: bigint | undefined }
  | { readonly index: bigint, readonly asked: AbortController, readonly update?: T | undefined, readonly failure?: unknown }

const lowest = (indexes: Iterable<bigint>, above: bigint): bigint | undefined => {
  let found: bigint | undefined
  for (const index of indexes) {
    if (index > above && (found === undefined || index < found)) found = index
  }
  return found
}

/**
 * The floor and the index after it are asked first. Once an update past the floor is found, the doubling steps are asked
 * together until one has no update, then the gap below it is closed. The search ends only at an update whose next index
 * every endpoint says it does not have; an update found above an index that has none wins, since an old update can be
 * gone from the network. Throws a ResolutionError.
 */
export async function searchNewest<T> (search: FeedSearch<T>, signal: AbortSignal): Promise<Found<T>> {
  const { floor, maxProbes } = search
  const base = floor ?? 0n
  const flying = new Map<bigint, AbortController>()
  /** Indexes every endpoint said have no update. */
  const absent = new Set<bigint>()
  const unanswered = new Map<bigint, { asks: number, failure: unknown }>()
  const arrivals: Array<Arrival<T>> = []
  let wake: (() => void) | undefined
  let best: Found<T> | undefined
  let probes = 0
  let spent = false
  let guessed: bigint | undefined
  let guessSettled = false

  const arrive = (arrival: Arrival<T>): void => {
    arrivals.push(arrival)
    wake?.()
  }

  /** `extra`: one asked only to save time, not asked once half the probes are spent, so the rest reach as far one at a time. */
  const ask = (index: bigint, extra = false): boolean => {
    if (flying.has(index)) return true
    if (probes >= maxProbes) {
      spent = true
      return false
    }
    if (extra && flying.size > 0 && probes >= maxProbes / 2) return false
    probes++
    const asked = new AbortController()
    flying.set(index, asked)
    search.probe(index, AbortSignal.any([signal, asked.signal])).then(
      (update) => { arrive({ index, asked, update }) },
      (failure: unknown) => { arrive({ index, asked, failure }) }
    )
    return true
  }

  const cancel = (moot: (index: bigint) => boolean): void => {
    for (const [index, asked] of flying) {
      if (!moot(index)) continue
      flying.delete(index)
      asked.abort()
    }
  }

  /** The lowest index above the best update that has none. */
  const end = (): bigint | undefined => best === undefined ? undefined : lowest(absent, best.index)

  /** Whether an answer about `index` can still change where the search ends. */
  const wanted = (index: bigint): boolean => {
    if (best === undefined) return true
    const miss = end()
    return index > best.index && (miss === undefined || index < miss)
  }

  const silent = (): bigint[] => [...unanswered].filter(([, { asks }]) => asks >= ASKS_PER_INDEX).map(([index]) => index)

  const take = (arrival: Arrival<T>): void => {
    if ('guess' in arrival) {
      guessSettled = true
      const { guess } = arrival
      if (guess === undefined || guess <= base + 1n || absent.has(guess) || !wanted(guess)) return
      guessed = guess
      ask(guess)
      return
    }
    const { index, asked } = arrival
    // A cancelled probe says nothing.
    if (flying.get(index) !== asked) return
    flying.delete(index)
    if ('failure' in arrival) {
      const { failure } = arrival
      if (!(failure instanceof ResolutionError) || failure.failure !== 'unavailable') throw failure
      const asks = (unanswered.get(index)?.asks ?? 0) + 1
      unanswered.set(index, { asks, failure })
      return
    }
    if (arrival.update === undefined) {
      absent.add(index)
      if (best !== undefined && index > best.index) cancel((other) => other > index)
      return
    }
    if (best !== undefined && index < best.index) return
    best = { index, update: arrival.update }
    search.onFound?.(index)
    const miss = end()
    cancel((other) => other < index || (miss !== undefined && other > miss))
    // A guess that is right is proven by the index after it.
    if (index === guessed && !absent.has(index + 1n)) ask(index + 1n)
  }

  /** Asks again what gave no answer and is still needed, once any answer shows there is something to ask. */
  const retry = (): void => {
    if (best === undefined && absent.size === 0) return
    for (const [index, { asks }] of unanswered) {
      if (asks < ASKS_PER_INDEX && !absent.has(index) && wanted(index)) ask(index)
    }
  }

  /** Asks whatever would bring the search nearer its end. */
  const plan = (found: bigint): void => {
    const miss = end()
    // Until the index after the floor has answered, a feed with nothing new costs no more than these two probes.
    if (found === base && miss === undefined && flying.has(base + 1n)) return
    const bound = miss ?? lowest(silent(), found)
    if (bound === undefined) {
      const first = Math.max(2, (found - base + 1n).toString(2).length)
      const last = 2 + STEPS_AT_ONCE * (Math.floor((first - 2) / STEPS_AT_ONCE) + 1) - 1
      for (let step = first; step <= last; step++) {
        if (!ask(base + (1n << BigInt(step)) - 1n, true)) return
      }
      return
    }
    const inGap = (index: bigint): boolean => index > found && index < bound
    while ([...flying.keys()].filter(inGap).length < AT_ONCE_IN_GAP) {
      const marks = [found, bound, ...[...flying.keys(), ...silent()].filter(inGap)].sort((a, b) => a < b ? -1 : a > b ? 1 : 0)
      let from = 0n
      let width = 1n
      for (let i = 1; i < marks.length; i++) {
        const size = marks[i]! - marks[i - 1]!
        // Of two equal stretches the higher one, whose lower neighbour is likely to answer first.
        if (size >= width && size > 1n) [from, width] = [marks[i - 1]!, size]
      }
      if (width === 1n || !ask(from + width / 2n, true)) return
    }
  }

  const overProbes = (): ResolutionError => new ResolutionError('unverifiable', `more than ${String(maxProbes)} probes to find the newest update of a feed`)

  /** Why nothing is left to ask and the search has not ended. */
  const stuck = (): unknown => {
    if (spent) return overProbes()
    const after = best === undefined ? undefined : unanswered.get(best.index + 1n)
    const failure = (after ?? [...unanswered].find(([index]) => wanted(index))?.[1])?.failure
    if (failure !== undefined) return failure
    return new ResolutionError('unavailable', floor === undefined ? 'no endpoint has an update of this feed' : `no endpoint has update ${String(floor)} of this feed, which was seen before`)
  }

  const cut = (): void => { wake?.() }
  signal.addEventListener('abort', cut, { once: true })

  try {
    ask(base)
    ask(base + 1n)
    void search.guess.then((guess) => { arrive({ guess }) }) // orivon:floating-ok -- the guess (feed.ts indexGuess) answers undefined for every failure
    for (;;) {
      if (signal.aborted) throw new ResolutionError('unavailable', 'aborted')
      // Every answer in hand is taken before anything is asked, so nothing is asked that one of them makes pointless.
      for (let next = arrivals.shift(); next !== undefined; next = arrivals.shift()) take(next)
      if (best !== undefined && end() === best.index + 1n) return best
      retry()
      if (best !== undefined) plan(best.index)
      if (flying.size === 0 && (best !== undefined || guessSettled)) throw stuck()
      if (arrivals.length === 0 && !signal.aborted) await new Promise<void>((resolve) => { wake = resolve })
      wake = undefined
    }
  } finally {
    signal.removeEventListener('abort', cut)
    cancel(() => true)
  }
}
