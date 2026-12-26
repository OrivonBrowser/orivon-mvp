// The shapes of the host pool (`./host-pool.ts`): what starts a host, what the pool tells of one, what it reads and what it offers. Types only.
import type { Principal } from '../../broker/policy/principal.js'
import type { TunnelKind } from '../route/route-state.js'
import type { ProcessInfo } from '../verifier/process-supervisor.js'
import type { ComponentLaunch } from './component-launch.js'
import type { HostSource } from './host-handler.js'
import type { HostMessage, HostPort, HostProcessAdapter } from './host-process.js'
import type { MemoryReading } from './memory-pressure.js'

/** What a host is made of: a page is one renderer, a component is a renderer and a Worker in it. */
export type HostKind = 'page' | 'worker' | 'component'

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
  /** `stopped`: the pool itself put the host to sleep or ended it while it opened, so it is no host that could not open. */
  | { readonly ok: false, readonly reason: Refusal | 'failed', readonly detail?: string, readonly stopped?: true }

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
