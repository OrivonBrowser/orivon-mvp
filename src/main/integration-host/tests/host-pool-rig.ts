// What the host pool's tests share: a spec for each declaration, a pool over fake hosts that keeps what it was asked and what it wrote to the log.
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createHostPool } from '../host-pool.js'
import type { HostEvent, HostPool, HostSpec } from '../host-pool.js'
import type { MemoryReading } from '../memory-pressure.js'
import { forkRig } from './host-fakes.js'

export const ORIGIN = 'https://offer.example'
export const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id)!
/** The machine short of memory, and with memory to spare: the line is 10% of the machine's. */
export const LOW: MemoryReading = { freeMb: 400, lineMb: 1600 }
export const ENOUGH: MemoryReading = { freeMb: 4000, lineMb: 1600 }
/** A component integration's host, which the pool takes from its `component` alone. */
export const COMPONENT = { component: {} as never }

export function specOf (id: string, extra: Partial<HostSpec> = {}): HostSpec {
  return {
    principal: principalOf(id),
    origin: ORIGIN,
    declarationId: id,
    kind: 'installed',
    allowedInPrivate: true,
    background: false,
    egress: false,
    tunnel: false,
    entryUrl: `${ORIGIN}/${id}.html`,
    source: { storage: undefined as never, bundleHash: 'h' },
    ...extra
  }
}

export interface Setup {
  readonly pool: HostPool
  readonly forks: ReturnType<typeof forkRig>
  readonly cleared: string[]
  /** The kind of host each cleared session belonged to, in the order cleared; `undefined` for a declaration that had no host. */
  readonly clearedKinds: Array<string | undefined>
  readonly timers: Array<() => void>
  readonly clock: { at: number }
  /** The lines the pool wrote to the log. */
  readonly logs: string[]
  /** What the pool reads of the machine's memory: set `reading` to change the answer (undefined: it cannot be read). */
  readonly memory: { reading: MemoryReading | undefined }
  /** The memory check the pool asked to have repeated, how often, and how many times it was stopped. */
  readonly repeated: { readonly runs: Array<() => void>, readonly everyMs: number[], stops: number }
}

export function setup (options: { privateSession?: boolean, exitWaitMs?: number, onEvent?: (principal: string, event: HostEvent) => void, busy?: (principal: string) => boolean } = {}): Setup {
  const forks = forkRig()
  const cleared: string[] = []
  const clearedKinds: Array<string | undefined> = []
  const timers: Array<() => void> = []
  const clock = { at: 1 }
  const logs: string[] = []
  const memory: Setup['memory'] = { reading: ENOUGH }
  const repeated: Setup['repeated'] = { runs: [], everyMs: [], stops: 0 }
  const pool = createHostPool({
    privateSession: options.privateSession ?? false,
    fork: forks.fork,
    memory: { read: () => memory.reading, repeat: (run, ms) => { repeated.runs.push(run); repeated.everyMs.push(ms); return () => { repeated.stops += 1 } } },
    ...(options.busy === undefined ? {} : { busy: options.busy }),
    clearStorage: async (origin, id, kind) => { cleared.push(`${origin}#${id}`); clearedKinds.push(kind) },
    now: () => { clock.at += 1; return clock.at },
    setTimer: (callback) => { timers.push(callback); return 0 },
    exitWaitMs: options.exitWaitMs ?? 50,
    log: (message) => { logs.push(message) },
    ...(options.onEvent === undefined ? {} : { onEvent: options.onEvent })
  })
  return { pool, forks, cleared, clearedKinds, timers, clock, logs, memory, repeated }
}

export const acquire = async (pool: HostPool, id: string, extra: Partial<HostSpec> = {}) => await pool.acquire(principalOf(id), () => specOf(id, extra))
