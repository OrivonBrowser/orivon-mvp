// A NAT-PMP router as a `Gateway`, over the library's client, which is used for one request at a time and then closed. The library counts a
// lifetime in milliseconds where the protocol counts seconds, its `stop()` sends no removal, and a request the router never answers blocks
// every later one on the same client. So the lifetime is turned into seconds, the renewal and the removal are driven here, and no client is
// kept between requests.

import { pmpNat } from '@achingbrain/nat-port-mapper'
import type { Gateway, MapPortOptions, PortMapping } from '@achingbrain/nat-port-mapper'
import { dropPmpGateway, guardPmpGateway } from './pmp-guard.js'

/** The lease when the caller names none, in milliseconds. */
const DEFAULT_LEASE_MS = 3_600_000
/** A renewal or a removal the router did not answer by now is taken as lost. */
export const ANSWER_MS = 1000
/** A removal is sent this many times before it is given up: UDP loses packets, and the lease is then what ends the mapping. */
export const REMOVAL_TRIES = 3
/** How long after a renewal that failed the next one is tried: a computer that slept or was offline gets its mapping back. */
export const RENEW_RETRY_MS = 60_000
/** The shortest lease a renewal is timed by, so a router that grants next to nothing is not asked without pause. */
const SHORTEST_LEASE_MS = 2000

interface Held {
  readonly port: number
  readonly host: string
  readonly options: MapPortOptions
}

/** When to ask again: half the lease, as the protocol advises, so that a renewal that fails leaves time for more. */
export function renewalDelay (renewed: boolean, leaseMs: number): number {
  return renewed ? leaseMs / 2 : RENEW_RETRY_MS
}

export function createPmpRouter (address: string): Gateway {
  let held: Held | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let renewal: AbortController | undefined

  /** One request on a client of its own. */
  async function once<T> (work: (client: Gateway) => Promise<T>, onLease?: (seconds: number) => void): Promise<T> {
    const client = pmpNat(address, { autoRefresh: false })
    if (!guardPmpGateway(client, onLease)) {
      dropPmpGateway(client)
      throw new Error('the NAT-PMP client is not the one this guards')
    }
    try {
      return await work(client)
    } finally {
      await client.stop().catch(() => {})
      // A `stop` that failed leaves the socket open.
      dropPmpGateway(client)
    }
  }

  const leaseOf = (options: MapPortOptions): number => options.ttl ?? DEFAULT_LEASE_MS

  /** The library writes `ttl` into the request as it is, and the protocol reads it as seconds. `leaseMs` is the lease the router gave, never longer than the one asked for. */
  const ask = async (entry: Held, signal: AbortSignal | undefined): Promise<{ readonly mapping: PortMapping, readonly leaseMs: number }> => {
    const asked = leaseOf(entry.options)
    let leaseMs = asked
    const mapping = await once(async (client) => await client.map(entry.port, entry.host, { ...entry.options, ttl: Math.ceil(asked / 1000), autoRefresh: false, ...(signal === undefined ? {} : { signal }) }), (seconds) => { leaseMs = Math.min(asked, Math.max(SHORTEST_LEASE_MS, seconds * 1000)) })
    return { mapping, leaseMs }
  }

  function schedule (entry: Held, after: number): void {
    clearTimeout(timer)
    timer = setTimeout(() => { void renew(entry) }, after) // orivon:floating-ok -- renew never rejects
    timer.unref()
  }

  async function renew (entry: Held): Promise<void> {
    const controller = new AbortController()
    renewal = controller
    let renewed = false
    let leaseMs = leaseOf(entry.options)
    try {
      const { mapping, leaseMs: given } = await ask(entry, AbortSignal.any([controller.signal, AbortSignal.timeout(ANSWER_MS)]))
      leaseMs = given
      renewed = mapping.externalPort === (entry.options.externalPort ?? entry.port)
    } catch {
      // Tried again below.
    }
    if (held !== entry) return
    schedule(entry, renewalDelay(renewed, leaseMs))
  }

  function forget (): Held | undefined {
    const entry = held
    held = undefined
    clearTimeout(timer)
    renewal?.abort()
    return entry
  }

  async function remove (port: number): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await once(async (client) => { await client.unmap(port, { signal: AbortSignal.timeout(ANSWER_MS) }) })
        return
      } catch (error) {
        if (attempt < REMOVAL_TRIES) continue
        console.warn('[router] the router did not confirm that a forwarded port was closed; its lease ends it')
        throw error
      }
    }
  }

  return {
    id: address,
    host: address,
    port: 5351,
    family: 'IPv4',
    externalIp: async (options) => await once(async (client) => await client.externalIp(options)),
    map: async (port, host, options = {}) => {
      forget()
      const { signal, ...kept } = options
      const entry: Held = { port, host, options: kept }
      // Held before the router answers: a request that was sent may have opened the port even when the answer is lost.
      held = entry
      const { mapping, leaseMs } = await ask(entry, signal)
      if (held === entry) schedule(entry, renewalDelay(true, leaseMs))
      return mapping
    },
    mapAll: async function * () { throw new Error('not used: a port is mapped for one address') },
    unmap: async (port) => {
      if (held?.port === port) forget()
      await remove(port)
    },
    stop: async () => {
      const entry = forget()
      if (entry !== undefined) await remove(entry.port)
    }
  }
}
