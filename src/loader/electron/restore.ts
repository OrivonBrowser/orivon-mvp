// The installed apps served again at a start (ADR-0007): every origin the profile holds a pin for registers its serving,
// several at a time, so a previously installed app works with no page having to call `Loader.load()` first. One origin
// is `serve.ts`'s work; this file is the pool that runs it over all of them, and the prune of superseded files that
// follows once the start has ended.

import type { Broker } from '../../broker/broker-contracts.js'
import { parsePinRecord } from '../../broker/policy/pin.js'
import type { PinRecord } from '../../broker/policy/pin.js'
import type { LoaderStorage } from '../cache/storage.js'
import { mapBounded } from '../fetch/bounded.js'
import type { LibrarySource } from '../serve/library-route.js'
import { resolveBundleAtStart } from '../serve/serve.js'
import { deferTreeVerification } from './deferred-verification.js'
import { installServesSoFar, isOriginPinnedSync, registerServingFor, servedByInstallAfter, serveResolved, servesSupersededFiles } from './serve.js'

/** How long a restore runs before one line names the origins not served yet. Nothing bounds the wait itself. */
const SLOW_RESTORE_MS = 10_000

/** How long the prune's task is waited for before the steps after it go on. An app still queued is pruned when its queue is free. */
const PRUNE_WAIT_MS = 10_000

/** One origin's outcome from `restorePinnedServing`, for the caller's own logging/tests. */
export interface RestoredOrigin {
  readonly origin: string
  readonly ok: boolean
}

/** How many origins are served at once, and from when more are: the loader knows nothing of what the signal is. */
export interface RestoreWidth {
  /** At once from the start of the restore. Never below one. */
  readonly width: number
  /** At once from the moment `widenWhen` settles, when both are given (`widenWhen` never rejects). */
  readonly widerTo?: number
  readonly widenWhen?: Promise<unknown>
}

/** Runs `task` after every task already queued for `origin`, and gives back what it gave (`install/origin-queue.ts`'s `withOriginQueue`, which the loader does not import). */
export type InOriginQueue = <T>(origin: string, task: () => Promise<T>) => Promise<T>

/** Where the prune after the start finds what to prune: each origin the restore served, with the storage and the bundle it served. Taken (emptied) by `pruneRestoredApps`. */
const awaitingPrune = new Map<string, { readonly storage: LoaderStorage, readonly bundleHash: string }>()

/**
 * One origin's registration at a start, from its pin as the list read it. The pin is checked against itself and its manifest
 * against the pin, which is all that hydrating its grants and registering it need; the rest of its files are hashed before its
 * handler answers anything (`deferred-verification.ts`). An origin marked as failing that check at an earlier start is verified in
 * full first, as an install is. An origin an install served since the pins were listed (`listedAt` installs had served by then) is left
 * as the install made it: the pin the list holds for it may be the older one.
 */
async function restoreServingFor (storage: LoaderStorage, pin: PinRecord, broker: Broker | undefined, libraries: LibrarySource | undefined, listedAt: number): Promise<void> {
  const { origin } = pin
  if (servedByInstallAfter(origin, listedAt)) return
  if (await storage.readFullCheckMark(origin)) {
    await registerServingFor(storage, origin, broker, libraries, { pin, listedAt })
    return
  }
  const resolved = await resolveBundleAtStart(storage, origin, pin)
  if (servedByInstallAfter(origin, listedAt)) return
  await serveResolved(storage, origin, resolved, broker, libraries, resolved.ok ? deferTreeVerification(storage, origin, resolved.pin) : undefined, listedAt)
}

/**
 * For every origin `storage` holds a pin for, registers its serving (`restoreServingFor` above). Called once, at startup, so a
 * previously-installed app is served from cache again without waiting for anything to call `Loader.load()` first.
 *
 * Each origin costs its pin and its manifest, not its files: the files are hashed before the origin's first answer of the run, or
 * sooner by `verifyDeferredTrees`. One origin's failure (a corrupted pin, an unreadable manifest) is logged and does not stop the
 * rest -- the same "one bad entry does not take down everything else" stance `runAfterReady` (main/subsystem-runs.ts) takes for
 * subsystems, applied here per app instead of per subsystem.
 *
 * The origins are served `width.width` at a time, more from `width.widenWhen`, in no order the apps may depend on: each has its own
 * session, its own handler and its own records, and what the origins share (`servedOrigins`, the set announced to the verifier
 * host, the route's turn of each session) is read whole or kept per origin (`DESIGN.md` of `../../main/startup/`). The results are in the
 * order of the list, whatever order the origins finished in.
 *
 * An origin hydrates and is served only when its pin and manifest check out (A158), so what is served and what is actually granted
 * agree from the first request. The files a later pin superseded are not pruned here: `pruneRestoredApps` does it once the start has ended.
 */
export async function restorePinnedServing (storage: LoaderStorage, broker?: Broker, libraries?: LibrarySource, width: RestoreWidth = { width: 1 }, slowAfterMs: number = SLOW_RESTORE_MS): Promise<readonly RestoredOrigin[]> {
  const began = performance.now()
  const listedAt = installServesSoFar()
  const pins = await storage.listPinned()
  let running = 0
  let widest = 0
  const more = width.widerTo !== undefined && width.widenWhen !== undefined && width.widerTo > width.width ? { lanes: width.widerTo - width.width, when: width.widenWhen } : undefined
  const unserved = new Set(pins.map((pin) => pin.origin))
  const slow = setTimeout(() => {
    if (unserved.size > 0) console.warn(`[loader] still serving again after ${String(Math.round(slowAfterMs / 1000))} s: ${[...unserved].join(', ')}`)
  }, slowAfterMs)
  slow.unref()
  const results = await mapBounded(pins, Math.max(1, width.width), async (pin): Promise<RestoredOrigin> => {
    running += 1
    widest = Math.max(widest, running)
    try {
      await restoreServingFor(storage, pin, broker, libraries, listedAt)
      awaitingPrune.set(pin.origin, { storage, bundleHash: pin.bundleHash })
      return { origin: pin.origin, ok: true }
    } catch (error) {
      console.error('[loader] failed to restore cache-serving for', pin.origin, error)
      return { origin: pin.origin, ok: false }
    } finally {
      running -= 1
      unserved.delete(pin.origin)
    }
  }, undefined, more)
  clearTimeout(slow)
  // Served from its pin: an origin whose bundle failed is registered as nothing, so it is not counted.
  const served = results.filter((result) => result.ok && isOriginPinnedSync(result.origin)).length
  console.log(`[loader] ${String(served)} installed apps served again in ${String(Math.round(performance.now() - began))} ms, at most ${String(widest)} at a time`)
  return results
}

/**
 * Deletes the files earlier pins left behind (an install never prunes, `../cache/install.ts`) and any staging a crash left, for each
 * origin `restorePinnedServing` served. It runs once the start has ended, since no start serves a superseded file (`retainedAssets` is
 * empty then), and each origin under its own queue (`inQueue`), so it never meets an install or an update of that origin half done.
 * Every queue is entered at once and only the deletions are chained, one app at a time, so a queue held for minutes delays no other
 * app. An origin whose pin is not the one the restore served is left for the next start: a page still running that build may lazily
 * load one of its old files, and `servedAssets` promises it for the rest of the run. A failure is logged; it costs disk, never
 * correctness.
 *
 * It returns when every app is done, or after `waitMs` with the queues still held named in the log: those apps are pruned when their
 * queue is free, and the closing lines are printed when the last one ends.
 */
export async function pruneRestoredApps (inQueue: InOriginQueue, waitMs: number = PRUNE_WAIT_MS): Promise<void> {
  const owed = [...awaitingPrune]
  awaitingPrune.clear()
  const began = performance.now()
  const waiting = new Set(owed.map(([origin]) => origin))
  let checked = 0
  let removed = 0
  let moved = 0
  let turn: Promise<unknown> = Promise.resolve()
  // The event loop is free between two apps: a key or a message that came meanwhile is served first.
  const pause = async (): Promise<void> => { await new Promise<void>((resolve) => { setImmediate(resolve) }) }
  const inTurn = async <T>(work: () => Promise<T>): Promise<T> => {
    const mine = turn.then(work)
    turn = mine.then(pause, pause)
    return await mine
  }
  const every = Promise.all(owed.map(async ([origin, { storage, bundleHash }]) => {
    try {
      const outcome = await inQueue(origin, async () => await inTurn(async () => await pruneToPin(storage, origin, bundleHash)))
      if (outcome === 'moved') moved += 1
      else if (outcome !== 'kept') {
        checked += 1
        removed += outcome
      }
    } catch (error) {
      console.error('[loader] could not prune superseded files after the start', origin, error)
    } finally {
      waiting.delete(origin)
    }
  })).then(() => {
    if (removed > 0) console.log(`[loader] ${String(removed)} superseded files removed, ${String(checked)} installed apps checked, in ${String(Math.round(performance.now() - began))} ms`)
    if (moved > 0) console.log(`[loader] superseded files of ${String(moved)} apps left for the next start: their pin moved since they were served`)
  })
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      console.warn(`[loader] superseded files not yet removed after ${String(Math.round(waitMs / 1000))} s: ${[...waiting].join(', ')}; each is done when its queue is free`)
      resolve()
    }, waitMs)
    timer.unref()
  })
  await Promise.race([every, late])
  clearTimeout(timer)
}

/**
 * Removes `origin`'s superseded files and says how many: 'moved' when its pin is no longer the one `servedHash` names, 'kept' when
 * it has no pin or this run still serves a file the pin dropped. Staging is swept either way: an area a fetch holds is spared.
 */
async function pruneToPin (storage: LoaderStorage, origin: string, servedHash: string): Promise<number | 'moved' | 'kept'> {
  const pin = parsePinRecord(await storage.readPin(origin))
  let outcome: number | 'moved' | 'kept' = 'kept'
  if (pin !== null && pin.bundleHash !== servedHash) outcome = 'moved'
  else if (pin !== null && !servesSupersededFiles(origin, pin)) outcome = await storage.pruneAssets(origin, pin.assets.map((asset) => asset.path))
  await storage.sweepStaging(origin)
  return outcome
}
