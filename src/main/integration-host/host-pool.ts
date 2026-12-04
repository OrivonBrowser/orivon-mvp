// The sealed hosts that are live, one per hosted declaration, and the rules for how many and which. No Electron: what makes a
// host is injected, so the memory budgets, the sleep order, the private-window rule and the end of a host run under plain vitest.
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { ComponentLaunch } from './component-launch.js'
import type { HostSource } from './host-handler.js'
import { HostSupervisor } from './host-process.js'
import type { HostMessage, HostPort, HostProcessAdapter } from './host-process.js'

/** What a host is made of, which decides what it costs to keep live: a page is one renderer, a component is a renderer and a Worker in it. */
export type HostKind = 'page' | 'component'
/**
 * What each kind of host adds to the browser's memory, in MB: one more host measured +24 for a page and +32 for a component (the
 * renderer process each is carried by, read as proportional set size on Linux). Provisional until the Windows and macOS probes
 * measure their own. Hosts are counted by what they cost, never by how many there are, so a site with many integrations cannot fill memory.
 * These are what a host is taken to cost until it runs: once it does and the browser can read the memory of its process (`HostPoolDeps.memoryMb`),
 * the host counts for what that reads, if more, so a page that holds a whole node is counted as one.
 */
export const HOST_COST_MB: Readonly<Record<HostKind, number>> = { page: 24, component: 32 }

/** The two sets of hosts, each with a budget of its own: those the browser starts at launch and keeps, and every other. */
export type HostPoolName = 'background' | 'on-demand'
/** What the hosts that run in the background may cost together, in MB. Past it a start is refused `at-capacity`, and no on-demand host is put to sleep for it. Room for one page that holds a node (about 300 MB measured) and the pages beside it. Provisional. */
export const BACKGROUND_BUDGET_MB = 512
/** What the on-demand hosts may cost together, in MB: a start that would pass it puts the least recently used one to sleep, until it fits. Provisional. */
export const ON_DEMAND_BUDGET_MB = 160

/** The figures a pool counts by: the cost of each kind of host and the budget of each pool, in MB. Left out, the constants above; a test sets them. */
export interface HostBudget {
  readonly costMb?: Partial<Readonly<Record<HostKind, number>>>
  readonly backgroundMb?: number
  readonly onDemandMb?: number
}

/** What a declaration's host is made of: a component integration's host is a component host, any other is a page. */
export const hostKindOf = (spec: Pick<HostSpec, 'component'>): HostKind => spec.component === undefined ? 'page' : 'component'
/** The set a host counts in: a host that declares Background execution is in the background one. */
export const hostPoolOf = (spec: Pick<HostSpec, 'background'>): HostPoolName => spec.background ? 'background' : 'on-demand'
/** How long an exit is waited for, when a host is put to sleep or ended, before the wait is given up. */
export const EXIT_WAIT_MS = 10_000

/** What starts one host: the declaration it runs for and the files it is allowed to read. */
export interface HostSpec {
  readonly principal: Principal
  readonly origin: string
  readonly declarationId: string
  /**
   * `installed`: a row of the registry. `on-the-fly`: an integration its own site used with no install. `install-check`: a network node
   * (a page or a component) or a data source an install is testing before it writes anything; it never outlives the install.
   */
  readonly kind: 'installed' | 'on-the-fly' | 'install-check'
  /** Whether a private window may run it: the person's switch for an installed row. Not read for an on-the-fly host. */
  readonly allowedInPrivate: boolean
  /** Whether it keeps running with no tab of its site open: it counts in the background pool and is never put to sleep for room. */
  readonly background: boolean
  /** Whether the declaration is of a type that reaches the network and holds that reach: only its host is given `orivonIntegration.net`. */
  readonly egress: boolean
  /** The key of the reach `egress` was read from (`egressReachKey`), so that a later change of it ends this host. Absent: `egress` alone says it. */
  readonly reach?: string
  /** The servers of its declared `net` list that it holds, which its page reads as `orivonIntegration.net.servers`; absent when it lists none. Read with `egress`: a change of the servers held changes `reach`, which ends the host, so the list a live host was started with is the one it holds. */
  readonly servers?: readonly string[]
  /** What its page may provide: each code its declaration provides, with the functions the module defines for the groups a page answers. */
  readonly provides?: Readonly<Record<string, readonly string[]>>
  /** Whether its row is an AI agent's: only its host is given `orivonIntegration.agent`, and the browser asks the person before its calls that write or spend (src/main/agent-floor/). */
  readonly agent?: true
  /** Whether it is a tunnel that holds that reach: only its host is given `orivonIntegration.provideTunnel`, and the browser opens streams in it. */
  readonly tunnel: boolean
  /** The declared entry document, as an address; for a component, the host's own document. */
  readonly entryUrl: string
  readonly source: HostSource
  /** Set for a component integration: what its host document runs and answers. */
  readonly component?: ComponentLaunch
}

/** What happened to a host, for whoever keeps its health: its document came up, it stopped when nobody asked it to, or it is gone. */
export type HostEvent =
  | { readonly kind: 'up' }
  | { readonly kind: 'down', readonly reason: string, readonly restarting: boolean }
  | { readonly kind: 'exit' }

export type AcquireRefusal = 'unknown' | 'private-window' | 'at-capacity' | 'ending' | 'restarting' | 'closed'

export type AcquireResult =
  | { readonly ok: true, readonly adapter: HostProcessAdapter }
  /** `pool`: the set whose budget had no room, on an `at-capacity` refusal. */
  | { readonly ok: false, readonly reason: AcquireRefusal | 'failed', readonly detail?: string, readonly pool?: HostPoolName }

/** One live host, as the pool counts it. */
export interface HostReading {
  readonly principal: Principal
  readonly kind: HostKind
  readonly pool: HostPoolName
  readonly costMb: number
  /** Whose host it is: an installed row, a site's own copy, or one an install is testing. */
  readonly source: HostSpec['kind']
  /** `restarting`: its process is gone and the supervisor starts it again; it still counts. */
  readonly state: 'live' | 'restarting'
}

/** What a pool holds against its budget. */
export interface PoolReading {
  readonly budgetMb: number
  readonly usedMb: number
  readonly hosts: readonly HostReading[]
}

/** A start the pool refused for want of room, or a host it put to sleep to make room: the host's kind and cost, and the pool's figures at that moment. */
export interface RoomNote {
  readonly pool: HostPoolName
  readonly kind: HostKind
  readonly costMb: number
  readonly usedMb: number
  readonly budgetMb: number
  /** For a host put to sleep: the kind and cost of the one it made room for. */
  readonly forKind?: HostKind
  readonly forCostMb?: number
}

/** What a bug report and Settings read of the hosts: both pools and the last time each kind of room decision was made. */
export interface HostPoolReading {
  readonly pools: Readonly<Record<HostPoolName, PoolReading>>
  readonly lastRefused?: RoomNote
  readonly lastSlept?: RoomNote
}

export interface HostPoolDeps {
  /** This process is a private session: it hosts the installed integrations the person allowed there and on-the-fly ones. */
  readonly privateSession: boolean
  readonly fork: (spec: HostSpec) => HostProcessAdapter
  /** Whether the host of `principal` is carrying work that sleeping it would cut off; such a host is never the one put to sleep. */
  readonly busy?: (principal: Principal) => boolean
  /** Takes everything the declaration's session holds, of every kind. `kind` is the host's own when the pool holds one, else absent (the installed integration being removed). */
  readonly clearStorage: (origin: string, declarationId: string, kind?: HostSpec['kind']) => Promise<void>
  readonly onMessage?: (principal: Principal, message: HostMessage) => void
  /** Told of each host's life, whether the host was started by an acquire or by the supervisor's restart. */
  readonly onEvent?: (principal: Principal, event: HostEvent) => void
  readonly log?: (message: string) => void
  readonly now?: () => number
  readonly setTimer?: (callback: () => void, ms: number) => unknown
  readonly exitWaitMs?: number
  /** What a host costs and what each pool may hold; see `HostBudget`. */
  readonly budget?: HostBudget
  /**
   * What the process of a live host holds now, in MB, or undefined when it cannot be read. A host counts for the more of this and its kind's cost, whatever it
   * runs: the pool never asks what the integration is, so a page that holds a whole node and a page that holds a list cost what each measures.
   */
  readonly memoryMb?: (adapter: HostProcessAdapter) => number | undefined
}

export interface HostPool {
  /**
   * Makes sure the host of `principal` runs. A host that runs in the background starts when the background pool's budget has room
   * for its cost, and is refused `at-capacity` when not; any other starts after the least recently used on-demand hosts are put to
   * sleep until the on-demand pool's budget has room (refused `at-capacity` when no host may be put to sleep), and a background host
   * is never put to sleep for it. `resolve` runs once the pool's turn comes, so it reads what is true then and never what was true
   * when the call was made; null answers `unknown`. Resolves when the document is up and holds its channel.
   */
  acquire: (principal: Principal, resolve: () => HostSpec | null) => Promise<AcquireResult>
  /** Marks the host as just used, for the order hosts are put to sleep in. */
  touch: (principal: Principal) => void
  /**
   * Puts the host of `principal` to sleep: its process exits, nothing counts as a crash and nothing starts it again, and a later
   * acquire starts a new one. Its session keeps what it stored. Resolves once the process has left; rejects when it does not
   * leave in time. Does nothing for a principal with no host, or one being ended.
   */
  sleep: (principal: Principal) => Promise<void>
  /**
   * Ends the host of `principal` for good: stops its supervisor (a bare kill would restart it), waits for the process to exit,
   * clears every kind of data of its session, and forgets it, so a later host of the same declaration starts new and empty.
   * Clears the session when there is no host too. Rejects when the exit does not come. With `kind`, a host of the other kind is left
   * alone (an installed integration is not the on-the-fly one of the same declaration).
   */
  end: (principal: Principal, kind?: HostSpec['kind']) => Promise<void>
  /** The principal whose host holds the main end `port` of its channel. The channel takes who is speaking from here, never from a message. */
  principalOfPort: (port: HostPort) => Principal | undefined
  /** The adapter of the process that runs the host of `principal` now, if one does. */
  adapterOf: (principal: Principal) => HostProcessAdapter | undefined
  /** The principals whose host holds a view now. */
  live: () => readonly Principal[]
  /** Both pools against their budgets, and the last refusal and the last host put to sleep for room. */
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
  /** The code the last host of this entry exited with, read by the supervisor's own exit line, which comes after it. */
  exitCode: number | undefined
  readonly exitWaiters: Array<() => void>
}

const refused = (reason: AcquireRefusal): AcquireResult => ({ ok: false, reason })

/** What a restart forks when the integration is no longer there: a host that already exited and opened nothing. */
function absentHost (): HostProcessAdapter {
  return {
    port: undefined,
    exited: true,
    opened: Promise.resolve({ ok: false, reason: 'the integration is no longer installed' }),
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
  const entries = new Map<Principal, Entry>()
  const endings = new Map<Principal, Promise<void>>()
  let tail: Promise<unknown> = Promise.resolve()
  let closed = false

  /** Runs one acquire after another: two at the cap would otherwise each pick the same host to put to sleep. */
  const inTurn = async <T>(run: () => Promise<T>): Promise<T> => {
    const result = tail.then(run)
    tail = result.catch(() => undefined)
    return await result
  }

  const costs: Readonly<Record<HostKind, number>> = { ...HOST_COST_MB, ...deps.budget?.costMb }
  const budgets: Readonly<Record<HostPoolName, number>> = { background: deps.budget?.backgroundMb ?? BACKGROUND_BUDGET_MB, 'on-demand': deps.budget?.onDemandMb ?? ON_DEMAND_BUDGET_MB }
  const costOf = (spec: HostSpec): number => costs[hostKindOf(spec)]
  let lastRefused: RoomNote | undefined
  let lastSlept: RoomNote | undefined

  const holdsView = (entry: Entry): boolean => entry.adapter !== undefined && !entry.adapter.exited
  const wantsToRun = (entry: Entry): boolean => entry.supervisor.processInfo() !== undefined || entry.supervisor.restarting
  const counts = (entry: Entry): boolean => holdsView(entry) || wantsToRun(entry)
  /** What a host in the pool counts for: its kind's cost until its process can be read, then the more of that and what it holds. A host waiting for its restart has no process and counts its kind's cost. */
  const heldBy = (entry: Entry): number => {
    const measured = holdsView(entry) && entry.adapter !== undefined ? deps.memoryMb?.(entry.adapter) : undefined
    return measured === undefined || !Number.isFinite(measured) ? costOf(entry.spec) : Math.max(costOf(entry.spec), Math.ceil(measured))
  }
  /** The hosts that take room in `pool` now: a host waiting to be started again still does, or its restart would pass the budget. */
  const inPool = (pool: HostPoolName, except?: Entry): Entry[] => [...entries.values()].filter((entry) => entry !== except && counts(entry) && hostPoolOf(entry.spec) === pool)
  const usedMb = (pool: HostPoolName, except?: Entry): number => inPool(pool, except).reduce((sum, entry) => sum + heldBy(entry), 0)
  const note = (spec: HostSpec, except: Entry | undefined, costMb = costOf(spec)): RoomNote => ({ pool: hostPoolOf(spec), kind: hostKindOf(spec), costMb, usedMb: usedMb(hostPoolOf(spec), except), budgetMb: budgets[hostPoolOf(spec)] })

  const exited = async (entry: Entry): Promise<void> => {
    if (!holdsView(entry)) return
    const gone = new Promise<void>((resolve) => { entry.exitWaiters.push(resolve) })
    let timer: unknown
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => { reject(new Error(`the host of ${entry.spec.principal} did not exit`)) }, exitWaitMs)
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
      exitCode: undefined,
      exitWaiters: [],
      supervisor: new HostSupervisor({
        fork: () => {
          const fresh = entry.fresh ?? entry.resolve()
          entry.fresh = undefined
          if (fresh === null || fresh.principal !== entry.spec.principal) {
            // Gone since the host last started (switched off, revoked): nothing restarts it, and a later acquire starts it afresh.
            queueMicrotask(() => { entry.supervisor.idle() })
            return absentHost()
          }
          entry.spec = fresh
          const adapter = deps.fork(fresh)
          entry.adapter = adapter
          // Registered before the supervisor's own, so the supervisor restarting a host finds this entry already without its old process.
          adapter.on('exit', (code: number) => {
            entry.exitCode = code
            if (entry.adapter === adapter) entry.adapter = undefined
            for (const wake of entry.exitWaiters.splice(0)) wake()
            deps.onEvent?.(entry.spec.principal, { kind: 'exit' })
          })
          adapter.opened.then((opened) => { if (opened.ok) deps.onEvent?.(entry.spec.principal, { kind: 'up' }) }).catch((error: unknown) => { deps.log?.(`[integration-host] ${entry.spec.principal}: a listener of its start failed: ${String(error)}`) })
          return adapter
        },
        config: () => ({}),
        events: {
          down: (reason, restarting) => {
            // A test host the pool ended once the install's check was done leaves with code 0: that is the check finishing, not a host that stopped. One that crashed still says so.
            const checkDone = entry.spec.kind === 'install-check' && entry.stopping && entry.exitCode === 0
            if (!checkDone) deps.log?.(`[integration-host] ${entry.spec.principal}: ${reason}${restarting ? '; it will be started again' : ''}`)
            deps.onEvent?.(entry.spec.principal, { kind: 'down', reason, restarting })
          },
          message: (message) => { deps.onMessage?.(entry.spec.principal, message) }
        },
        ...(deps.setTimer === undefined ? {} : { setTimer: deps.setTimer }),
        now
      })
    }
    return entry
  }

  /** Puts the least recently used on-demand host that may sleep to sleep, for the host `wanted`. False when none may: every one is busy or leaving. A background host is never one. */
  const sleepOne = async (wanted: HostSpec): Promise<boolean> => {
    const candidates = inPool('on-demand').filter((entry) => !entry.stopping && entry.spec.principal !== wanted.principal && deps.busy?.(entry.spec.principal) !== true)
    const victim = candidates.sort((a, b) => a.lastUsed - b.lastUsed)[0]
    if (victim === undefined) return false
    lastSlept = { ...note(victim.spec, undefined, heldBy(victim)), forKind: hostKindOf(wanted), forCostMb: costOf(wanted) }
    victim.supervisor.idle()
    try {
      await exited(victim)
    } catch (error) {
      // Still holding its view: picking it again would wait for it for ever, so this acquire gives up.
      deps.log?.(`[integration-host] ${String(error)}`)
      return false
    }
    return true
  }

  const acquireNow = async (principal: Principal, resolve: () => HostSpec | null): Promise<AcquireResult> => {
    if (closed) return refused('closed')
    await endings.get(principal)
    const spec = resolve()
    if (spec === null) return refused('unknown')
    if (spec.principal !== principal) throw new Error('a host was resolved for another principal than the one asked for')
    if (deps.privateSession && spec.kind === 'installed' && !spec.allowedInPrivate) return refused('private-window')
    let entry = entries.get(principal)
    if (entry?.stopping === true) return refused('ending')
    // A host of the other kind (the site's own copy, once the integration is installed) leaves, its session cleared, before this one starts.
    if (entry !== undefined && entry.spec.kind !== spec.kind) {
      await end(principal)
      entry = undefined
    }
    if (entry === undefined) {
      entry = make(spec, resolve)
      entries.set(principal, entry)
    }
    entry.lastUsed = now()
    if (!wantsToRun(entry)) {
      // A host put to sleep is still leaving: its successor waits for it, so two never share a session.
      let waited = false
      if (holdsView(entry)) {
        waited = true
        await exited(entry)
      }
      // What the host costs and the pool it counts in are read from the spec as it is when the room is made, and again if a wait changed them.
      let current: HostSpec | null = spec
      for (;;) {
        const wanted: HostSpec = current
        while (usedMb(hostPoolOf(wanted), entry) + costOf(wanted) > budgets[hostPoolOf(wanted)]) {
          waited = true
          // Only an on-demand host makes room by putting another to sleep: the background pool refuses, and nothing sleeps for it nor for a host dearer than its whole pool.
          if (hostPoolOf(wanted) === 'background' || costOf(wanted) > budgets['on-demand'] || !await sleepOne(wanted)) {
            lastRefused = note(wanted, entry)
            return { ok: false, reason: 'at-capacity', pool: hostPoolOf(wanted) }
          }
        }
        // A wait can outlast a switch-off: what is true after it decides, not what was true when the turn began.
        current = waited ? resolve() : wanted
        if (current === null) return refused('unknown')
        if (hostPoolOf(current) === hostPoolOf(wanted) && costOf(current) === costOf(wanted)) break
      }
      entry.spec = current
      entry.fresh = current
      entry.supervisor.start()
    }
    const adapter = entry.adapter
    if (adapter === undefined) return refused('restarting')
    const opened = await adapter.opened
    if (opened.ok) return { ok: true, adapter }
    // A host that could not open is not restarted on its backoff unless someone asks for it again.
    entry.supervisor.idle()
    return { ok: false, reason: 'failed', detail: opened.reason }
  }

  const sleepNow = async (principal: Principal): Promise<void> => {
    const entry = entries.get(principal)
    if (entry === undefined || entry.stopping || endings.has(principal)) return
    entry.supervisor.idle()
    await exited(entry)
  }

  const end = async (principal: Principal, kind?: HostSpec['kind']): Promise<void> => {
    const parsed = parsePrincipal(principal)
    if (parsed?.kind !== 'integration') throw new Error('only an integration has a host')
    const present = entries.get(principal)
    if (kind !== undefined && present !== undefined && present.spec.kind !== kind) return
    const running = endings.get(principal)
    if (running !== undefined) return await running
    const work = (async () => {
      const entry = entries.get(principal)
      if (entry !== undefined) {
        entry.stopping = true
        entry.supervisor.stop()
        await exited(entry)
      }
      await deps.clearStorage(parsed.origin, parsed.declarationId, entry?.spec.kind ?? kind)
      entries.delete(principal)
    })().finally(() => { endings.delete(principal) })
    endings.set(principal, work)
    return await work
  }

  return {
    acquire: async (principal, resolve) => await inTurn(async () => await acquireNow(principal, resolve)),
    touch: (principal) => {
      const entry = entries.get(principal)
      if (entry !== undefined) entry.lastUsed = now()
    },
    sleep: async (principal) => { await inTurn(async () => { await sleepNow(principal) }) },
    end,
    principalOfPort: (port) => [...entries.values()].find((entry) => entry.adapter?.port === port)?.spec.principal,
    adapterOf: (principal) => {
      const entry = entries.get(principal)
      return entry !== undefined && holdsView(entry) ? entry.adapter : undefined
    },
    live: () => [...entries.values()].filter(holdsView).map((entry) => entry.spec.principal),
    reading: () => {
      const poolReading = (pool: HostPoolName): PoolReading => {
        const hosts = inPool(pool).map((entry): HostReading => ({ principal: entry.spec.principal, kind: hostKindOf(entry.spec), pool, costMb: heldBy(entry), source: entry.spec.kind, state: holdsView(entry) ? 'live' : 'restarting' }))
        return { budgetMb: budgets[pool], usedMb: hosts.reduce((sum, host) => sum + host.costMb, 0), hosts }
      }
      return { pools: { background: poolReading('background'), 'on-demand': poolReading('on-demand') }, ...(lastRefused === undefined ? {} : { lastRefused }), ...(lastSlept === undefined ? {} : { lastSlept }) }
    },
    shutdown: async () => {
      closed = true
      const all = [...entries.values()]
      for (const entry of all) {
        entry.stopping = true
        entry.supervisor.stop()
      }
      await Promise.allSettled(all.map(async (entry) => { await exited(entry) }))
    }
  }
}
