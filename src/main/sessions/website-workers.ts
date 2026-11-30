// What an allowed app must not inherit at its origin: the workers and response caches a website installed there before it was
// the app's, which the shell's check never saw, and those of the build the pin held before an update moved it. It reaches a
// session's storage through the one call it needs, so a unit test needs no Electron, and it keeps one file per origin it has
// cleared, naming the build it cleared the origin for.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { originHash } from '../../broker/grants/origin-hash.js'

/** The part of a session this file uses: an Electron `Session` has it. */
export interface WorkerStorage {
  clearStorageData: (options: { origin: string, storages: Array<'serviceworkers' | 'cachestorage'> }) => Promise<void>
}

/** What a mark says for an origin served the moment a website's page was at it: its workers were cleared for the first visit, and no build is known yet. */
export const SERVED_LIVE = 'live'

/** The name a serving whose pin could not be read gives its build: it matches no build a pin holds. */
const UNVERIFIED_BUILD = 'unverified'

/** Which build each origin's service workers and Cache Storage were last cleared for, so a restart does not clear the app's own and a pin that moved does. */
export interface ClearedOrigins {
  /** The build the origin was last cleared for (`SERVED_LIVE` for a first visit), or undefined when it was not, or the mark names none. */
  clearedFor: (origin: string) => string | undefined
  add: (origin: string, build: string) => void
  /** The origin stopped being served: whatever a website installs from now on is the website's, and the next serving clears it again. */
  forget: (origin: string) => void
}

/** One serving of an app, as the preparer finds it. */
export interface Serving {
  /** `verifier`: read live, the app was a website a moment ago (a first visit). `pin`: served from what the browser keeps. */
  readonly from: 'pin' | 'verifier'
  /** The bundle the pin holds (`PinRecord.bundleHash`): the build whose workers and caches the origin may keep. Not known for a live serving. */
  readonly build: string | undefined
  /** Whether the app runs in a partition of its own, where no website ever installed a worker. */
  readonly ownPartition: boolean
}

/** What a serving did to an origin's workers. */
export interface WorkersPrepared {
  readonly removed: boolean
  /** The pin names another build than the one the origin's workers and caches were cleared for: pages of the earlier build may still be open. */
  readonly moved: boolean
}

/** The name a serving's build goes by in a mark. */
export function buildOf (serving: Serving): string {
  return serving.from === 'pin' ? serving.build ?? UNVERIFIED_BUILD : SERVED_LIVE
}

/** Whether `serving` is of another build than the one `origin`'s workers and caches were cleared for, which is the move of a pin. A first serving, a live one and a mark that names none are not. */
export function pinMoved (cleared: ClearedOrigins, origin: string, serving: Serving): boolean {
  const mark = cleared.clearedFor(origin)
  return serving.from === 'pin' && mark !== undefined && mark !== SERVED_LIVE && mark !== buildOf(serving)
}

/**
 * Drops `origin`'s service workers and Cache Storage in `target`. A worker the website registered would otherwise answer
 * the app's requests with bytes the declared tree was never asked about, and the app registers its own, through the check,
 * on its first load. A worker or a cache of an earlier build would answer them with that build. What the site stored beyond
 * that (its data) stays: one origin has one set of data.
 */
export async function forgetWebsiteWorkers (target: WorkerStorage, origin: string): Promise<void> {
  await target.clearStorageData({ origin, storages: ['serviceworkers', 'cachestorage'] })
}

/**
 * Run before an app is served, with every session its workers may be in (`targets`: for an app that runs where websites run, the
 * shared one, the profile its entry names and any profile it has storage in; for one in a partition of its own, that partition).
 * Served live, the app was a website a moment ago (a first visit), so the workers go every time. Served from its pin they go when the
 * origin's mark does not name the pin's build: at a start after another build was served, for an app that moved to these sessions
 * from a partition of its own (it finds the website's workers there already), and when an update moved the pin. After a first
 * serving, or one the live serving cleared for, the mark names the build and the app's own workers, registered after, are left
 * alone. A pin that moved leaves the mark on the earlier build, in a partition of its own as where websites run: the pages of that
 * build are still open, and the settling (`./worker-settle.ts`) removes again once they are gone, and marks the build then.
 */
export async function prepareWebsiteWorkers (targets: readonly WorkerStorage[], origin: string, serving: Serving, cleared: ClearedOrigins): Promise<WorkersPrepared> {
  const mark = cleared.clearedFor(origin)
  const build = buildOf(serving)
  if (serving.from === 'pin') {
    if (mark === build) return { removed: false, moved: false }
    // The live serving cleared this origin for the pin it led to, and an app in a partition of its own had no website's workers to clear.
    if (mark === SERVED_LIVE || (mark === undefined && serving.ownPartition)) {
      cleared.add(origin, build)
      return { removed: false, moved: false }
    }
  }
  const moved = pinMoved(cleared, origin, serving)
  for (const target of targets) await forgetWebsiteWorkers(target, origin)
  if (!moved) cleared.add(origin, build)
  return { removed: true, moved }
}

/** Where the marks are kept, one file per origin. A directory of an earlier shape is never read, since its marks were written before the worker-script guard or name no build, and it is removed at a start. */
export const CLEARED_MARKS_DIRECTORY = 'website-workers-cleared-v3'
export const LEGACY_CLEARED_MARKS_DIRECTORIES: readonly string[] = ['website-workers-cleared', 'website-workers-cleared-v2']

/** The cleared origins as files in `directory`, named by the origin's hash and holding the build the origin was cleared for. */
export function clearedOriginsIn (directory: string): ClearedOrigins {
  return {
    clearedFor: (origin) => {
      try {
        const build = readFileSync(join(directory, originHash(origin)), 'utf8').trim()
        return build === '' ? undefined : build
      } catch {
        return undefined
      }
    },
    add: (origin, build) => {
      // A mark that cannot be written only means the next start clears again.
      try {
        mkdirSync(directory, { recursive: true })
        writeFileSync(join(directory, originHash(origin)), build)
      } catch {
        // Nothing to do: serving the app does not wait on a file.
      }
    },
    forget: (origin) => {
      // A mark that stays only means the next serving from the pin clears nothing it should have: so it is the one failure that is told.
      try {
        rmSync(join(directory, originHash(origin)), { force: true })
      } catch (error) {
        console.error('[sessions] could not forget that a website\'s workers were cleared:', error)
      }
    }
  }
}

/** The cleared origins of a session that keeps nothing on disk. */
export function clearedOriginsInMemory (): ClearedOrigins {
  const cleared = new Map<string, string>()
  return { clearedFor: (origin) => cleared.get(origin), add: (origin, build) => { cleared.set(origin, build) }, forget: (origin) => { cleared.delete(origin) } }
}
