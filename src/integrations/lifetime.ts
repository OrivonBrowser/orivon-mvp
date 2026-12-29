// How long a hosted integration runs. One that was given Background execution runs from the browser's start, with a tab of its site open
// or none, and ends with the browser. One that was not starts when something calls it and sleeps once it goes unused: after one minute when a
// start has nothing to win back, else after ten (a protocol's after fifteen). The states, and the questions the manager asks of them. Pure: no clock is read and nothing is started.
import type { Integration } from '../contracts/index.js'

/** How long an on-demand host may go without a call before it sleeps. */
export const IDLE_MS = 10 * 60_000
/** The same for a host that holds nothing a start would have to win back. */
export const SHORT_IDLE_MS = 60_000

/** The same for a host that serves addresses: the mounts it holds in memory are read for up to twelve minutes (a fresh and then a stale mounted site), so it outlasts that. */
export const MOUNT_IDLE_MS = 15 * 60_000

/** What of a declaration says whether a start of its host has something to win back. */
export interface HostCost {
  readonly type: Integration['type']
  readonly capabilities?: Integration['capabilities']
  readonly runner?: string
  readonly panel?: string
}

/**
 * How long the host of a declaration may go unused. Fifteen for a protocol, whose mounts an open page goes on reading. One minute when it declares no capability (no network it synced over, no device, no
 * secret), is not a tunnel and has no runner or panel; ten otherwise. Read from the declaration alone, never from who it is.
 */
export function idleMsFor ({ type, capabilities, runner, panel }: HostCost): number {
  if (type === 'protocol') return MOUNT_IDLE_MS
  const holdsNothing = Object.keys(capabilities ?? {}).length === 0 && type !== 'tunnel' && runner === undefined && panel === undefined
  return holdsNothing ? SHORT_IDLE_MS : IDLE_MS
}

/**
 * `idle`: no host runs. `starting`: one is being made, or waits on the supervisor's backoff after a crash. `running`: its document is up.
 * `sleeping`: it was told to leave and has not yet. `failed`: the browser has given up on it until a call answers well.
 */
export type LifetimeState = 'idle' | 'starting' | 'running' | 'sleeping' | 'failed'

/** `ask`: something needs the host. `up`: its document is up. `sleep`: it is told to leave. `exit`: it left. `crash`: it left and the supervisor starts it again. `fail`: three strikes. `recover`: a call answered well, so a host is up. `lapse`: the strikes aged out with no host up. */
export type LifetimeEvent = 'ask' | 'up' | 'sleep' | 'exit' | 'crash' | 'fail' | 'recover' | 'lapse'

/** What a host's health is when it is not simply working. */
export type HostedCondition =
  | { readonly status: 'starting' }
  | { readonly status: 'needs-setup', readonly reason: string, readonly startFailed?: true }
  | { readonly status: 'failing', readonly reason: string, readonly since: number, readonly strikes: number }

export function lifetimeStep (state: LifetimeState, event: LifetimeEvent): LifetimeState {
  switch (event) {
    case 'ask':
      return state === 'running' ? 'running' : 'starting'
    case 'up':
      // A document that is up is a fact whatever was expected: a host started while its predecessor was leaving finds the state idle.
      return state === 'failed' ? 'failed' : 'running'
    case 'sleep':
      return state === 'idle' || state === 'failed' ? state : 'sleeping'
    case 'exit':
      return state === 'failed' ? 'failed' : 'idle'
    case 'crash':
      return state === 'failed' ? 'failed' : 'starting'
    case 'fail':
      return 'failed'
    case 'recover':
      return state === 'failed' ? 'running' : state
    case 'lapse':
      return state === 'failed' ? 'idle' : state
  }
}

export interface IdleFacts {
  readonly background: boolean
  /** When the host was last asked for (milliseconds since the epoch). */
  readonly lastUsed: number
  readonly now: number
  readonly idleMs?: number
}

/** Whether a host has gone unused long enough to sleep. A host that runs in the background never does. */
export function dueToSleep ({ background, lastUsed, now, idleMs = IDLE_MS }: IdleFacts): boolean {
  return !background && now - lastUsed >= idleMs
}

/** The principals whose host starts with the browser: those with Background execution, in the order given. */
export function wakesAtLaunch (hosts: ReadonlyArray<{ readonly principal: string, readonly background: boolean }>): string[] {
  return hosts.filter((host) => host.background).map((host) => host.principal)
}
