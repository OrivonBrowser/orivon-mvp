// The rig the lifetime manager's tests share: a manager over a pool that only records, with the clock and the timers in the test's hands.
import { vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createStrikes } from '../../../integrations/strikes.js'
import type { AcquireResult, HostEvent, HostPool, HostSpec } from '../host-pool.js'
import { createCallsInFlight } from '../calls-in-flight.js'
import type { CallsInFlight } from '../calls-in-flight.js'
import { createLifetimeManager } from '../lifetime-manager.js'
import type { LifetimeManager } from '../lifetime-manager.js'

export const ORIGIN = 'https://offer.example'
export const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id)!
export const IDLE = 1_000

export function specOf (id: string, background = false, idleMs?: number): HostSpec {
  return { ...(idleMs === undefined ? {} : { idleMs }), principal: principalOf(id), origin: ORIGIN, declarationId: id, kind: 'installed', allowedInPrivate: true, background, egress: false, tunnel: false, entryUrl: `${ORIGIN}/${id}.html`, source: { storage: undefined as never, bundleHash: 'h' } }
}

export interface Rig {
  readonly calls: CallsInFlight
  readonly manager: LifetimeManager
  readonly pool: Pick<HostPool, 'acquire' | 'sleep'> & { readonly acquired: string[], readonly slept: string[] }
  readonly time: { at: number }
  /** Runs every timer that is due at `time.at`. */
  readonly fire: () => void
  readonly timers: Array<{ at: number, run: () => void, cancelled: boolean }>
  readonly send: (id: string, event: HostEvent) => void
  readonly changes: string[]
  readonly logs: string[]
  /** The principals whose host is up. */
  readonly alive: Set<string>
  /** The ids that have Background execution now; change it to change what the registry says. */
  readonly background: Set<string>
}

export function rig (options: { backgrounds?: string[], refuse?: Record<string, AcquireResult>, installed?: string[], busy?: (principal: string) => boolean, idleOf?: Record<string, number>, noIdleMs?: boolean } = {}): Rig {
  const time = { at: 100_000 }
  const timers: Rig['timers'] = []
  const logs: string[] = []
  const acquired: string[] = []
  const slept: string[] = []
  const background = new Set(options.backgrounds ?? [])
  const alive = new Set<string>()
  const calls = createCallsInFlight(() => time.at)
  const pool: Rig['pool'] = {
    acquired,
    slept,
    acquire: vi.fn(async (principal: string, resolve: () => HostSpec | null): Promise<AcquireResult> => {
      acquired.push(principal)
      resolve()
      const refused = options.refuse?.[principal]
      if (refused === undefined || refused.ok) alive.add(principal)
      return refused ?? { ok: true, adapter: {} as never }
    }),
    sleep: vi.fn(async (principal: string) => { slept.push(principal); alive.delete(principal) })
  }
  const installed = options.installed ?? [...background]
  const manager = createLifetimeManager({
    pool,
    live: (principal) => alive.has(principal),
    specOf: (principal) => {
      const id = installed.find((candidate) => principalOf(candidate) === principal)
      return id === undefined ? null : specOf(id, background.has(id), options.idleOf?.[id])
    },
    installed: () => installed.map(principalOf),
    ...(options.busy === undefined ? {} : { busy: options.busy }),
    strikes: createStrikes({ now: () => time.at }),
    nameOf: (principal) => principal === principalOf('a') || principal === principalOf('b') ? 'Feed node' : undefined,
    ...(options.noIdleMs === true ? {} : { idleMs: IDLE }),
    calls,
    now: () => time.at,
    setTimer: (run, ms) => {
      const timer = { at: time.at + ms, run, cancelled: false }
      timers.push(timer)
      return () => { timer.cancelled = true }
    },
    log: (message) => { logs.push(message) }
  })
  const changes: string[] = []
  manager.onChange((principal) => { changes.push(principal) })
  return {
    calls,
    manager,
    pool,
    time,
    timers,
    logs,
    changes,
    alive,
    background,
    fire: () => { for (const timer of timers.filter((candidate) => !candidate.cancelled && candidate.at <= time.at)) { timer.cancelled = true; timer.run() } },
    send: (id, event) => { manager.onEvent(principalOf(id), event) }
  }
}

export const settle = async (): Promise<void> => { await new Promise<void>((resolve) => { setImmediate(resolve) }) }
