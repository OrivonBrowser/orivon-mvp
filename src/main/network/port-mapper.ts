// Asks the person's router to forward one TCP port to this computer, so visitors of a site published from it can dial the IPFS node. It is used
// by the publish flow only, after the person's yes, and never while the node follows a tunnel. UPnP and NAT-PMP come from
// `@achingbrain/nat-port-mapper`; what is added here is the distrust the library does not have: a router is a device on a network of other
// devices, and any of them can answer.
//
//   - Only an address on the local network is a router: a gateway (and, for UPnP, the control URL its description names) elsewhere is never asked.
//   - The router's own address must be public. One that is private, or the carrier-grade 100.64.0.0/10, would map a port to nobody.
//   - The external port must be the one asked for, because the node announces the port it listens on and has no way to announce another.
//   - The lease is one hour and is renewed (the library for UPnP, `./pmp-router.ts` for NAT-PMP); the mapping is removed when the page lets go of the port and when Orivon quits (`../integration-host/host-routers.ts`).
//   - Nothing subscribes to events from the router.

import { upnpNat } from '@achingbrain/nat-port-mapper'
import type { Gateway } from '@achingbrain/nat-port-mapper'
import type { RouterMapping } from '../../contracts/index.js'
import { defaultGateway } from './default-gateway.js'
import { addressBeside, isLanAddress, isPublicInternetAddress } from './lan.js'
import { createPmpRouter } from './pmp-router.js'
import { searchGateways } from './router-search.js'

/** The lease asked of the router, in milliseconds as the library counts it; it is asked again before it ends. */
export const LEASE_MS = 3_600_000
/** All the router is given to answer, and the share of it NAT-PMP, which cannot be told from silence, may take. */
export const FIND_MS = 12_000
export const PMP_MS = 3000
/** How long removing the mapping may take before it is let go: the lease ends by itself. */
export const CLOSE_MS = 4000
/** The service the library reads the control URL of. */
const WAN_IP_CONNECTION_2 = 'urn:schemas-upnp-org:service:WANIPConnection:2'
/** Goes with every call to a gateway: the library posts with `fetch`, which would follow a router's redirect to whatever it names. */
const NO_REDIRECT = { redirect: 'error' } as const

/** A router found, and how: UPnP's description names a control URL, which is checked; NAT-PMP is asked at one address. */
export interface FoundRouter {
  readonly kind: 'upnp' | 'pmp'
  readonly gateway: Gateway
}

export interface PortMapperDeps {
  /** Whether the node follows a tunnel: then nothing is asked of any router. Read before each step. */
  readonly tunnel: () => boolean
  /** The routers worth asking, found until `signal` ends. The default asks NAT-PMP at the default gateway, then searches the network for UPnP. */
  readonly routers?: (signal: AbortSignal) => AsyncIterable<FoundRouter>
  /** Whether `host` is on the local network. */
  readonly isLan?: (host: string) => boolean
  /** The address of this computer a router at `gateway` forwards to. */
  readonly localAddress?: (gateway: string) => string | undefined
  /** Whether `address` is one the whole internet can dial. */
  readonly isPublic?: (address: string) => boolean
}

export interface PortMapper {
  /** Asks the router to forward `port` and answers what came of it. Never rejects. A mapping already held for the port is the answer; another port replaces it. */
  open: (port: number) => Promise<RouterMapping>
  /** Removes the mapping and stops asking. Never rejects, and returns within `CLOSE_MS`. */
  close: () => Promise<void>
  state: () => RouterMapping
  /** Called whenever the state changes; returns the unsubscribe. */
  onChange: (listener: () => void) => () => void
}

/** The library's routers, as this asks for them. */
async function * libraryRouters (signal: AbortSignal): AsyncGenerator<FoundRouter> {
  const address = await defaultGateway()
  if (address !== undefined) yield { kind: 'pmp', gateway: createPmpRouter(address) }
  const upnp = upnpNat({ ttl: LEASE_MS, autoRefresh: true })
  for await (const location of searchGateways(signal)) {
    // A description is read only from the local network, wherever a reply points.
    if (!isLanAddress(location.hostname)) continue
    let gateway: Gateway
    try {
      const asked = { ...NO_REDIRECT, signal }
      gateway = await upnp.getGateway(location, asked)
    } catch {
      continue
    }
    yield { kind: 'upnp', gateway }
  }
}

/**
 * Whether the control URL of a UPnP gateway's description stays on the gateway: plain HTTP, no credentials, the host and port of the description
 * itself. A description is whatever the device that answered the search sent, and the library posts to the URL it names as it is written. The
 * library keeps the description in a private member; a library whose members are not as read here is refused, never trusted.
 */
export function controlStaysOnGateway (gateway: Pick<Gateway, 'host' | 'port'>): boolean {
  try {
    const device = (gateway as unknown as { gateway?: { getService?: (type: string) => { controlURL?: unknown } } }).gateway
    const text = device?.getService?.(WAN_IP_CONNECTION_2)?.controlURL
    if (typeof text !== 'string') return false
    const url = new URL(text)
    return url.protocol === 'http:' && url.username === '' && url.password === '' && url.hostname === gateway.host && Number(url.port === '' ? 80 : url.port) === gateway.port
  } catch {
    return false
  }
}

/** Once the library thinks the description old it searches again with its own search, and posts to what that finds, unchecked. Kept for the gateway's life. */
function keepDescription (gateway: Gateway): void {
  const device = (gateway as unknown as { gateway?: { service?: { expires?: number } } }).gateway
  if (device?.service !== undefined) device.service.expires = Number.MAX_SAFE_INTEGER
}

const within = async (work: Promise<unknown>, ms: number): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([work.then(() => {}, () => {}), new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); timer.unref() })])
  clearTimeout(timer)
}

export function createPortMapper (deps: PortMapperDeps): PortMapper {
  const routers = deps.routers ?? libraryRouters
  const isLan = deps.isLan ?? isLanAddress
  const localAddress = deps.localAddress ?? ((gateway: string) => addressBeside(gateway))
  const isPublic = deps.isPublic ?? isPublicInternetAddress
  const listeners = new Set<() => void>()
  let current: RouterMapping = { state: 'off' }
  let held: { readonly gateway: Gateway, readonly port: number } | undefined
  let search: AbortController | undefined
  /** Counts the opens and closes, so a search that a close overtook gives its mapping back. */
  let turn = 0

  function set (next: RouterMapping): void {
    current = next
    for (const listener of [...listeners]) listener()
  }

  async function release (gateway: Gateway): Promise<void> {
    const asked = { ...NO_REDIRECT, signal: AbortSignal.timeout(CLOSE_MS) }
    await within(gateway.stop(asked), CLOSE_MS)
  }

  /** Tries one router: the mapped port, 'public' false for a router whose own address is private, or undefined for one that did not map. */
  async function attempt (found: FoundRouter, port: number, signal: AbortSignal): Promise<{ readonly mapped: boolean, readonly privateAddress: boolean }> {
    const { gateway } = found
    const none = { mapped: false, privateAddress: false }
    if (!isLan(gateway.host) || (found.kind === 'upnp' && !controlStaysOnGateway(gateway))) return none
    const own = localAddress(gateway.host)
    if (own === undefined) return none
    keepDescription(gateway)
    const asked = { ...NO_REDIRECT, signal }
    const external = await gateway.externalIp(asked)
    if (!isPublic(external)) return { mapped: false, privateAddress: true }
    const mapping = await gateway.map(port, own, { ...asked, protocol: 'tcp', externalPort: port, ttl: LEASE_MS, autoRefresh: true })
    if (mapping.externalPort !== port) {
      await gateway.unmap(port, asked).catch(() => {})
      return none
    }
    return { mapped: true, privateAddress: false }
  }

  async function open (port: number): Promise<RouterMapping> {
    if (current.state === 'mapped' && current.port === port) return current
    if (held !== undefined || search !== undefined) await close()
    if (deps.tunnel()) {
      set({ state: 'off' })
      return current
    }
    const mine = ++turn
    const controller = new AbortController()
    search = controller
    set({ state: 'searching' })
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(FIND_MS)])
    let privateAddress = false
    try {
      for await (const found of routers(signal)) {
        if (mine !== turn || deps.tunnel()) { await release(found.gateway); break }
        let outcome: Awaited<ReturnType<typeof attempt>> = { mapped: false, privateAddress: false }
        try {
          outcome = await attempt(found, port, found.kind === 'pmp' ? AbortSignal.any([signal, AbortSignal.timeout(PMP_MS)]) : signal)
        } catch {
          // A router that did not answer, or answered nonsense, is no router.
        }
        if (outcome.mapped) {
          if (mine !== turn) { await release(found.gateway); break }
          held = { gateway: found.gateway, port }
          set({ state: 'mapped', port })
          return current
        }
        privateAddress ||= outcome.privateAddress
        await release(found.gateway)
      }
    } catch {
      // Searching failed as a whole (no network interface, a socket that could not bind): nothing was mapped.
    } finally {
      if (search === controller) search = undefined
    }
    if (mine === turn) set({ state: privateAddress ? 'not-public' : 'none' })
    return current
  }

  async function close (): Promise<void> {
    turn += 1
    search?.abort()
    search = undefined
    const mapped = held
    held = undefined
    if (mapped !== undefined) await release(mapped.gateway)
    if (current.state !== 'off') set({ state: 'off' })
  }

  return {
    open: async (port) => await open(port).catch(() => current),
    close: async () => { await close().catch(() => {}) },
    state: () => current,
    onChange: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
