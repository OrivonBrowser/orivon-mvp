// What `Datagram.ttl` (../../contracts/handles.ts) accepts. One answer for the
// relay, which refuses a malformed message, and for the adapter, which sets it.

export function isDatagramTtl (value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 255
}
