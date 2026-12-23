// One Nym tunnel per isolation token, so each identity the browser keeps apart has its own mixnet client and exit address. A tunnel
// starts at its app's first request (the request waits for it), is closed after ten minutes with nothing using it,
// and at most `cap` live at once: past that a new app is refused, never given another app's tunnel. DESIGN.md says why.

import type { Datagram } from './streams.js'

/** A stream through the mixnet, as the tunnel's Worker hands it over. */
export interface TcpStream {
  readonly readable: ReadableStream<Uint8Array>
  readonly writable: WritableStream<Uint8Array>
}

/** A datagram channel through the mixnet. */
export interface UdpChannel {
  readonly readable: ReadableStream<Datagram>
  readonly writable: WritableStream<Datagram>
}

/** One running tunnel. `disconnect` ends it with every stream and channel it carries. */
export interface Tunnel {
  connectTcp: (host: string, port: number) => Promise<TcpStream>
  bindUdp: () => Promise<UdpChannel>
  disconnect: () => Promise<void>
}

export type AcquireFailure = 'cap' | 'start-failed' | 'start-timeout'

/** Why a request got no tunnel: `cap` is a refusal, the others are a tunnel that did not come up. */
export class AcquireError extends Error {
  constructor (readonly kind: AcquireFailure, message: string) {
    super(message)
  }
}

/** What a stream's opening came to: `opened`, `stalled` (nothing answered: the tunnel may be dead) or `refused` (something answered, and said no). */
export type StreamOutcome = 'opened' | 'stalled' | 'refused'

/** A connection through a tunnel that nothing answered; a tunnel that stalls again and again is replaced. */
export class StallError extends Error {}

/** A tunnel held for a stream or an association: released when that ends. */
export interface Lease {
  readonly tunnel: Tunnel
  release: () => void
  /** Says how a stream's opening went, so a tunnel that carries nothing is replaced and not kept for every request to fail on. `since` is when the opening began. */
  report: (outcome: StreamOutcome, since?: number) => void
}

export interface InstancesSnapshot {
  readonly connecting: number
  readonly ready: number
  /** How many tunnels have been started, closed ones included. */
  readonly started: number
  /** Why the latest tunnel could not come up or was refused; cleared when a later one is ready. */
  readonly problem?: string
}

export interface InstancesDeps {
  /** Starts a tunnel for the user name `id`. */
  readonly start: (id: string) => Promise<Tunnel>
  readonly cap: number
  /** How long a request waits for its tunnel to come up. */
  readonly startWaitMs: number
  /** How long a tunnel nothing uses is kept. */
  readonly idleMs: number
  readonly onChange: (snapshot: InstancesSnapshot) => void
  }

/** The longest `problem` text, so that a page can draw it whole. */
const MAX_PROBLEM = 400
/** Long enough for the three attempts of 30 s to bring a tunnel up (tunnel-start.ts), so a request is not given up on while the next attempt is still coming. */
export const DEFAULT_START_WAIT_MS = 95_000
export const DEFAULT_IDLE_MS = 10 * 60_000
/** Stalled openings in a row that end a tunnel: a new one has to prove itself, so it gets fewer; DESIGN.md says why. */
export const STALLS_TO_REPLACE_NEW = 2
export const STALLS_TO_REPLACE = 3
/** An identity's tunnel is replaced for stalls once in this time: what a page asks for decides what stalls, so it must not be able to renew the tunnel of everyone who shares it as often as it likes. */
export const MIN_REPLACE_GAP_MS = 60_000

interface Entry {
  readonly id: string
  readonly starting: Promise<Tunnel>
  tunnel?: Tunnel
  leases: number
  /** Openings in a row that stalled, and whether any stream has ever opened. */
  stalls: number
  proven: boolean
  /** The `renewals` count when it began: a tunnel begun before a later renewal is replaced once nothing uses it. */
  readonly renewal: number
  /** When a stream last opened: a stall of an opening that began before it says nothing, since the tunnel carried something meanwhile. */
  lastOpenedAt: number
  idleSince: number
  idleTimer?: ReturnType<typeof setTimeout>
  gone: boolean
}

export interface Instances {
  /** Resolves with a lease on the tunnel of `id`, starting it if need be; rejects with an `AcquireError`. */
  acquire: (id: string) => Promise<Lease>
  /** Replaces every tunnel started so far, as soon as nothing is using it: one that is idle is closed now, one in use when its last stream or association ends. The next request starts a new one. */
  renewAll: () => void
  /** Closes every tunnel. */
  closeAll: () => Promise<void>
  snapshot: () => InstancesSnapshot
}

function describe (error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** A reason short enough for main to accept in a message. */
function bounded (text: string): string {
  return text.length > MAX_PROBLEM ? `${text.slice(0, MAX_PROBLEM - 1)}…` : text
}

export function createInstances (deps: InstancesDeps): Instances {
  const entries = new Map<string, Entry>()
  let problem: string | undefined
  let started = 0
  const replacedAt = new Map<string, number>()
  let renewals = 0

  const snapshot = (): InstancesSnapshot => {
    let ready = 0
    let connecting = 0
    for (const entry of entries.values()) {
      if (entry.tunnel === undefined) connecting += 1
      else ready += 1
    }
    return { connecting, ready, started, ...(problem === undefined ? {} : { problem }) }
  }
  const changed = (): void => { deps.onChange(snapshot()) }

  const retire = (entry: Entry): void => {
    if (entry.gone) return
    entry.gone = true
    clearTimeout(entry.idleTimer)
    if (entries.get(entry.id) === entry) entries.delete(entry.id)
    const tunnel = entry.tunnel
    if (tunnel !== undefined) tunnel.disconnect().catch((error: unknown) => { console.error('[nym] closing a tunnel failed:', describe(error)) })
    changed()
  }

  const armIdle = (entry: Entry): void => {
    if (entry.renewal !== renewals) { retire(entry); return }
    clearTimeout(entry.idleTimer)
    entry.idleSince = Date.now()
    entry.idleTimer = setTimeout(() => { retire(entry) }, deps.idleMs)
    // Under Node, where the tests run, the timer must not keep the process up; a page's timer is a number.
    ;(entry.idleTimer as { unref?: () => void }).unref?.()
  }

  /** Room for one more: the tunnel idle longest goes if every slot is taken and some tunnel has nobody on it. */
  const makeRoom = (): boolean => {
    if (entries.size < deps.cap) return true
    let oldest: Entry | undefined
    for (const entry of entries.values()) {
      if (entry.tunnel === undefined || entry.leases > 0) continue
      if (oldest === undefined || entry.idleSince < oldest.idleSince) oldest = entry
    }
    if (oldest === undefined) return false
    retire(oldest)
    return true
  }

  const begin = (id: string): Entry => {
    started += 1
    const starting = deps.start(id)
    const entry: Entry = { id, starting, renewal: renewals, leases: 0, stalls: 0, proven: false, lastOpenedAt: 0, idleSince: Date.now(), gone: false }
    entries.set(id, entry)
    starting.then(
      (tunnel) => {
        if (entry.gone) { tunnel.disconnect().catch(() => {}); return }
        entry.tunnel = tunnel
        problem = undefined
        if (entry.leases === 0) armIdle(entry)
        changed()
      },
      (error: unknown) => {
        if (entry.gone) return
        problem = bounded(`a Nym tunnel could not come up: ${describe(error)}`)
        retire(entry)
      }
    )
    changed()
    return entry
  }

  const acquire = async (id: string): Promise<Lease> => {
    let entry = entries.get(id)
    if (entry === undefined) {
      if (!makeRoom()) {
        problem = `${String(deps.cap)} apps already have a Nym tunnel open, which is the most this computer keeps; another can start once one has been idle for a while`
        changed()
        throw new AcquireError('cap', problem)
      }
      entry = begin(id)
    }
    const waiting = entry
    // Holding the entry while it starts keeps it from being taken as idle, and a lease on a tunnel that fails is dropped with it.
    waiting.leases += 1
    clearTimeout(waiting.idleTimer)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const tunnel = await Promise.race([
        waiting.starting,
        new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new AcquireError('start-timeout', `the Nym tunnel did not come up within ${String(Math.round(deps.startWaitMs / 1000))} s`)) }, deps.startWaitMs) })
      ])
      if (waiting.gone) throw new AcquireError('start-failed', 'the Nym tunnel was closed while it started')
      let released = false
      return {
        tunnel,
        report: (outcome, since) => {
          if (outcome === 'opened') { waiting.stalls = 0; waiting.proven = true; waiting.lastOpenedAt = Date.now(); return }
          if (outcome === 'refused' || waiting.gone) return
          if (since !== undefined && since < waiting.lastOpenedAt) return
          waiting.stalls += 1
          const last = replacedAt.get(waiting.id)
          if (waiting.stalls >= (waiting.proven ? STALLS_TO_REPLACE : STALLS_TO_REPLACE_NEW) && (last === undefined || Date.now() - last >= MIN_REPLACE_GAP_MS)) {
            replacedAt.set(waiting.id, Date.now())
            problem = bounded('a Nym tunnel carried nothing, so it was closed; the next connection starts another')
            retire(waiting)
          }
        },
        release: () => {
          if (released) return
          released = true
          waiting.leases -= 1
          if (waiting.leases === 0 && !waiting.gone) armIdle(waiting)
        }
      }
    } catch (error) {
      waiting.leases -= 1
      if (waiting.leases === 0 && !waiting.gone && waiting.tunnel !== undefined) armIdle(waiting)
      if (error instanceof AcquireError) throw error
      throw new AcquireError('start-failed', describe(error))
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    acquire,
    snapshot,
    renewAll: () => {
      renewals += 1
      for (const entry of [...entries.values()]) { if (entry.tunnel !== undefined && entry.leases === 0) retire(entry) }
    },
    closeAll: async () => {
      const all = [...entries.values()]
      for (const entry of all) clearTimeout(entry.idleTimer)
      await Promise.all(all.map(async (entry) => {
        entry.gone = true
        entries.delete(entry.id)
        const tunnel = entry.tunnel ?? await entry.starting.catch(() => undefined)
        await tunnel?.disconnect().catch(() => {})
      }))
      changed()
    }
  }
}
