// The address an app chose for `listen` or `udpBind`, and the port it chose to
// leave from on `connect` or `connectSecure`: what each may be, for
// ./net-listen.ts, ./net-udp.ts, ./net.ts and ./net-connect-secure.ts.

import type { BindScope, IpFamily } from '../../contracts/index.js'
import type { DestroyResource } from '../handles/handle-contracts.js'
import type { CreateBrokerOptions } from '../broker-contracts.js'
import { fail } from '../errors.js'
import { chosenBindAddress, literalFamily, LOOPBACK_ADDRESS } from '../policy/bind-scope.js'
import { reachableAddresses } from '../policy/local-addresses.js'
import { landedOnTaken, requestedFamily } from './net-bind-grant.js'
import type { ListenerRegistry } from './listener-registry.js'

/**
 * The IP version a bind opens, and the address literal it asked for. A chosen
 * address decides the version, so anything that is not a literal, or a
 * `family` that does not fit it, is 'invalid'. Asked before any grant is read.
 */
export function requestedBind (opts: { readonly family?: unknown, readonly address?: unknown }, method: string): { family: IpFamily, literal?: string } {
  const family = requestedFamily(opts.family, method)
  if (opts.address === undefined) return { family }
  const decided = literalFamily(opts.address)
  if (decided === undefined) throw fail('invalid', `${method}: address must be an IP address literal`)
  if (opts.family !== undefined && family !== decided) throw fail('invalid', `${method}: family does not fit the address`)
  return { family: decided, literal: opts.address as string }
}

/**
 * The address to open for `literal`, once the grant has allowed the scope: one
 * this computer may be asked for at that scope, or 'unreachable' as a system
 * answers for an address it does not have. While a tab sends `origin` through a
 * tunnel no network address is one, as `net.localAddresses` tells none: the
 * answer would say which addresses the tunnel hides.
 */
export function allowedAddress (scope: BindScope, literal: string | undefined, origin: string, deps: Pick<CreateBrokerOptions, 'interfaces' | 'tunnelledByTab'>): string | undefined {
  if (literal === undefined) return undefined
  const told = scope === 'network' && deps.tunnelledByTab?.(origin) !== true
  const reachable = told ? reachableAddresses(deps.interfaces?.() ?? {}).map((one) => one.address) : []
  const address = chosenBindAddress(scope, literal, reachable)
  if (address === undefined) throw fail('unreachable', 'this address cannot be opened at this scope', undefined, 'EADDRNOTAVAIL')
  return address
}

/** Whether a bind holds its port on `127.0.0.1`, where a page's own media and a `web.embed` local pattern load from. */
export function holdsIpv4Loopback (family: IpFamily, address: string | undefined): boolean {
  return family !== 'ipv6' && (address === undefined || address === LOOPBACK_ADDRESS)
}

/** The port `connect` or `connectSecure` was asked to leave from. */
export function requestedLocalPort (value: unknown, method: string): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1024 || value > 65535) throw fail('invalid', `${method}: localPort must be an integer from 1024 to 65535`)
  return value
}

/** The refusal of a chosen port for a connection that a proxy or a tunnel carries, which leaves from a port of its own. */
export const noPortOfItsOwn = (): Error => fail('denied', 'a connection through a proxy or tunnel has no port of the app\'s choosing')

/** What tells which TCP ports are held: the listeners, and the ports connections were made to leave from. */
export interface HeldTcpPorts {
  readonly listeners: ListenerRegistry
  readonly leaving: ListenerRegistry
}

/**
 * Runs `dial` from the chosen port, recording the port as `origin`'s until the
 * connection is destroyed. Without one, it is `dial` alone. 'limit' for a port
 * Orivon itself listens on, or another principal holds: a listener, or a
 * connection from a port it chose.
 */
export async function dialFromPort<T extends { readonly destroy: DestroyResource }> (
  { listeners, leaving }: HeldTcpPorts,
  origin: string,
  localPort: number | undefined,
  deps: Pick<CreateBrokerOptions, 'ownLoopbackPort'>,
  dial: () => Promise<T>
): Promise<T> {
  if (localPort === undefined) return await dial()
  if (landedOnTaken(deps, listeners, localPort, origin, leaving)) throw fail('limit', 'the chosen port is in use', undefined, 'EADDRINUSE')
  const release = leaving.add(origin, localPort)
  try {
    const dialed = await dial()
    return { ...dialed, destroy: async (reason) => { release(); await dialed.destroy(reason) } }
  } catch (error) {
    release()
    throw error
  }
}
