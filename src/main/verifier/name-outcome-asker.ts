// Where the fronts ask the verifier host what a name answers (`../../protocols/name-outcome.ts`), on the route the front travels. Until the
// host's side registers its answer the question is refused, which a front words as "could not work out how to reach this name": a front never
// guesses `content` or `engine` for a name nobody judged. Questions about one host on one route merge into one walk, the walks in flight are
// bounded, and a walk no one waits for any more is told to stop: it keeps its place until the host has stopped it, so what the host walks never
// outgrows the bound. Electron-free: the host's side is wired in by `name-outcome-subsystem.ts`.

import type { NameOutcome } from '../../protocols/name-outcome.js'
import type { TunnelKind } from '../route/route-state.js'

/**
 * What the host answers for `host` on `route`: the tunnel profile a front's requests travel in, or undefined for a front on none (the name front, the
 * relay, the front of the whole browser's tunnel), which the host answers on its own road. `signal` ends when no one waits for the answer any more.
 */
export type NameOutcomeAsker = (host: string, route: TunnelKind | undefined, signal: AbortSignal) => Promise<NameOutcome>

/** How many hosts may be walked at once in all, on every route (*provisional*: a page that names a few dozen hosts at once is a big one, and each walk can ask a resolver and a light client). */
export const MAX_ASKS_IN_FLIGHT = 64

const NOT_CONNECTED = 'the verifier host does not answer for names yet'

/** The walks in flight are full: the question is not asked, and the front says it is busy. */
export class NameOutcomeBusy extends Error {}

/** One walk under way: the answer every question about its host and route waits for, and how many questions wait. */
interface Walk {
  readonly done: Promise<NameOutcome>
  readonly stop: AbortController
  readonly retire: (error: Error) => void
  waiting: number
}

let asker: NameOutcomeAsker | undefined
const walks = new Map<string, Walk>()
/** The walks that were told to stop and have not ended yet: no question joins one, and each still holds a place, as the host may still be walking. */
const stopping = new Set<Walk>()
/** Moves when the list of name resolvers the host walks changes, so that no question joins a walk that began on the list before. */
let generation = 0

/** Registers the verifier host's answer for every front; `undefined` takes it away. Walks begun under the old one are stopped and fail, since what it was asked is no answer of the new one. */
export function setNameOutcomeAsker (next: NameOutcomeAsker | undefined): void {
  asker = next
  const gone = new Error(NOT_CONNECTED)
  for (const walk of [...walks.values(), ...stopping]) {
    walk.retire(gone)
    walk.stop.abort()
  }
  walks.clear()
  stopping.clear()
}

/**
 * Called when the list of name resolvers the host walks changed (a revocation, a reorder, a switch), once the host is told: a question asked from now on starts a walk
 * of its own. A walk under way may already hold the answer of the old list, and the host answers it to the questions it has, never to one that comes after.
 */
export function nameResolversMoved (): void {
  generation += 1
}

/** How many hosts are being walked now, those the host is still stopping included. */
export function pendingNameAsks (): number {
  return walks.size + stopping.size
}

function begin (key: string, host: string, route: TunnelKind | undefined, run: NameOutcomeAsker): Walk {
  const stop = new AbortController()
  let retire: (error: Error) => void = () => {}
  const retired = new Promise<never>((_, reject) => { retire = reject })
  const asked = (async () => await run(host, route, stop.signal))()
  const walk: Walk = { done: Promise.race([asked, retired]), stop, retire, waiting: 0 }
  const over = (): void => { if (walks.get(key) === walk) walks.delete(key); stopping.delete(walk) }
  walk.done.then(over, over)
  return walk
}

/**
 * What the name chain answers for `host` on `route`: the registered answer, or a rejection while none is. A question for a host being walked on that route
 * waits for the walk under way, unless the list of name resolvers changed since it began. `signal` is the connection that asks: when it ends the question is rejected,
 * and the walk is told to stop once no question waits for it.
 */
export async function askNameOutcome (host: string, route: TunnelKind | undefined, signal: AbortSignal): Promise<NameOutcome> {
  const run = asker
  if (run === undefined) throw new Error(NOT_CONNECTED)
  signal.throwIfAborted()
  const key = `${String(generation)}\n${route ?? ''}\n${host}`
  let walk = walks.get(key)
  if (walk === undefined) {
    if (walks.size + stopping.size >= MAX_ASKS_IN_FLIGHT) throw new NameOutcomeBusy('too many names are being looked up')
    walk = begin(key, host, route, run)
    walks.set(key, walk)
  }
  const joined = walk
  joined.waiting += 1
  return await new Promise<NameOutcome>((resolve, reject) => {
    const left = (): void => {
      joined.waiting -= 1
      if (joined.waiting === 0) {
        if (walks.get(key) === joined) {
          walks.delete(key)
          stopping.add(joined)
        }
        joined.stop.abort()
      }
      reject(signal.reason)
    }
    signal.addEventListener('abort', left, { once: true })
    joined.done.then((outcome) => { signal.removeEventListener('abort', left); resolve(outcome) }, (error: unknown) => { signal.removeEventListener('abort', left); reject(error) })
  })
}
