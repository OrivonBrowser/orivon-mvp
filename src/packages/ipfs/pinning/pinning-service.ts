// Keeping a published folder at the person's pinning service, and saying whether the service holds it. Three acts, each ending in a word and never
// in a throw: ask the service to keep a folder (after the announce has succeeded), ask it to let one go, and read what it holds. `pinned` is shown only
// when the service lists a pin for exactly that content id as pinned and, if the person gave the service's gateway, the gateway serves the folder's first block.

import { CID_BATCH, FAILURE_WORDS, createPinWire, madeByOrivon } from './pin-wire.js'
import type { Fetch, PinStatusName, PinWire, WirePin } from './pin-wire.js'
import { verifyRoot } from './gateway-check.js'
import type { PinningConnection, PinningSettings } from './pinning-connection.js'
import type { PinFailureKind, ReleaseOutcome } from '../../../main/announce/pin-port.js'

export type KeepOutcome = 'asked' | 'already-held' | 'different-content' | 'no-service' | PinFailureKind
export type PinState = 'none' | 'queued' | 'pinning' | 'pinned' | 'failed' | 'unknown'

/** What is shown of one folder: its state at the service, and in words why, when the state needs them. */
export interface PinReading {
  readonly state: PinState
  readonly reason?: string
}

/** The most folders read in one call; the rest are told as unknown. */
export const MAX_CHECKED = 64
/** How long a reading stays: one that is final, and one that is not. */
export const FINAL_CACHE_MS = 60_000
export const PENDING_CACHE_MS = 3000

export const DIFFERENT_WORDS = 'the service answered about a different content id than this folder'
export const GATEWAY_WRONG_WORDS = "the service's gateway answered other bytes than the first block of this folder"
export const GATEWAY_WAIT_WORDS = "the service says it holds this folder, and its gateway has not served the first block yet"
export const TOO_MANY_WORDS = 'too many folders to read the service about at once'
const FAILED_WORDS = 'the service could not keep it'
export const UNCHECKED_WORDS = 'it could not be checked whether another site still keeps it'

/** What the page answers to the browser's asks: the acts of `PINNING_0_1`, each ending in a word and never in a throw. Which folders another site still keeps is the browser's to say, so `release` takes only the folders it has cleared. */
export interface PinningActs {
  /** The host of the service, or undefined when none is set. */
  name: () => Promise<string | undefined>
  keep: (cid: string, origins: readonly string[], signal?: AbortSignal) => Promise<KeepOutcome>
  /** Asks the service to let go of the pins the browser made of each of these folders (never one the person made). */
  release: (cids: readonly string[], signal?: AbortSignal) => Promise<ReleaseOutcome>
  states: (cids: readonly string[], signal?: AbortSignal) => Promise<ReadonlyMap<string, PinReading>>
}

export interface PinningServiceDeps {
  readonly connection: Pick<PinningConnection, 'get' | 'view'>
  /** The `fetch` for requests to the origin of `url`, held to that origin and never following a redirect. */
  readonly fetchFor: (url: string) => Fetch
  readonly now: () => number
  /** Replaces how long a reading stays, for a test. */
  readonly cacheMs?: number
}

/** What would be said when the service may still hold a copy of a folder it was asked to let go of; undefined when it does not. Nothing in the browser asks a release now. */
export function stillHeldWords (outcome: ReleaseOutcome): string | undefined {
  if (outcome === 'released' || outcome === 'nothing-held' || outcome === 'no-service' || outcome === 'kept-for-another') return undefined
  return `the pinning service may still hold a copy: ${outcome === 'unchecked' ? UNCHECKED_WORDS : FAILURE_WORDS[outcome]}`
}

const RANK: Readonly<Record<PinStatusName, number>> = { failed: 0, queued: 1, pinning: 2, pinned: 3 }
/** The most refusals remembered at once; the oldest goes first. */
const MAX_REFUSALS = 256

export function createPinningService (deps: PinningServiceDeps): PinningActs {
  const { connection } = deps
  const readings = new Map<string, { readonly at: number, readonly reading: PinReading }>()
  /** Why the service did not take the last ask for a folder, until the next ask. */
  const refusals = new Map<string, string>()

  const wireOf = (settings: PinningSettings): PinWire => createPinWire({ fetch: deps.fetchFor(settings.url), base: settings.url, token: settings.token })
  const staysMs = (reading: PinReading): number => deps.cacheMs ?? (reading.state === 'pinned' || reading.state === 'none' ? FINAL_CACHE_MS : PENDING_CACHE_MS)

  /** The reading of one folder from the pins the service listed for it. */
  async function readOne (settings: PinningSettings, cid: string, pins: readonly WirePin[], foreign: boolean, signal: AbortSignal | undefined): Promise<PinReading> {
    const mine = pins.filter((pin) => pin.cid === cid)
    const best = mine.reduce<WirePin | undefined>((top, pin) => top === undefined || RANK[pin.status] > RANK[top.status] ? pin : top, undefined)
    if (best === undefined) return foreign ? { state: 'unknown', reason: DIFFERENT_WORDS } : { state: 'none' }
    if (best.status === 'failed') return { state: 'failed', reason: best.detail ?? FAILED_WORDS }
    if (best.status !== 'pinned') return { state: best.status }
    if (settings.gateway === undefined) return { state: 'pinned' }
    const verdict = await verifyRoot(deps.fetchFor(settings.gateway), settings.gateway, cid, signal)
    if (verdict === 'held') return { state: 'pinned' }
    return verdict === 'wrong' ? { state: 'failed', reason: GATEWAY_WRONG_WORDS } : { state: 'pinning', reason: GATEWAY_WAIT_WORDS }
  }

  /**
   * Removes the pins the browser made of these folders at the service: `released` when any was, `nothing-held` when none, the first failure otherwise. A pin the
   * person made at the service for the same folder is not the browser's, and stays.
   */
  async function removeAll (settings: PinningSettings, free: ReadonlySet<string>, signal: AbortSignal | undefined): Promise<ReleaseOutcome> {
    const wire = wireOf(settings)
    const cids = [...free]
    let removed = 0
    for (let from = 0; from < cids.length; from += CID_BATCH) {
      const found = await wire.find(cids.slice(from, from + CID_BATCH), signal)
      if (!found.ok) return found.failure.kind
      for (const pin of found.value.filter((item) => free.has(item.cid) && madeByOrivon(item))) {
        const gone = await wire.remove(pin.requestId, signal)
        if (!gone.ok) return gone.failure.kind
        removed += 1
      }
    }
    return removed === 0 ? 'nothing-held' : 'released'
  }

  async function releaseMany (cids: readonly string[], signal: AbortSignal | undefined): Promise<ReleaseOutcome> {
    const settings = await connection.get()
    if (settings === undefined) return 'no-service'
    const free = new Set(cids)
    const outcome = await removeAll(settings, free, signal)
    // A folder left where it is keeps the reading it had.
    for (const cid of free) { readings.delete(cid); refusals.delete(cid) }
    return outcome
  }

  return {
    name: async () => (await connection.view()).host,

    async keep (cid, origins, signal) {
      let words: string | undefined
      const outcome = await (async (): Promise<KeepOutcome> => {
        const settings = await connection.get()
        if (settings === undefined) return 'no-service'
        const wire = wireOf(settings)
        const found = await wire.find([cid], signal)
        if (!found.ok) { words = found.failure.words; return found.failure.kind }
        const mine = found.value.filter((pin) => pin.cid === cid)
        if (mine.some((pin) => pin.status !== 'failed')) return 'already-held'
        for (const stale of mine.filter(madeByOrivon)) {
          const gone = await wire.remove(stale.requestId, signal)
          if (!gone.ok) { words = gone.failure.words; return gone.failure.kind }
        }
        const added = await wire.add(cid, origins, signal)
        if (!added.ok) { words = added.failure.words; return added.failure.kind }
        if (added.value.cid === cid) return 'asked'
        await wire.remove(added.value.requestId, signal)
        words = DIFFERENT_WORDS
        return 'different-content'
      })()
      readings.delete(cid)
      refusals.delete(cid)
      if (words !== undefined) {
        refusals.set(cid, words)
        for (const oldest of refusals.keys()) {
          if (refusals.size <= MAX_REFUSALS) break
          refusals.delete(oldest)
        }
      }
      return outcome
    },

    release: async (cids, signal) => await releaseMany(cids, signal),

    async states (cids, signal) {
      const out = new Map<string, PinReading>()
      const settings = await connection.get()
      const finish = (cid: string, reading: PinReading): void => { out.set(cid, reading) }
      if (settings === undefined) {
        for (const cid of cids) finish(cid, { state: 'none' })
        return out
      }
      const wire = wireOf(settings)
      const due: string[] = []
      for (const cid of cids.slice(0, MAX_CHECKED)) {
        const kept = readings.get(cid)
        if (kept !== undefined && deps.now() - kept.at < staysMs(kept.reading)) finish(cid, kept.reading)
        else due.push(cid)
      }
      for (const cid of cids.slice(MAX_CHECKED)) finish(cid, { state: 'unknown', reason: TOO_MANY_WORDS })
      for (let from = 0; from < due.length; from += CID_BATCH) {
        const batch = due.slice(from, from + CID_BATCH)
        const found = await wire.find(batch, signal)
        const asked = new Set(batch)
        for (const cid of batch) {
          const read: PinReading = found.ok
            ? await readOne(settings, cid, found.value, found.value.some((pin) => !asked.has(pin.cid)), signal)
            : { state: 'unknown', reason: found.failure.words }
          const refused = refusals.get(cid)
          const reading: PinReading = read.state === 'none' && refused !== undefined ? { state: 'failed', reason: refused } : read
          if (found.ok || found.failure.kind !== 'timeout') readings.set(cid, { at: deps.now(), reading })
          finish(cid, reading)
        }
      }
      return new Map(cids.map((cid) => [cid, out.get(cid) ?? { state: 'unknown' as const }]))
    }
  }
}
