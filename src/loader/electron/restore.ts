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
import { installServesSoFar, registerServingFor, servedByInstallAfter, serveResolved, servesSupersededFiles } from './serve.js'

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
    await registerServingFor(storage, origin, broker, libraries, pin)
    return
  }
  const resolved = await resolveBundleAtStart(storage, origin, pin)
  await serveResolved(storage, origin, resolved, broker, libraries, resolved.ok ? deferTreeVerification(storage, origin, resolved.pin) : undefined)
}

/**
 * For every origin `storage` holds a pin for, registers its serving (`restoreServingFor` above). Called once, at startup, so a
 * previously-installed app is served from cache again without waiting for anything to call `Loader.load()` first.
 *
 * Each origin costs its pin and its manifest, not its files: the files are hashed before the origin's first answer of the run, or
 * sooner by `verifyDeferredTrees`. One origin's failure (a corrupted pin, an unreadable manifest) is logged and does not stop the
 * rest -- the same "one bad entry does not take down everything else" stance `runAfterReady` (main/subsystem-run.ts) takes for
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
export async function restorePinnedServing (storage: LoaderStorage, broker?: Broker, libraries?: LibrarySource, width: RestoreWidth = { width: 1 }): Promise<readonly RestoredOrigin[]> {
  const began = performance.now()
  const listedAt = installServesSoFar()
  const pins = await storage.listPinned()
  let running = 0
  let widest = 0
  const more = width.widerTo !== undefined && width.widenWhen !== undefined && width.widerTo > width.width ? { lanes: width.widerTo - width.width, when: width.widenWhen } : undefined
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
    }
  }, undefined, more)
  console.log(`[loader] ${String(results.filter((result) => result.ok).length)} installed apps served again in ${String(Math.round(performance.now() - began))} ms, at most ${String(widest)} at a time`)
  return results
}

/**
 * Deletes the files earlier pins left behind (an install never prunes, `../cache/install.ts`) and any staging a crash left, for each
 * origin `restorePinnedServing` served. It runs once the start has ended, since no start serves a superseded file (`retainedAssets` is
 * empty then), and each origin under its own queue (`inQueue`), so it never meets an install or an update of that origin half done. An
 * origin whose pin is not the one the restore served is left for the next start: a page still running that build may lazily load one
 * of its old files, and `servedAssets` promises it for the rest of the run. A failure is logged; it costs disk, never correctness.
 */
export async function pruneRestoredApps (inQueue: InOriginQueue): Promise<void> {
  const owed = [...awaitingPrune]
  awaitingPrune.clear()
  const began = performance.now()
  let pruned = 0
  let left = 0
  for (const [origin, { storage, bundleHash }] of owed) {
    try {
      if (await inQueue(origin, async () => await pruneToPin(storage, origin, bundleHash))) pruned += 1
      else left += 1
    } catch (error) {
      console.error('[loader] could not prune superseded files after the start', origin, error)
    }
    // The event loop is free between two apps: a key or a message that came meanwhile is served first.
    await new Promise<void>((resolve) => { setImmediate(resolve) })
  }
  console.log(`[loader] superseded files of ${String(pruned)} apps removed in ${String(Math.round(performance.now() - began))} ms`)
  if (left > 0) console.log(`[loader] superseded files of ${String(left)} apps left for the next start: their pin moved since they were served`)
}

/** Whether `origin`'s superseded files were removed: false when its pin is no longer the one `servedHash` names, or this run still serves a file the pin dropped. Staging is swept either way: an area a fetch holds is spared. */
async function pruneToPin (storage: LoaderStorage, origin: string, servedHash: string): Promise<boolean> {
  const pin = parsePinRecord(await storage.readPin(origin))
  const prune = pin !== null && pin.bundleHash === servedHash && !servesSupersededFiles(origin, pin)
  if (prune) await storage.pruneAssets(origin, pin.assets.map((asset) => asset.path))
  await storage.sweepStaging(origin)
  return prune
}
