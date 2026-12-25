// The library's removal of a UPnP mapping sends no protocol, which a router may refuse, and names the port asked for, not the one the router chose.
// Put around its gateway: the chosen port is kept as each mapping is made, and the removal names it with the mapping's protocol. A library whose
// members are not as read here is refused, never trusted.

import type { Gateway, MapPortOptions } from '@achingbrain/nat-port-mapper'

/** The service the library posts its actions to. */
export const WAN_IP_CONNECTION_2 = 'urn:schemas-upnp-org:service:WANIPConnection:2'

interface Mapping {
  readonly externalPort: string
  readonly protocol: string
  readonly refreshTimeout?: ReturnType<typeof setTimeout>
  reservedPort?: number
}

interface UpnpMembers {
  readonly mappings?: Map<number, Mapping[]>
  mapPort?: (localPort: number, localHost: string, options?: MapPortOptions) => Promise<number>
  readonly getGateway?: (options?: MapPortOptions) => Promise<{ run: (service: string, action: string, args: ReadonlyArray<readonly [string, unknown]>, options?: MapPortOptions) => Promise<unknown> }>
}

/** Makes `gateway` remove what it mapped by the right port and protocol, its `stop` included. False: nothing was changed. */
export function guardUpnpUnmap (gateway: Gateway): boolean {
  const members = gateway as unknown as UpnpMembers
  const { mappings, mapPort, getGateway } = members
  if (!(mappings instanceof Map) || typeof mapPort !== 'function' || typeof getGateway !== 'function') return false
  members.mapPort = async (localPort, localHost, options) => {
    const reserved = await mapPort.call(gateway, localPort, localHost, options)
    const made = mappings.get(localPort)?.at(-1)
    if (made !== undefined && Number.isInteger(reserved)) made.reservedPort = reserved
    return reserved
  }
  gateway.unmap = async (localPort, options) => {
    for (const mapping of mappings.get(localPort) ?? []) {
      clearTimeout(mapping.refreshTimeout)
      try {
        const device = await getGateway.call(gateway, options)
        await device.run(WAN_IP_CONNECTION_2, 'DeletePortMapping', [['NewRemoteHost', ''], ['NewExternalPort', mapping.reservedPort ?? mapping.externalPort], ['NewProtocol', mapping.protocol]], options)
      } catch {
        console.warn('[router] the router did not confirm that a forwarded port was closed; its lease ends it')
      }
    }
    mappings.delete(localPort)
  }
  return true
}
