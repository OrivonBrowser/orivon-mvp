// The sealed hosts that are live, one per hosted declaration and route, and the rules for which sleeps. A declaration's own host runs on the route
// its offering site has; a tunnel's websites are served by a second instance of the host, on that tunnel's route, which starts at the first call
// that needs it. There is no limit on how many run: a start is never refused for room, and a machine short of memory puts one on-demand host to
// sleep at a time. No Electron: what makes a host and what reads the machine's memory are injected, so the pressure rule, the private-window rule
// and the end of a host run under plain vitest.
import { TEST_HOST_MARK, parsePrincipal, parseTestPrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { TunnelKind } from '../route/route-state.js'
import type { ProcessInfo } from '../verifier/process-supervisor.js'
import type { ComponentLaunch } from './component-launch.js'
import type { HostSource } from './host-handler.js'
import { createStartHold } from './start-hold.js'
import { HostSupervisor, type HostMessage, type HostPort, type HostProcessAdapter } from './host-process.js'
import { hostLabel } from './host-label.js'
import { createRefusalLog } from './host-refusal-log.js'
import { MEMORY_CHECK_MS, isLow } from './memory-pressure.js'
import type { MemoryReading } from './memory-pressure.js'

/** What a host is made of: a page is one renderer, a component is a renderer and a Worker in it. */
export type HostKind = 'page' | 'worker' | 'component'

/** What a declaration's host is made of: a component integration's host is a component host, any other is a page. */
export const hostKindOf = (spec: Pick<HostSpec, 'component' | 'worker'>): HostKind => spec.component !== undefined ? 'component' : spec.worker === undefined ? 'page' : 'worker'
/** How long an exit is waited for, when a host is put to sleep or ended, before the wait is given up. */
export const EXIT_WAIT_MS = 10_000
export { REFUSAL_LINES_UP_TO } from './host-refusal-log.js'

/** The key the pool files a host under: the declaration's own host is its principal, an instance on a tunnel's route the principal and that route. */
export const hostIdOf = (principal: Principal, route?: TunnelKind): string => route === undefined ? principal : `${principal} via ${route}`

/** What starts one host: the declaration it runs for and the files it is allowed to read. */
export interface HostSpec {
  readonly principal: Principal
  /** The tunnel this instance's own requests leave by, whatever route its offering site has; absent for the declaration's own host, which takes its
   * offering site's. Only an installed integration has an instance on a route, and one never runs in the background. */
  readonly route?: TunnelKind
  readonly origin: string
  readonly declarationId: string
  /**
   * `installed`: a row of the registry. `on-the-fly`: an integration its own site used with no install. `install-check`: a network node
   * (a page or a component) or a data source an install is testing before it writes anything; it never outlives the install.
   */
  readonly kind: 'installed' | 'on-the-fly' | 'install-check'
  /** Whether a private window may run it: the person's switch for an installed row. Not read for an on-the-fly host. */
  readonly allowedInPrivate: boolean
  /** Whether it keeps running with no tab of its site open: it starts with the browser and is never put to sleep, for idleness or for memory. */
  readonly background: boolean
  /** Whether its declaration declares a socket kind: only its host is given `orivonIntegration.net`, and each socket is still the broker's to allow by what the person granted. A change of it ends the host, which starts again with what the declaration now says. */
  readonly egress: boolean
  /** How long it may go unused before it sleeps, by what its declaration holds (`idleMsFor`); absent is ten minutes. */
  readonly idleMs?: number
  /** What its page may provide: each code its declaration provides, with the functions the module defines for the groups a page answers. */
  readonly provides?: Readonly<Record<string, readonly string[]>>
  /** Whether its row is an AI agent's: only its host is given `orivonIntegration.agent`, and the browser asks the person before its calls that write or spend (src/main/agent-floor/). */
  readonly agent?: true
  /** Whether its declaration names programs: only its host is given `orivonIntegration.native`, and each start is still the browser's to allow by what the person granted. */
  readonly native?: true
  /** Whether it is a tunnel whose host is given `net`: only its host is given `orivonIntegration.provideTunnel`, and the browser opens streams in it; `tunnelDatagrams` where its `kinds` hold `udp`. */
  readonly tunnel: boolean
  readonly tunnelDatagrams?: true
  /** The declared entry document, as an address; for a component, the host's own document. */
  readonly entryUrl: string
  readonly source: HostSource
  /** Set for a component integration: what its host document runs and answers. */
  readonly component?: ComponentLaunch
  readonly worker?: import('./share-group.js').WorkerScript
}

/** What happened to a host, for whoever keeps its health: its document came up, it stopped when nobody asked it to, or it is gone. */
export type HostEvent =
  | { readonly kind: 'up' }
  | { readonly kind: 'down', readonly reason: string, readonly restarting: boolean }
  /** `planned`: the pool put the host to sleep or ended it, so no document of it is left to say anything and none is started in its place. A host that crashed carries no mark. */
  | { readonly kind: 'exit', readonly planned?: true }

export type Refusal = 'unknown' | 'private-window' | 'ending' | 'restarting' | 'closed'

export type AcquireResult =
  | { readonly ok: true, readonly adapter: HostProcessAdapter }
  | { readonly ok: false, readonly reason: Refusal | 'failed', readonly detail?: string }

/** One host the pool holds. */
export interface HostReading {
  readonly principal: Principal
  /** The tunnel of its route, for an instance that runs on one; absent for the declaration's own host. */
  readonly route?: TunnelKind
  readonly kind: HostKind
  /** Whether it keeps running with no tab of its site open. */
  readonly background: boolean
  /** Whose host it is: an installed row, a site's own copy, or one an install is testing. */
  readonly source: HostSpec['kind']
  /** `restarting`: its process is gone and the supervisor starts it again; it still counts. */
  readonly state: 'live' | 'restarting'
}

/** A host put to sleep because the machine was short of memory: its kind, and the free memory and the line under which it counts as short at that moment, in MB. */
export interface SleepNote {
  readonly kind: HostKind
  readonly freeMb: number
  readonly lineMb: number
}

/** What a bug report reads of the hosts: each one the pool holds, and the last that memory put to sleep. */
export interface HostPoolReading {
  readonly hosts: readonly HostReading[]
  readonly lastSlept?: SleepNote
}

export interface HostPoolDeps {
  /** This process is a private session: it hosts the installed integrations the person allowed there and on-the-fly ones. */
  readonly privateSession: boolean
  readonly fork: (spec: HostSpec) => HostProcessAdapter
  /** Whether the host of `principal` is carrying work that sleeping it would cut off; such a host is never the one put to sleep. */
  readonly busy?: (principal: Principal, route?: TunnelKind) => boolean
  /** Takes everything the declaration's session holds, of every kind. `kind` is the host's own when the pool holds one, else absent (the installed integration being removed). */
  readonly clearStorage: (origin: string, declarationId: string, kind?: HostSpec['kind']) => Promise<void>
  readonly onMessage?: (principal: Principal, message: HostMessage, route?: TunnelKind) => void
  /** Told of each host's life, whether the host was started by an acquire or by the supervisor's restart; `route` is the instance's, absent for the declaration's own host. */
  readonly onEvent?: (principal: Principal, event: HostEvent, route?: TunnelKind) => void
  readonly log?: (message: string) => void
  readonly now?: () => number
  readonly setTimer?: (callback: () => void, ms: number) => unknown
  readonly exitWaitMs?: number
  /**
   * How the pool tells that the machine is short of memory: `read` answers its free memory now (see `readMemory`), and `repeat` calls
   * `run` every `ms` until the returned stop is called (a real interval when left out). Without `read` no host sleeps for memory.
   */
  readonly memory?: {
    readonly read: () => MemoryReading | undefined
    readonly repeat?: (run: () => void, ms: number) => () => void
  }
}

export interface HostPool {
  /**
   * Makes sure the host of `principal` runs, on `route` when one is given (an instance beside the declaration's own host). A start is
   * never refused for room, whatever the number of hosts that run. `resolve` runs once the pool's turn comes, so it reads what is true
   * then and never what was true when the call was made; null answers `unknown`, and
   * `whyNone` says why it read none when the caller knows (a start the browser holds back, a removal under way). Every refusal, a host that did not open
   * included (it is told as it fails, for a restart nobody awaited too), leaves its cause in the log whoever asked: the first of a host for a reason is one line with the principal and the cause the pool decided on, and the
   * `REFUSAL_LINES_UP_TO`th one line that says how many there have been, after which that reason for that host writes no more for the run. In a private session the
   * principal is written as its kind and a hash of the run (`host-label.ts`), never the site that offered it.
   * Resolves when the document is up and holds its channel.
   */
  acquire: (principal: Principal, resolve: () => HostSpec | null, route?: TunnelKind, whyNone?: () => string | undefined) => Promise<AcquireResult>
  /** Every `acquire` asked from now on waits for `until`, however long it takes, and is refused when it rejects; `what` names it in the log. */
  holdStarts: (until: Promise<unknown>, what: string) => void
  /** Marks the host as just used, for the order hosts are put to sleep in. */
  touch: (principal: Principal, route?: TunnelKind) => void
  /**
   * Puts the host of `principal` (on `route`, when one is given) to sleep: its process exits, nothing counts as a crash and nothing starts
   * it again, and a later acquire starts a new one. Its session keeps what it stored. Resolves once the process has left; rejects when it
   * does not leave in time. Does nothing for a principal with no host, or one being ended.
   */
  sleep: (principal: Principal, route?: TunnelKind) => Promise<void>
  /**
   * Puts to sleep every instance of `principal` (of every principal, when none is given) that runs on a route of its own, leaving the declaration's own host: a tunnel moved. Like `sleepAtOnce` it does not queue behind the pool's turn,
   * so each instance's process is told to leave in the same tick and none goes on running on the route it had while a start waits. Resolves once each has left.
   */
  sleepRoutes: (principal?: Principal) => Promise<void>
  /**
   * `sleep` for every host of `principal`, the declaration's own and each instance on a route, that must stop now: it does not queue behind the pool's turn (a start that is waiting for a document, a memory check),
   * so each host's process is told to leave in the same tick. For an integration that was switched off. A later acquire reads what is true then and starts nothing for a principal that may not run.
   */
  sleepAtOnce: (principal: Principal) => Promise<void>
  /**
   * Ends the hosts of `principal`, the declaration's own and every instance on a route, for good: stops each supervisor (a bare kill
   * would restart it), waits for the processes to exit, clears every kind of data of their sessions, and forgets them, so a later host
   * of the same declaration starts new and empty. Clears the sessions when there is no host too. Rejects when an exit does not come.
   * With `kind`, a host of the other kind is left alone (an installed integration is not the on-the-fly one of the same declaration).
   */
  end: (principal: Principal, kind?: HostSpec['kind']) => Promise<void>
  /** The principal whose host holds the main end `port` of its channel. The channel takes who is speaking from here, never from a message. */
  principalOfPort: (port: HostPort) => Principal | undefined
  /** The route of the instance that holds the main end `port`: undefined for the declaration's own host and for a port no host holds (`principalOfPort` says which). */
  routeOfPort: (port: HostPort) => TunnelKind | undefined
  /** The adapter of the process that runs the host of `principal` (the instance on `route`, when one is given) now, if one does. */
  adapterOf: (principal: Principal, route?: TunnelKind) => HostProcessAdapter | undefined
  /** The process that runs the host of `principal` (the instance on `route`, when one is given) now, with the time it was forked: undefined while none runs (never started, asleep, crashed). */
  processInfoOf: (principal: Principal, route?: TunnelKind) => ProcessInfo | undefined
  /** The principals whose host holds a view now, each once, whatever number of instances it has. */
  live: () => readonly Principal[]
  /**
   * Reads the machine's free memory once and, when it is below the line, puts to sleep the on-demand host used longest ago that may sleep
   * (never a background host, one that is `busy` or one that is leaving), waiting for its exit. Resolves its principal, or undefined
   * when memory is not short, cannot be read, no host may sleep or the one picked did not leave. The pool does this every ten seconds
   * by itself when it was given `memory`; it is here for a caller that wants a check now.
   */
  checkMemory: () => Promise<Principal | undefined>
  /** Each host the pool holds, and the last one memory put to sleep. */
  reading: () => HostPoolReading
  /** Stops every host, with nothing cleared: the browser is quitting. */
  shutdown: () => Promise<void>
}

interface Entry {
  spec: HostSpec
  /** Reads the declaration's spec as it is now; the supervisor's restart asks it again, so a switched-off integration is not brought back. */
  resolve: () => HostSpec | null
  /** The spec the acquire in progress just resolved, used by the start it makes so the call is not made twice. */
  fresh: HostSpec | undefined
  readonly supervisor: HostSupervisor
  adapter: HostProcessAdapter | undefined
  lastUsed: number
  stopping: boolean
  /** The pool told the host to leave (sleep) and it has not exited yet. */
  leaving: boolean
  /** The code the last host of this entry exited with, read by the supervisor's own exit line, which comes after it. */
  exitCode: number | undefined
  /** Why the last host of this entry did not open, when it did not: its exit is the open's failing, and the line that says the start failed is the only one it gets. */
  openFailure: string | undefined
  readonly exitWaiters: Array<() => void>
}

const realRepeat = (run: () => void, ms: number): (() => void) => {
  const timer = setInterval(run, ms)
  timer.unref()
  return () => { clearInterval(timer) }
}

/** What a restart forks when the integration is no longer there: a host that already exited and opened nothing. */
function absentHost (): HostProcessAdapter {
  return {
    port: undefined,
    exited: true,
    opened: Promise.resolve({ ok: false, reason: 'the integration is no longer installed' }),
    openFailure: undefined,
    pid: undefined,
    postMessage: () => {},
    on: ((event: 'message' | 'exit', listener: (code: number) => void): void => {
      if (event === 'exit') queueMicrotask(() => { listener(0) })
    }) as HostProcessAdapter['on'],
    kill: () => false
  }
}

export function createHostPool (deps: HostPoolDeps): HostPool {
  const now = deps.now ?? Date.now
  const exitWaitMs = deps.exitWaitMs ?? EXIT_WAIT_MS
  const entries = new Map<string, Entry>()
  const endings = new Map<Principal, Promise<void>>()
  let tail: Promise<unknown> = Promise.resolve()
  let closed = false

  /** Runs one acquire, sleep or memory check after another: two checks would otherwise each pick the same host to put to sleep. */
  const inTurn = async <T>(run: () => Promise<T>): Promise<T> => {
    const result = tail.then(run)
    tail = result.catch(() => undefined)
    return await result
  }

  let lastSlept: SleepNote | undefined

  /** The hosts of `principal`: its own and every instance on a route. */
  const entriesOf = (principal: Principal): Entry[] => [...entries.values()].filter((entry) => entry.spec.principal === principal)
  /** What a line of the log calls a principal: itself, or, in a private session, its kind and a hash of this run, never the site that offered it. */
  const named = (principal: Principal): string => hostLabel(principal, deps.privateSession)
  /** What a line of the log calls a host: its principal as `named` writes it, and the route when it is an instance on one. */
  const nameOf = (entry: Entry): string => entry.spec.route === undefined ? named(entry.spec.principal) : `${named(entry.spec.principal)} on ${entry.spec.route}`
  const { refuse, tellNotStarted, noSpec } = createRefusalLog(deps.log, named)
  const startHold = createStartHold({ log: deps.log, now })

  const holdsView = (entry: Entry): boolean => entry.adapter !== undefined && !entry.adapter.exited
  const wantsToRun = (entry: Entry): boolean => entry.supervisor.processInfo() !== undefined || entry.supervisor.restarting
  const counts = (entry: Entry): boolean => holdsView(entry) || wantsToRun(entry)

  const exited = async (entry: Entry): Promise<void> => {
    if (!holdsView(entry)) return
    const gone = new Promise<void>((resolve) => { entry.exitWaiters.push(resolve) })
    let timer: unknown
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => { reject(new Error(`the host of ${nameOf(entry)} did not exit`)) }, exitWaitMs)
    })
    try {
      await Promise.race([gone, late])
    } finally {
      clearTimeout(timer as ReturnType<typeof setTimeout>)
    }
  }

  const make = (spec: HostSpec, resolve: () => HostSpec | null): Entry => {
    const entry: Entry = {
      spec,
      resolve,
      fresh: undefined,
      adapter: undefined,
      lastUsed: now(),
      stopping: false,
      leaving: false,
      exitCode: undefined,
      openFailure: undefined,
      exitWaiters: [],
      supervisor: new HostSupervisor({
        fork: () => {
          const fresh = entry.fresh ?? entry.resolve()
          entry.fresh = undefined
          if (fresh === null || fresh.principal !== entry.spec.principal || fresh.route !== entry.spec.route) {
            // Gone since the host last started (switched off, revoked): nothing restarts it, and a later acquire starts it afresh.
            queueMicrotask(() => { entry.supervisor.idle() })
            return absentHost()
          }
          entry.spec = fresh
          entry.openFailure = undefined
          entry.leaving = false
          const adapter = deps.fork(fresh)
          entry.adapter = adapter
          // Registered before the supervisor's own, so the supervisor restarting a host finds this entry already without its old process.
          adapter.on('exit', (code: number) => {
            entry.exitCode = code
            entry.openFailure = adapter.openFailure
            if (entry.adapter === adapter) entry.adapter = undefined
            for (const wake of entry.exitWaiters.splice(0)) wake()
            deps.onEvent?.(entry.spec.principal, entry.leaving || entry.stopping ? { kind: 'exit', planned: true } : { kind: 'exit' }, entry.spec.route)
          })
          // A start that fails is told here, for the acquire that awaited it and for the restart nobody awaited: the supervisor's backoff would otherwise write a line for each.
          adapter.opened.then((opened) => {
            if (opened.ok) deps.onEvent?.(entry.spec.principal, { kind: 'up' }, entry.spec.route)
            // Only a host that failed to open is told: one the pool stopped while it opened is the pool's own act, and would use up the line a later real failure of the same host is owed.
            else if (adapter.openFailure !== undefined) tellNotStarted(entry.spec.principal, 'failed', `its host did not open: ${adapter.openFailure}`)
          }).catch((error: unknown) => { deps.log?.(`[integration-host] ${nameOf(entry)}: a listener of its start failed: ${String(error)}`) })
          return adapter
        },
        config: () => ({}),
        events: {
          down: (reason, restarting) => {
            // A test host the pool ended once the install's check was done leaves with code 0: that is the check finishing, not a host that stopped. One that crashed still says so.
            const checkDone = entry.spec.kind === 'install-check' && entry.stopping && entry.exitCode === 0
            if (!checkDone && entry.openFailure === undefined) deps.log?.(`[integration-host] ${nameOf(entry)}: ${reason}${restarting ? '; it will be started again' : ''}`)
            deps.onEvent?.(entry.spec.principal, { kind: 'down', reason, restarting }, entry.spec.route)
          },
          message: (message) => { deps.onMessage?.(entry.spec.principal, message, entry.spec.route) }
        },
        ...(deps.setTimer === undefined ? {} : { setTimer: deps.setTimer }),
        now
      })
    }
    return entry
  }

  /**
   * Puts the on-demand host used longest ago that holds a view and may sleep to sleep, because `memory` is short. Never one that runs in
   * the background, one `busy` protects, one that is leaving, or one already told to sleep whose view has not gone yet (waiting for it
   * again would hold every start back for nothing). A host in the middle of answering a call is not told apart.
   */
  const sleepOne = async (memory: MemoryReading): Promise<Principal | undefined> => {
    const candidates = [...entries.values()].filter((entry) => holdsView(entry) && wantsToRun(entry) && !entry.stopping && !entry.spec.background && deps.busy?.(entry.spec.principal, entry.spec.route) !== true)
    const victim = candidates.sort((a, b) => a.lastUsed - b.lastUsed)[0]
    if (victim === undefined) return undefined
    lastSlept = { kind: hostKindOf(victim.spec), freeMb: memory.freeMb, lineMb: memory.lineMb }
    deps.log?.(`[integration-host] ${nameOf(victim)} is put to sleep: ${String(memory.freeMb)} MB of memory is free, under the ${String(memory.lineMb)} MB line`)
    victim.leaving = true
    victim.supervisor.idle()
    try {
      await exited(victim)
    } catch (error) {
      deps.log?.(`[integration-host] ${String(error)}`)
      return undefined
    }
    return victim.spec.principal
  }

  const checkMemory = async (): Promise<Principal | undefined> => {
    const memory = deps.memory?.read()
    if (memory === undefined || !isLow(memory)) return undefined
    return await inTurn(async () => await sleepOne(memory))
  }

  const acquireNow = async (principal: Principal, resolve: () => HostSpec | null, route: TunnelKind | undefined, whyNone: (() => string | undefined) | undefined): Promise<AcquireResult> => {
    if (closed) return refuse(principal, 'closed', 'the pool of hosts is shut: the browser is quitting')
    await endings.get(principal)
    const spec = resolve()
    if (spec === null) return refuse(principal, 'unknown', noSpec('when its turn came', whyNone))
    if (spec.principal !== principal) throw new Error('a host was resolved for another principal than the one asked for')
    if (spec.route !== route) throw new Error('a host was resolved for another route than the one asked for')
    // An instance on a route is the installed integration's alone, and never the one that keeps running with no tab open.
    if (route !== undefined && spec.kind !== 'installed') return refuse(principal, 'unknown', 'an instance on a route is an installed integration\'s alone')
    if (route !== undefined && spec.background) throw new Error('an instance on a route does not run in the background')
    if (deps.privateSession && spec.kind === 'installed' && !spec.allowedInPrivate) return refuse(principal, 'private-window', 'this is a private window and its row is not allowed there')
    const id = hostIdOf(principal, route)
    let entry = entries.get(id)
    if (entry?.stopping === true) return refuse(principal, 'ending', 'its host is being ended')
    // A host of the other kind (the site's own copy, once the integration is installed) leaves, its session cleared, before this one starts.
    if (entry !== undefined && entry.spec.kind !== spec.kind) {
      await end(principal)
      entry = undefined
    }
    if (entry === undefined) {
      entry = make(spec, resolve)
      entries.set(id, entry)
    }
    entry.lastUsed = now()
    if (!wantsToRun(entry)) {
      // A host put to sleep is still leaving: its successor waits for it, so two never share a session.
      let current: HostSpec | null = spec
      if (holdsView(entry)) {
        await exited(entry)
        // A wait can outlast a switch-off: what is true after it decides, not what was true when the turn began.
        current = resolve()
        if (current === null) return refuse(principal, 'unknown', noSpec('after the host that was leaving had gone', whyNone))
      }
      entry.spec = current
      entry.fresh = current
      entry.supervisor.start()
    }
    const adapter = entry.adapter
    if (adapter === undefined) return refuse(principal, 'restarting', 'its host process is gone and the supervisor is starting it again')
    const opened = await adapter.opened
    if (opened.ok) return { ok: true, adapter }
    // A host that could not open is not restarted on its backoff unless someone asks for it again.
    entry.supervisor.idle()
    return { ok: false, reason: 'failed', detail: opened.reason }
  }

  const sleepNow = async (principal: Principal, route?: TunnelKind): Promise<void> => {
    const entry = entries.get(hostIdOf(principal, route))
    if (entry === undefined || entry.stopping || endings.has(principal)) return
    entry.leaving = true
    entry.supervisor.idle()
    await exited(entry)
  }

  const sleepRoutesNow = async (principal?: Principal): Promise<void> => {
    const instances = [...entries.values()].filter((entry) => entry.spec.route !== undefined && (principal === undefined || entry.spec.principal === principal) && !entry.stopping && !endings.has(entry.spec.principal))
    for (const entry of instances) {
      entry.leaving = true
      entry.supervisor.idle()
    }
    await Promise.all(instances.map(async (entry) => { await exited(entry) }))
  }

  const end = async (principal: Principal, kind?: HostSpec['kind']): Promise<void> => {
    // An integration's host, or the host that tests an install or an update of one (`testPrincipal`): the id a test host's session is named by is the declaration's and the mark that no declaration holds.
    const parsed = parsePrincipal(principal)
    const tested = parsed === null ? parseTestPrincipal(principal) : null
    const named = parsed?.kind === 'integration' ? { origin: parsed.origin, hostId: parsed.declarationId } : tested === null ? null : { origin: tested.origin, hostId: `${tested.declarationId}${TEST_HOST_MARK}` }
    if (named === null) throw new Error('only an integration has a host')
    const present = entriesOf(principal)
    if (kind !== undefined && present.some((entry) => entry.spec.kind !== kind)) return
    const running = endings.get(principal)
    if (running !== undefined) return await running
    const work = (async () => {
      const held = entriesOf(principal)
      for (const entry of held) {
        entry.stopping = true
        entry.supervisor.stop()
      }
      await Promise.all(held.map(async (entry) => { await exited(entry) }))
      // The declaration's own host and every instance share a kind, so one clear covers the sessions of all of them.
      await deps.clearStorage(named.origin, named.hostId, held[0]?.spec.kind ?? kind ?? (tested === null ? undefined : 'install-check'))
      for (const entry of held) entries.delete(hostIdOf(entry.spec.principal, entry.spec.route))
    })().finally(() => { endings.delete(principal) })
    endings.set(principal, work)
    return await work
  }

  // The check runs again every ten seconds; one still waiting for a host to leave is not stacked on.
  let checking = false
  const stopWatching = deps.memory === undefined ? undefined : (deps.memory.repeat ?? realRepeat)(() => {
    if (checking || closed) return
    checking = true
    checkMemory().catch((error: unknown) => { deps.log?.(`[integration-host] the memory check failed: ${String(error)}`) }).finally(() => { checking = false })
  }, MEMORY_CHECK_MS)

  return {
    // A hold is waited for outside the pool's turn, so a held start keeps no sleep, end or memory check waiting.
    acquire: async (principal, resolve, route, whyNone) => await startHold.after(async () => await inTurn(async () => await acquireNow(principal, resolve, route, whyNone)), (why) => refuse(principal, 'unknown', why)),
    holdStarts: startHold.hold,
    touch: (principal, route) => {
      const entry = entries.get(hostIdOf(principal, route))
      if (entry !== undefined) entry.lastUsed = now()
    },
    sleep: async (principal, route) => { await inTurn(async () => { await sleepNow(principal, route) }) },
    sleepRoutes: async (principal) => { await sleepRoutesNow(principal) },
    sleepAtOnce: async (principal) => { await Promise.all([sleepNow(principal), sleepRoutesNow(principal)]) },
    end,
    principalOfPort: (port) => [...entries.values()].find((entry) => entry.adapter?.port === port)?.spec.principal,
    routeOfPort: (port) => [...entries.values()].find((entry) => entry.adapter?.port === port)?.spec.route,
    adapterOf: (principal, route) => {
      const entry = entries.get(hostIdOf(principal, route))
      return entry !== undefined && holdsView(entry) ? entry.adapter : undefined
    },
    processInfoOf: (principal, route) => {
      const entry = entries.get(hostIdOf(principal, route))
      return entry !== undefined && holdsView(entry) ? entry.supervisor.processInfo() : undefined
    },
    live: () => [...new Set([...entries.values()].filter(holdsView).map((entry) => entry.spec.principal))],
    checkMemory,
    reading: () => ({
      hosts: [...entries.values()].filter(counts).map((entry): HostReading => ({ principal: entry.spec.principal, ...(entry.spec.route === undefined ? {} : { route: entry.spec.route }), kind: hostKindOf(entry.spec), background: entry.spec.background, source: entry.spec.kind, state: holdsView(entry) ? 'live' : 'restarting' })),
      ...(lastSlept === undefined ? {} : { lastSlept })
    }),
    shutdown: async () => {
      closed = true
      stopWatching?.()
      const all = [...entries.values()]
      for (const entry of all) {
        entry.stopping = true
        entry.supervisor.stop()
      }
      await Promise.allSettled(all.map(async (entry) => { await exited(entry) }))
    }
  }
}
