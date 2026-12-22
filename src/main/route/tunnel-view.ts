// The one shape every page draws a tunnel from: one for each tunnel that is on, and one for the person's own SOCKS5 address.

import type { TunnelKind } from './route-state.js'

/**
 * `idle` and `connecting` wait; `failing`, `off`, `missing` (removed, revoked or not added yet) and `no-address` (the person's own
 * address is empty) refuse. No state sends anything direct or by another tunnel.
 */
export type TunnelState = 'idle' | 'connecting' | 'ready' | 'failing' | 'off' | 'missing' | 'no-address'

export interface TunnelView {
  readonly key: TunnelKind
  readonly name: string
  readonly iconUrl?: string
  /** The site that supplies it; absent for the person's own address. */
  readonly from?: string
  readonly state: TunnelState
  /** Why it is in its state, in words for the person. */
  readonly reason?: string
  readonly connections: number
}
