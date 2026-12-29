// What main tells the verifier host about the address schemes integrations serve: the claims at its start, and the message that replaces
// them when the registry changes. `protocol.ts` re-exports it, so the host's whole vocabulary stays one import.

import type { SchemeClaim } from '../scheme-claims.js'
import type { SchemeRowSource } from './scheme-row-source.js'
import type { TunnelRoute } from './tunnel-routes.js'

/** The part of the host's config that names the claimed schemes. */
export interface ProtocolSchemeConfig {
  /** The schemes protocol integrations claim, with the row that answers each (`protocol-schemes` changes it while the host runs). The host checks each again and drops what it would not serve. Absent: none. */
  readonly protocolSchemes?: readonly SchemeClaim[]
  /** The rows of the load order that protocol integrations brought, each read by the integration that declared it (`SchemeRowSource`). The host checks each again and builds a gatherer for each. Absent: none. */
  readonly protocolRows?: readonly SchemeRowSource[]
  /** Per-profile random bytes in hex that the key of a profile space is made with when the host asks the row of a scheme (`partitionStoreKey`): the row sees the key, never the origin. Absent: one made for this run. */
  readonly protocolPartitionSalt?: string
}

/** The schemes integrations claim changed: from the next request, a host under one of these is the row's, and one under any other scheme has no integration. */
export interface ProtocolSchemesMessage { readonly type: 'protocol-schemes', readonly schemes: readonly SchemeClaim[] }

/** The longest the host waits for the integration serving a scheme to spell an address: the deadline of every such call, and of the `canonical` request that asks for one. */
export const CANONICAL_DEADLINE_MS = 5_000
/** The longest partition a `canonical` request may name: the origin of a page, as the shell stamps it. */
export const MAX_CANONICAL_PARTITION = 512

/**
 * The shell asks how the integration serving `scheme` spells `name`, as the host's own loads ask it and with every check they make (the row on, the shape of the written name, a claim held for one
 * site, the tunnel's instance): the one spelling an address has. `partition` is the page the call is made for, which the call is counted under; `route` is the tunnel that page's profile has on by itself.
 */
export interface CanonicalRequest {
  readonly kind: 'canonical'
  readonly scheme: string
  readonly name: string
  readonly partition: string
  readonly route?: TunnelRoute
}

/** The answer to a `canonical` request: the spelling, or why there is none (`refusal`: the integration's own words, when it gave some). */
export type CanonicalAnswer =
  | { readonly ok: true, readonly name: string }
  | { readonly ok: false, readonly refusal?: string, readonly reason: string }
