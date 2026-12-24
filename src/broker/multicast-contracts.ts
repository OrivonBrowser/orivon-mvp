// The multicast half of `BoundUdpSocket` (./udp-contracts.ts); ./broker-contracts.ts re-exports it.

/**
 * A bound socket's multicast and broadcast controls. `card` is what the system
 * takes to name a network card for the family (../policy/discovery.ts's
 * `cardArgument`). Each call throws the system's error.
 */
export interface BoundMulticast {
  readonly families: ReadonlyArray<'IPv4' | 'IPv6'>
  readonly join: (family: 'IPv4' | 'IPv6', group: string, card: string, source?: string) => void
  readonly leave: (family: 'IPv4' | 'IPv6', group: string, card: string, source?: string) => void
  readonly setInterface: (family: 'IPv4' | 'IPv6', card: string) => void
  readonly setLoopback: (on: boolean) => void
  /** Lets the socket send to a broadcast address, which the system refuses until asked. */
  readonly allowBroadcast: () => void
}
