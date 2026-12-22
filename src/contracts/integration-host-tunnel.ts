// integration-host-tunnel.ts - What a tunnel integration hands the browser: the openers of its streams and datagram
// channels. ./integration-host.ts re-exports every type here.

import type { Datagram } from './handles.js'

/** Where a tunnel is asked to reach, and for whom. */
export interface TunnelTarget {
  readonly host: string
  readonly port: number
  /**
   * A token that stays the same for every connection of one identity the browser keeps apart (a site, a profile, a temporary
   * session, a node) and differs between identities, so a tunnel that isolates its circuits by it, as Tor does by a SOCKS
   * sign-in, gives each identity circuits of its own. It names no origin and cannot be turned back into one; the browser does
   * not check that the tunnel uses it.
   */
  readonly isolation: string
}

/** One stream of tunnelled traffic, as the plaintext bytes of the connection. */
export interface TunnelStream {
  readonly readable: ReadableStream<Uint8Array>
  readonly writable: WritableStream<Uint8Array>
}

/**
 * Opens one stream to `target`, through the tunnel the integration runs. Reject with `code: 'notFound'` when the tunnel's far end
 * says the name does not exist, and `'reset'` when the destination refused or never answered: neither counts against the tunnel.
 * Any other code, or none, does.
 */
export type TunnelOpener = (target: TunnelTarget) => Promise<TunnelStream>

/** One datagram of tunnelled traffic. `address` is the far end: a name or an address as the asker gave it, never resolved on this computer. */
export type TunnelDatagram = Pick<Datagram, 'data' | 'address' | 'port'>

/** One datagram channel through the tunnel. A datagram may be lost and is never split; closing either side ends the channel. */
export interface TunnelDatagrams {
  readonly readable: ReadableStream<TunnelDatagram>
  readonly writable: WritableStream<TunnelDatagram>
}

/** Opens a datagram channel for one identity (`TunnelTarget.isolation`). */
export type TunnelDatagramOpener = (target: Pick<TunnelTarget, 'isolation'>) => Promise<TunnelDatagrams>
