// What main tells the verifier host about the address schemes integrations serve: the claims at its start, and the message that replaces
// them when the registry changes. `protocol.ts` re-exports it, so the host's whole vocabulary stays one import.

import type { SchemeClaim } from '../scheme-claims.js'
import type { SchemeRowSource } from './scheme-row-source.js'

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
