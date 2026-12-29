// What `Datagram.ttl` (../../contracts/datagram.ts) accepts. One answer for the
// relay, which refuses a malformed message, and for the adapter, which sets it.

export const MAX_HOP_LIMIT = 255

export function isDatagramTtl (value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_HOP_LIMIT
}
