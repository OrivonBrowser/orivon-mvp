// The payloads of the four calls on a UDP socket's multicast controls
// (contracts/datagram.ts's `UdpMulticast`). Shape only: which group and which
// address are allowed is the broker's to decide.

import type { GroupOptions } from '../../contracts/index.js'

export interface GroupParams { readonly id: string, readonly group: string, readonly options: GroupOptions }
export interface MulticastInterfaceParams { readonly id: string, readonly address: string }
export interface MulticastLoopbackParams { readonly id: string, readonly on: boolean }

/** Far longer than any address literal. */
const MAX_ADDRESS_LENGTH = 64

const isAddress = (value: unknown): value is string => typeof value === 'string' && value.length <= MAX_ADDRESS_LENGTH

function withId (payload: unknown): Record<string, unknown> & { id: string } | null {
  if (typeof payload !== 'object' || payload === null) return null
  const record = payload as Record<string, unknown>
  return typeof record['id'] === 'string' ? record as Record<string, unknown> & { id: string } : null
}

export function parseGroupParams (payload: unknown): GroupParams | null {
  const record = withId(payload)
  if (record === null) return null
  const { id, group, address, source } = record
  if (!isAddress(group) || (address !== undefined && !isAddress(address)) || (source !== undefined && !isAddress(source))) return null
  return { id, group, options: { ...(address === undefined ? {} : { address }), ...(source === undefined ? {} : { source }) } }
}

export function parseMulticastInterfaceParams (payload: unknown): MulticastInterfaceParams | null {
  const record = withId(payload)
  if (record === null || !isAddress(record['address'])) return null
  return { id: record.id, address: record['address'] }
}

export function parseMulticastLoopbackParams (payload: unknown): MulticastLoopbackParams | null {
  const record = withId(payload)
  if (record === null || typeof record['on'] !== 'boolean') return null
  return { id: record.id, on: record['on'] }
}
