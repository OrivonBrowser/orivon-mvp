// The worker host: starts a Bare worker for a page that may hold the grant, after its gates in a fixed order, and stops it the
// moment a gate stops holding. A refusal names its gate. Electron-free: every fact comes in through `deps`, and
// `bare-subsystem.ts` supplies the real ones. `startBareWorker`, `bareWorkerPaths` and `stopBareWorkers` at the end are the
// three functions the broker calls.
import { join, sep } from 'node:path'
import { nodeFs } from '../../broker/adapters/node-fs-adapter.js'
import { appDataRoot } from '../../broker/grants/origin-hash.js'
import type { BareExit, BarePaths, BareWorkerCapability, Limits } from '../../contracts/index.js'
import { isLoopbackHost } from '../../broker/policy/origin.js'
import type { PageTracker } from '../children/page-tracker.js'
import type { DialogCaller } from '../consent/request-grant.js'
import { startBareProcess, stopBareProcess } from './bare-process.js'
import type { StartOptions, StartResult, StartedProcess } from './bare-process.js'
import { PRUNE_AFTER_MS, packFolderProblem, packPathProblem, preparePack } from './pack.js'
import type { PackSource } from './pack.js'

export type BareRefusal = { readonly code: 'denied' | 'unavailable' | 'invalid', readonly gate: string, readonly message: string }

export type BareRuntime =
  | { readonly ok: true, readonly path: string, readonly version: string }
  | { readonly ok: false, readonly reason: 'unsupported-platform' | 'missing' | 'mismatch' | 'store-install', readonly detail: string }

/** Why a worker was stopped by Orivon rather than by itself; `released` is the page that started it letting go of it. */
export type StopReason = 'revoked' | 'unlisted' | 'route' | 'last-page' | 'quit' | 'released'

/** What the broker hands a page: the process, and why Orivon stopped it once it did (`closed` rejects `'revoked'` for the first two). */
export interface BareProcess extends StartedProcess {
  /** The stop order for this one worker: the IPC stream is closed, and after `LIMITS.bareStopGraceMs` its process tree is killed. Resolves once it has exited. */
  stop (): Promise<void>
  /** Why Orivon stopped it; undefined while it runs, and when it ended by itself or by the page's own `kill()`. */
  stopReason (): StopReason | undefined
  /**
   * Calls `listener` with the reason the moment Orivon begins to stop this worker, before its IPC stream is closed, so the
   * page can be told of a revocation while the worker is still running: a Bare worker leaves as soon as that stream closes.
   * A stop that has already begun is told at once. The page letting go (`released`) is a stop too, and the listener decides
   * what it is told.
   */
  onStopping (listener: (reason: StopReason) => void): void
}

/** What an app's manifest declares under `capabilities.bare.worker`. */
export type WorkerDeclaration = BareWorkerCapability

/** Who an origin is to the host: a publisher's app the allow-list names, or a page on this computer. */
export type OriginKind = 'listed' | 'loopback'

export interface RunningWorker {
  readonly kind: OriginKind
  /** The listed publisher key; null on this computer. */
  readonly key: string | null
  readonly entry: string
  readonly pid: number | undefined
  readonly startedAt: number
}

export interface RefusalRecord {
  readonly at: number
  readonly kind: OriginKind | 'other'
  readonly gate: string
  readonly code: BareRefusal['code']
}

export interface BareWorkerHostDeps {
  readonly consent: {
    granted (origin: string): boolean
    ask (origin: string, caller: DialogCaller | undefined): Promise<boolean>
    onRevoked (listener: (origin: string) => void): () => void
  }
  readonly allowList: {
    listedKeyOf (origin: string): string | null
    onChange (listener: () => void): () => void
  }
  /** Why a listed app's files or its page are not what its key names, or undefined (`reader-gate.ts`). */
  readonly readerRefusal: (origin: string, caller: DialogCaller | undefined) => Promise<Pick<BareRefusal, 'code' | 'message'> | undefined>
  /** The sentence for why a route or proxy applies to `origin` now, or undefined (`route-gate.ts`). */
  readonly routeRefusal: (origin: string) => Promise<string | undefined>
  /** Calls the listener when any route changed; returns the way to stop. */
  readonly onRouteChange: (listener: () => void) => () => void
  readonly runtime: () => Promise<BareRuntime>
  /** What the origin's manifest declares, or undefined when it declares no worker. */
  readonly declaration: (origin: string) => Promise<WorkerDeclaration | undefined>
  readonly packSource: (origin: string, kind: OriginKind, folder: string) => PackSource
  readonly userDataPath: string
  /** `LIMITS`, or what a test needs of it. */
  readonly limits: Readonly<Record<keyof Pick<Limits, 'barePackMaxFiles' | 'barePackMaxBytes' | 'bareStopGraceMs' | 'bareWorkers'>, number>>
  readonly pages: Pick<PageTracker, 'countAt' | 'onceEmpty'>
  readonly startProcess?: (options: StartOptions) => Promise<StartResult>
  readonly stopProcess?: (worker: StartedProcess, graceMs: number) => Promise<BareExit>
  readonly now?: () => number
  readonly log?: (line: string) => void
}

export interface BareWorkerHost {
  /** `abandoned` aborts when the page no longer waits for the answer: no process is started for it. */
  start (origin: string, entry: string, args: readonly string[], caller: DialogCaller | undefined, abandoned?: AbortSignal): Promise<BareProcess | BareRefusal>
  paths (origin: string, caller: DialogCaller | undefined): Promise<BarePaths | BareRefusal>
  stop (origin: string, reason: StopReason): Promise<void>
  stopAll (reason: StopReason): Promise<void>
  running (): readonly RunningWorker[]
  refusals (): readonly RefusalRecord[]
  /** Ends every watch this host holds; running workers are left to `stopAll`. */
  dispose (): void
}

const MAX_ARGS = 256
const MAX_ARGS_CHARS = 30_000
const REFUSALS_KEPT = 16
/** How often the route is looked at again while a worker runs: a proxy the system turns on, or the whole browser's tunnel for a page on this computer, raise no event. */
export const ROUTE_RECHECK_MS = 10_000

interface Held extends RunningWorker {
  readonly origin: string
  readonly process: StartedProcess
  readonly packName: string
  reason: StopReason | undefined
  stopping: Promise<void> | undefined
  /** Told why the stop began, once, before the IPC stream closes. */
  readonly stoppingListeners: Array<(reason: StopReason) => void>
}

const refusal = (code: BareRefusal['code'], gate: string, message: string): BareRefusal => ({ code, gate, message })

function loopbackOrigin (origin: string): boolean {
  try {
    const url = new URL(origin)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === origin && isLoopbackHost(url.hostname)
  } catch {
    return false
  }
}

function argumentProblem (args: unknown): string | undefined {
  if (!Array.isArray(args) || args.length > MAX_ARGS) return `the arguments are not a list of at most ${String(MAX_ARGS)} strings`
  let chars = 0
  for (const arg of args as unknown[]) {
    if (typeof arg !== 'string' || arg.includes('\0')) return 'an argument is not a string, or holds a NUL'
    chars += arg.length + 1
  }
  return chars > MAX_ARGS_CHARS ? `the arguments are over ${String(MAX_ARGS_CHARS)} characters in all` : undefined
}

export function createBareWorkerHost (deps: BareWorkerHostDeps): BareWorkerHost {
  const now = deps.now ?? Date.now
  const log = deps.log ?? ((line: string): void => { console.warn(line) })
  const startProcess = deps.startProcess ?? startBareProcess
  const stopProcess = deps.stopProcess ?? stopBareProcess
  const held = new Set<Held>()
  const watching = new Map<string, () => void>()
  const refused: RefusalRecord[] = []
  /** Starts of an origin that hold a place under the limit and are not yet in `held`. */
  const starting = new Map<string, number>()
  const files = nodeFs(deps.userDataPath)
  let closed = false
  let recheck: ReturnType<typeof setInterval> | undefined

  const kindOf = (origin: string): OriginKind | undefined => loopbackOrigin(origin) ? 'loopback' : deps.allowList.listedKeyOf(origin) === null ? undefined : 'listed'

  function refuse (origin: string, code: BareRefusal['code'], gate: string, message: string): BareRefusal {
    refused.push({ at: now(), kind: kindOf(origin) ?? 'other', gate, code })
    if (refused.length > REFUSALS_KEPT) refused.shift()
    log(`[bare] a worker was refused at the ${gate} gate (${code}): ${message}`)
    return refusal(code, gate, message)
  }

  /** Gate 1: what the origin is, and the person's "off". Nothing is asked here. */
  function originGate (origin: string): BareRefusal | OriginKind {
    if (closed) return refuse(origin, 'unavailable', 'host', 'the worker host is stopping')
    const kind = kindOf(origin)
    if (kind === undefined) return refuse(origin, 'denied', 'consent', 'only an app published under a listed key, or a page on this computer, may run a worker')
    if (kind === 'listed' && !deps.consent.granted(origin)) return refuse(origin, 'denied', 'consent', 'running a worker is turned off for this app')
    return kind
  }

  /** A listed app holds its pre-grant only for files the browser's own reader read. A page on this computer is asked about instead, whoever serves it. */
  async function readerGate (origin: string, kind: OriginKind, caller: DialogCaller | undefined): Promise<BareRefusal | undefined> {
    const refused = kind === 'listed' ? await deps.readerRefusal(origin, caller) : undefined
    return refused === undefined ? undefined : refuse(origin, refused.code, 'reader', refused.message)
  }

  /** Who read the app, the route, the runtime and the manifest: everything a question to the person would be pointless without. */
  async function environmentGates (origin: string, kind: OriginKind, caller: DialogCaller | undefined): Promise<BareRefusal | { readonly runtimePath: string, readonly declared: WorkerDeclaration }> {
    const reader = await readerGate(origin, kind, caller)
    if (reader !== undefined) return reader
    const route = await deps.routeRefusal(origin)
    if (route !== undefined) return refuse(origin, 'unavailable', 'route', route)
    const runtime = await deps.runtime()
    if (!runtime.ok) return refuse(origin, 'unavailable', 'runtime', `the Bare runtime is not available (${runtime.reason}): ${runtime.detail}`)
    const declared = await deps.declaration(origin)
    if (declared === undefined) return refuse(origin, 'invalid', 'entry', 'the app\'s manifest declares no bare.worker')
    const folderProblem = packFolderProblem(declared.pack)
    return folderProblem === undefined ? { runtimePath: runtime.path, declared } : refuse(origin, 'invalid', 'entry', folderProblem)
  }

  /** The question to a page on this computer (the consent asks only when it must). A listed app is never asked. */
  async function questionGate (origin: string, kind: OriginKind, caller: DialogCaller | undefined): Promise<BareRefusal | undefined> {
    if (kind === 'listed' || await deps.consent.ask(origin, caller)) return undefined
    return refuse(origin, 'denied', 'consent', 'the person did not allow this page to run a program on this computer')
  }

  /** What may have gone during a wait, read with no wait after: the host, the page's call, the grant and the listing. */
  function withdrawn (origin: string, kind: OriginKind, abandoned: AbortSignal | undefined): { readonly reason: StopReason, readonly refusal: () => BareRefusal } | undefined {
    if (closed) return { reason: 'quit', refusal: () => refuse(origin, 'unavailable', 'host', 'the worker host is stopping') }
    if (abandoned?.aborted === true) return { reason: 'released', refusal: () => refuse(origin, 'unavailable', 'abandoned', 'the page stopped waiting for the worker') }
    const listed = kindOf(origin) === kind
    if (listed && deps.consent.granted(origin)) return undefined
    return { reason: listed ? 'revoked' : 'unlisted', refusal: () => refuse(origin, 'denied', 'consent', 'the grant was withdrawn while the worker was being prepared') }
  }

  /** Looked at just before the process starts: who read the files the pack was made from, the route, and last the grant, so no wait follows it. */
  async function stillHolds (origin: string, kind: OriginKind, caller: DialogCaller | undefined, abandoned: AbortSignal | undefined): Promise<BareRefusal | undefined> {
    const reader = await readerGate(origin, kind, caller)
    if (reader !== undefined) return reader
    const route = await deps.routeRefusal(origin)
    if (route !== undefined) return refuse(origin, 'unavailable', 'route', route)
    return withdrawn(origin, kind, abandoned)?.refusal()
  }

  /** Takes one of the origin's places under the limit, or undefined when all are taken. The returned function frees it, once. */
  function reserve (origin: string): (() => void) | undefined {
    const running = [...held].filter((worker) => worker.origin === origin).length
    const taken = starting.get(origin) ?? 0
    if (running + taken >= deps.limits.bareWorkers) return undefined
    starting.set(origin, taken + 1)
    let mine = true
    return () => {
      if (!mine) return
      mine = false
      const left = (starting.get(origin) ?? 1) - 1
      if (left > 0) starting.set(origin, left)
      else starting.delete(origin)
    }
  }

  function stopWorker (worker: Held, reason: StopReason): Promise<void> {
    if (worker.stopping !== undefined) return worker.stopping
    worker.reason = reason
    log(`[bare] stopping a worker (${reason}), pid ${String(worker.process.pid)}`)
    worker.stopping = (async () => {
      // A listener may stop this worker again (the page's revocation ends its handle, which asks the host to stop it), so
      // they run once `worker.stopping` is set, and before the process is touched.
      await Promise.resolve()
      for (const listener of worker.stoppingListeners.splice(0)) {
        try {
          listener(reason)
        } catch (error) {
          log(`[bare] telling a worker's page that it is being stopped failed: ${String(error)}`)
        }
      }
      await stopProcess(worker.process, deps.limits.bareStopGraceMs)
    })()
    return worker.stopping
  }

  async function stop (origin: string, reason: StopReason): Promise<void> {
    const targets = [...held].filter((worker) => worker.origin === origin)
    await Promise.all(targets.map(async (worker) => { await stopWorker(worker, reason) }))
  }

  const forget = (origin: string): void => {
    watching.get(origin)?.()
    watching.delete(origin)
  }

  function watchLastPage (origin: string): void {
    if (deps.pages.countAt(origin) === 0) {
      void stop(origin, 'last-page').catch((error: unknown) => { log(`[bare] stopping at the last page failed: ${String(error)}`) })
      return
    }
    if (watching.has(origin)) return
    watching.set(origin, deps.pages.onceEmpty(origin, () => {
      watching.delete(origin)
      void stop(origin, 'last-page').catch((error: unknown) => { log(`[bare] stopping at the last page failed: ${String(error)}`) })
    }))
  }

  async function startGated (origin: string, entry: string, args: readonly string[], caller: DialogCaller | undefined, abandoned: AbortSignal | undefined, releases: Array<() => void>): Promise<BareProcess | BareRefusal> {
    const kind = originGate(origin)
    if (typeof kind !== 'string') return kind
    const problem = argumentProblem(args)
    if (problem !== undefined) return refuse(origin, 'invalid', 'entry', problem)
    // The place is taken before the first wait, so starts made together cannot all pass the limit; the refusal keeps its turn.
    const free = reserve(origin)
    if (free !== undefined) releases.push(free)
    const environment = await environmentGates(origin, kind, caller)
    if ('gate' in environment) return environment
    const { runtimePath, declared } = environment
    const entryProblem = packPathProblem(entry)
    if (entryProblem !== undefined) return refuse(origin, 'invalid', 'entry', entryProblem)
    if (!declared.entries.includes(entry)) return refuse(origin, 'invalid', 'entry', 'this entry is not one the app\'s manifest lists')
    if (free === undefined) return refuse(origin, 'unavailable', 'limit', `this app already runs ${String(deps.limits.bareWorkers)} workers`)
    const unanswered = await questionGate(origin, kind, caller)
    if (unanswered !== undefined) return unanswered
    if (kind === 'loopback') {
      // The yes covers the manifest as it was when it was given, which may not be the one read before the question.
      const now = await deps.declaration(origin)
      if (now?.pack !== declared.pack || !now.entries.includes(entry)) return refuse(origin, 'invalid', 'entry', 'the app\'s manifest changed while the person was being asked')
    }
    const gone = withdrawn(origin, kind, abandoned)
    if (gone !== undefined) return gone.refusal()
    const packNames = (): string[] => [...held].filter((worker) => worker.origin === origin).map((worker) => worker.packName)
    const prepared = await preparePack(
      deps.packSource(origin, kind, declared.pack),
      join(appDataRoot(deps.userDataPath, origin), 'native'),
      { maxFiles: deps.limits.barePackMaxFiles, maxBytes: deps.limits.barePackMaxBytes },
      packNames,
      // A dev server writes a new pack at every build, so only a listed app's earlier folders are kept a while.
      { pruneAfterMs: kind === 'loopback' ? 0 : PRUNE_AFTER_MS, onHold: (release) => { releases.push(release) } }
    )
    if (!prepared.ok) return refuse(origin, 'invalid', 'pack', prepared.message)
    if (!prepared.pack.files.some((file) => file.path === entry)) return refuse(origin, 'invalid', 'pack', 'the pack does not hold this entry')
    const changed = await stillHolds(origin, kind, caller, abandoned)
    if (changed !== undefined) return changed
    const started = await startProcess({ runtimePath, cwd: prepared.dir, entry: join(prepared.dir, ...entry.split('/')), args })
    if (!started.ok) return refuse(origin, 'unavailable', 'spawn', `the process did not start: ${started.message}`)
    const worker: Held = { origin, kind, key: kind === 'listed' ? deps.allowList.listedKeyOf(origin) : null, entry, pid: started.process.pid, startedAt: now(), process: started.process, packName: prepared.pack.sha256, reason: undefined, stopping: undefined, stoppingListeners: [] }
    held.add(worker)
    // Counted in `held` from here, for the limit and for pruning.
    for (const release of releases.splice(0)) release()
    log(`[bare] a worker started: ${kind === 'listed' ? `key ${worker.key ?? ''}` : 'a page on this computer'}, entry ${entry}, pid ${String(worker.pid)}`)
    void started.process.exited.then((exit) => {
      held.delete(worker)
      if (![...held].some((other) => other.origin === origin)) forget(origin)
      if (held.size === 0 && recheck !== undefined) {
        clearInterval(recheck)
        recheck = undefined
      }
      log(`[bare] a worker ended: pid ${String(worker.pid)}, code ${String(exit.code)}, signal ${String(exit.signal)}${worker.reason === undefined ? '' : `, stopped (${worker.reason})`}`)
    }).catch(failed('recording the end of a worker'))
    // Only a worker in `held` is reached by a revocation, an unlisting or quit, so what happened during the spawn is read now.
    const late = withdrawn(origin, kind, abandoned)
    if (late !== undefined) {
      await stopWorker(worker, late.reason)
      return late.refusal()
    }
    watchLastPage(origin)
    recheck ??= setInterval(reconsiderRoutes, ROUTE_RECHECK_MS)
    recheck.unref()
    return {
      ...started.process,
      stop: async () => { await stopWorker(worker, 'released') },
      stopReason: () => worker.reason,
      onStopping: (listener) => { if (worker.reason === undefined) worker.stoppingListeners.push(listener); else listener(worker.reason) }
    }
  }

  /** A gate that throws is a refusal too: the broker's caller gets an answer, never an exception. */
  async function start (origin: string, entry: string, args: readonly string[], caller: DialogCaller | undefined, abandoned?: AbortSignal): Promise<BareProcess | BareRefusal> {
    const releases: Array<() => void> = []
    try {
      return await startGated(origin, entry, args, caller, abandoned, releases)
    } catch (error) {
      return refuse(origin, 'unavailable', 'internal', error instanceof Error ? error.message : String(error))
    } finally {
      for (const release of releases) release()
    }
  }

  async function paths (origin: string, caller: DialogCaller | undefined): Promise<BarePaths | BareRefusal> {
    try {
      const kind = originGate(origin)
      if (typeof kind !== 'string') return kind
      const environment = await environmentGates(origin, kind, caller)
      if ('gate' in environment) return environment
      const unanswered = await questionGate(origin, kind, caller)
      if (unanswered !== undefined) return unanswered
      const gone = withdrawn(origin, kind, undefined)
      if (gone !== undefined) return gone.refusal()
      // The adapter of `orivon.fs` makes the folder, as it does at the app's first call there.
      return { root: files.rootFor(origin), separator: sep === '\\' ? '\\' : '/' }
    } catch (error) {
      return refuse(origin, 'unavailable', 'internal', error instanceof Error ? error.message : String(error))
    }
  }

  function reconsiderRoutes (): void {
    for (const origin of new Set([...held].map((worker) => worker.origin))) {
      void deps.routeRefusal(origin).then(async (sentence) => { if (sentence !== undefined) await stop(origin, 'route') }).catch(failed('stopping after a route came on'))
    }
  }

  const failed = (what: string) => (error: unknown): void => { log(`[bare] ${what} failed: ${String(error)}`) }
  const subscriptions = [
    deps.consent.onRevoked((origin) => { void stop(origin, 'revoked').catch(failed('stopping after a revoked grant')) }),
    deps.allowList.onChange(() => {
      for (const origin of new Set([...held].filter((worker) => worker.kind === 'listed').map((worker) => worker.origin))) {
        if (deps.allowList.listedKeyOf(origin) === null) void stop(origin, 'unlisted').catch(failed('stopping after a key left the list'))
      }
    }),
    deps.onRouteChange(reconsiderRoutes)
  ]

  return {
    start,
    paths,
    stop,
    stopAll: async (reason) => {
      if (reason === 'quit') closed = true
      await Promise.all([...new Set([...held].map((worker) => worker.origin))].map(async (origin) => { await stop(origin, reason) }))
    },
    running: () => [...held].map(({ kind, key, entry, pid, startedAt }) => ({ kind, key, entry, pid, startedAt })),
    refusals: () => [...refused],
    dispose: () => {
      closed = true
      for (const unsubscribe of subscriptions) unsubscribe()
      if (recheck !== undefined) clearInterval(recheck)
      recheck = undefined
      for (const origin of [...watching.keys()]) forget(origin)
    }
  }
}

let installed: BareWorkerHost | undefined

/** `bare-subsystem.ts` installs the running host here, and removes it at quit. */
export function installBareWorkerHost (host: BareWorkerHost | undefined): void {
  installed = host
}

const NOT_RUNNING = refusal('unavailable', 'host', 'the worker host is not running')

/** Runs the gates in order (origin, arguments, route, runtime, manifest entry, limit, question, pack) and starts `entry`; every refusal names its gate. */
export async function startBareWorker (origin: string, entry: string, args: readonly string[], caller: DialogCaller | undefined, abandoned?: AbortSignal): Promise<BareProcess | BareRefusal> {
  return installed === undefined ? NOT_RUNNING : await installed.start(origin, entry, args, caller, abandoned)
}

/** The same gates up to the question, then the real folder `orivon.fs`'s root is on and the platform's separator. */
export async function bareWorkerPaths (origin: string, caller: DialogCaller | undefined): Promise<BarePaths | BareRefusal> {
  return installed === undefined ? NOT_RUNNING : await installed.paths(origin, caller)
}

/** Stops every worker of `origin`: the IPC stream is closed first, and the process tree is killed after the grace time. */
export async function stopBareWorkers (origin: string, reason: StopReason): Promise<void> {
  await installed?.stop(origin, reason)
}
