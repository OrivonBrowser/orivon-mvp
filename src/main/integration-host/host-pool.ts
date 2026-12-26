// The sealed hosts that are live, one per hosted declaration and route, and the rules for which sleeps. A declaration's own host runs on the route
// its offering site has; a tunnel's websites are served by a second instance of the host, on that tunnel's route, which starts at the first call
// that needs it. There is no limit on how many run: a start is never refused for room, and a machine short of memory puts one on-demand host to
// sleep at a time. No Electron: what makes a host and what reads the machine's memory are injected, so the pressure rule, the private-window rule
// and the end of a host run under plain vitest.
import { TEST_HOST_MARK, parsePrincipal, parseTestPrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { TunnelKind } from '../route/route-state.js'
import { createStartHold } from './start-hold.js'
import { HostSupervisor, type HostProcessAdapter } from './host-process.js'
import { hostLabel } from './host-label.js'
import { createRefusalLog } from './host-refusal-log.js'
import { MEMORY_CHECK_MS, isLow } from './memory-pressure.js'
import type { MemoryReading } from './memory-pressure.js'
import type { HostKind, HostSpec, AcquireResult, HostReading, SleepNote, HostPoolDeps, HostPool } from './host-pool-types.js'
export type { HostKind, HostSpec, HostEvent, Refusal, AcquireResult, HostReading, SleepNote, HostPoolReading, HostPoolDeps, HostPool } from './host-pool-types.js'

/** What a declaration's host is made of: a component integration's host is a component host, any other is a page. */
export const hostKindOf = (spec: Pick<HostSpec, 'component' | 'worker'>): HostKind => spec.component !== undefined ? 'component' : spec.worker === undefined ? 'page' : 'worker'
/** How long an exit is waited for, when a host is put to sleep or ended, before the wait is given up. */
export const EXIT_WAIT_MS = 10_000
export { REFUSAL_LINES_UP_TO } from './host-refusal-log.js'

/** The key the pool files a host under: the declaration's own host is its principal, an instance on a tunnel's route the principal and that route. */
export const hostIdOf = (principal: Principal, route?: TunnelKind): string => route === undefined ? principal : `${principal} via ${route}`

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
  /** Its host was forked and has not yet said whether it opened. */
  opening: boolean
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
      opening: false,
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
          entry.opening = true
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
            if (entry.adapter === adapter) entry.opening = false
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
    const candidates = [...entries.values()].filter((entry) => holdsView(entry) && wantsToRun(entry) && !entry.opening && !entry.stopping && !entry.spec.background && deps.busy?.(entry.spec.principal, entry.spec.route) !== true)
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

  /** What an acquire decided in its turn: its answer already, or the host whose document is to be waited for. */
  type Decided = AcquireResult | { readonly entry: Entry, readonly adapter: HostProcessAdapter }

  const acquireNow = async (principal: Principal, resolve: () => HostSpec | null, route: TunnelKind | undefined, whyNone: (() => string | undefined) | undefined): Promise<Decided> => {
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
    return { entry, adapter }
  }

  /** Waits, outside the pool's turn, for the document of the host decided on: one that loads slowly holds up no other integration. */
  const opening = async (decided: Decided): Promise<AcquireResult> => {
    if (!('entry' in decided)) return decided
    const { entry, adapter } = decided
    const opened = await adapter.opened
    if (opened.ok) return { ok: true, adapter }
    // A host that could not open is not restarted on its backoff unless someone asks for it again; a successor already up is left alone.
    if (entry.adapter === undefined || entry.adapter === adapter) entry.supervisor.idle()
    return { ok: false, reason: 'failed', detail: opened.reason, ...(adapter.openFailure === undefined ? { stopped: true } : {}) }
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
    acquire: async (principal, resolve, route, whyNone) => await startHold.after(async () => await opening(await inTurn(async () => await acquireNow(principal, resolve, route, whyNone))), (why) => refuse(principal, 'unknown', why)),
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
