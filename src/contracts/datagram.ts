// What travels on a `UdpSocket` (./handles.js): one packet, and the report of
// one that was not sent.

import type { OrivonErrorCode } from './errors.js'

/** One UDP packet. The broker never splits or coalesces a datagram. */
export interface Datagram {
  data: Uint8Array
  address: string
  port: number
  family: 'IPv4' | 'IPv6'
  /**
   * Outbound only: the IP time to live of THIS datagram, a whole number from 1
   * to 255. Left out, the system's default. It never changes what another
   * datagram of the socket leaves with. Anything else (0, 256, 1.5, `null`, a
   * string) is not sent: the write resolves and the refusal is 'invalid', like
   * any datagram `UdpSocket.refusals` reports.
   *
   * A datagram that leaves through a tunnel or proxy goes with the route's own
   * time to live. An inbound datagram never carries this member.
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
