// What the page offers the browser as a tunnel: a stream or a datagram channel for one identity, through that identity's own tunnel
// (instances.ts). A rejection says whether the far end or the tunnel failed, as `TunnelOpener` asks: `notFound` and `reset` are about the far
// end and say nothing of the tunnel, `limit` is that there is no room for another, and anything else counts against it. The isolation token
// is a key of the table here and goes nowhere else: no log, fact or error holds it.
import type { TunnelDatagramOpener, TunnelOpener, TunnelStream } from '../../../contracts/index.js'
import { AcquireError } from './instances.js'
import type { Instances, Lease, TcpStream } from './instances.js'
import { scrubbed } from './scrub.js'

/** A stream that does not open in this time is a stall of the tunnel: the client has a limit of its own for a connect, and one measured once did not return in 90 s. */
export const CONNECT_TIMEOUT_MS = 45_000

export interface OpenerDeps {
  readonly instances: Instances
  /** Resolves once the level the person chose is known, so no tunnel starts at another. */
  readonly ready: () => Promise<void>
  readonly connectTimeoutMs?: number
}

const coded = (error: unknown, code?: string): Error => {
  const made = new Error(scrubbed(error instanceof Error ? error.message : String(error)))
  return code === undefined ? made : Object.assign(made, { code })
}

async function leaseOf (deps: OpenerDeps, isolation: string): Promise<Lease> {
  await deps.ready()
  try {
    return await deps.instances.acquire(isolation)
  } catch (error) {
    throw coded(error, error instanceof AcquireError && error.kind === 'cap' ? 'limit' : undefined)
  }
}

/** The sides of a channel, releasing `lease` once what the far end sends has ended, or the channel was given up. */
function released<T> (lease: Lease, channel: { readonly readable: ReadableStream<T>, readonly writable: WritableStream<T> }): { readable: ReadableStream<T>, writable: WritableStream<T> } {
  const through = new TransformStream<T, T>()
  channel.readable.pipeTo(through.writable).catch(() => {}).finally(() => { lease.release() })
  return { readable: through.readable, writable: channel.writable }
}

export function createOpener (deps: OpenerDeps): TunnelOpener {
  const limitMs = deps.connectTimeoutMs ?? CONNECT_TIMEOUT_MS
  return async ({ host, port, isolation }): Promise<TunnelStream> => {
    const lease = await leaseOf(deps, isolation)
    const began = Date.now()
    const opening = lease.tunnel.connectTcp(host, port)
    let timer: ReturnType<typeof setTimeout> | undefined
    let stream: TcpStream
    try {
      stream = await Promise.race([opening, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error('the connection through Nym took too long')) }, limitMs) })])
    } catch (error) {
      // A stream that opens after the refusal is closed, not left open.
      opening.then(async (late) => { await late.writable.abort().catch(() => {}); await late.readable.cancel().catch(() => {}) }, () => {}).catch(() => {})
      const code = (error as { code?: unknown } | null)?.code
      const farEnd = code === 'notFound' || code === 'reset' ? code : undefined
      lease.report(farEnd === undefined ? 'stalled' : 'refused', began)
      lease.release()
      throw coded(error, farEnd)
    } finally {
      clearTimeout(timer)
    }
    lease.report('opened')
    return released(lease, stream)
  }
}

export function createDatagramOpener (deps: Pick<OpenerDeps, 'instances' | 'ready'>): TunnelDatagramOpener {
  return async ({ isolation }) => {
    const lease = await leaseOf(deps as OpenerDeps, isolation)
    try {
      return released(lease, await lease.tunnel.bindUdp())
    } catch (error) {
      // A socket that cannot be bound is the tunnel's fault.
      lease.report('stalled')
      lease.release()
      throw coded(error)
    }
  }
}
