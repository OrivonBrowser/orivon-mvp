// What a `UdpSocket` (./handles.js) reads and writes. handles.ts re-exports
// both types, so no import site names this file.

import type { OrivonErrorCode } from './errors.js'

/** One UDP packet. The broker never splits or coalesces a datagram. */
export interface Datagram {
  data: Uint8Array
  address: string
  port: number
  family: 'IPv4' | 'IPv6'
  /**
   * How far a datagram the app SENDS may travel: the IPv4 time to live or
   * IPv6 hop limit of this one packet, an integer from 1 to 255. Omitted, the
   * system's usual one. Never set on a received datagram. A value outside the
   * range, any value for a destination reached through the person's proxy or
   * tunnel, and on Windows any value for an IPv6 address (`'invalid'` with
   * `platformCode` 'ENOTSUP': it cannot be set there), is a refusal, not a
   * send. A socket without `UdpSocket.datagramTtl` ignores it.
   */
  ttl?: number
}

/**
 * One outbound datagram the broker did not send, delivered on
 * `UdpSocket.refusals` (open-questions.md A87).
 *
 * `address` and `port` are exactly what the app passed to the write that
 * produced this refusal -- never a resolved form, and never anything about
 * WHICH granted pattern excluded it. Handing back more would let an app map
 * the shape of its own grant by probing addresses and reading the reason,
 * which is the same hazard `errors.ts` already avoids by keeping every
 * 'denied' uniform. `code` is that same closed enum, so 'denied' here never
 * carries a `platformCode` either.
 */
export interface SendRefusal {
  readonly address: string
  readonly port: number
  readonly code: OrivonErrorCode
}
