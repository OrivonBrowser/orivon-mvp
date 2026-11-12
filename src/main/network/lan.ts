// Which addresses are this computer's own local network, and which are the open internet, for the port mapper. Pure.

import { networkInterfaces } from 'node:os'
import { isPublicUnicast } from '../../broker/policy/address.js'

function octets (address: string): readonly [number, number, number, number] | undefined {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(address)
  if (match === null) return undefined
  const parts = match.slice(1).map(Number)
  return parts.every((part) => part <= 255) ? parts as unknown as [number, number, number, number] : undefined
}

/** A private IPv4 address of the ranges a home or office router hands out: 10/8, 172.16/12 and 192.168/16. */
export function isLanAddress (address: string): boolean {
  const parts = octets(address)
  if (parts === undefined) return false
  const [a, b] = parts
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

/** Whether `address` is one the whole internet can dial: public, so not private, loopback, link-local, the carrier-grade range 100.64.0.0/10 or any other reserved one. */
export function isPublicInternetAddress (address: string): boolean {
  return octets(address) !== undefined && isPublicUnicast(address)
}

/** The address of this computer on the same IPv4 subnet as `gateway`: the one a router forwards a port to. */
export function addressBeside (gateway: string, interfaces: ReturnType<typeof networkInterfaces> = networkInterfaces()): string | undefined {
  const wanted = octets(gateway)
  if (wanted === undefined) return undefined
  const asNumber = (parts: readonly number[]): number => (((parts[0] ?? 0) << 24) | ((parts[1] ?? 0) << 16) | ((parts[2] ?? 0) << 8) | (parts[3] ?? 0)) >>> 0
  for (const list of Object.values(interfaces)) {
    for (const entry of list ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue
      const own = octets(entry.address)
      const mask = octets(entry.netmask)
      if (own === undefined || mask === undefined) continue
      const bits = asNumber(mask)
      if ((asNumber(own) & bits) === (asNumber(wanted) & bits)) return entry.address
    }
  }
  return undefined
}
