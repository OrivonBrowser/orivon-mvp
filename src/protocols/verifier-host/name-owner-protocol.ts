// What the verifier host says of who publishes a site: for a `.eth` name, who controls it and the IPNS key it names; for a DNS name, the
// DNSLink values DNS gives. The longest key an answer may carry and the shape of the answers. `protocol.ts` re-exports it, so the host's
// whole vocabulary stays one import.
import type { TunnelRoute } from './protocol.js'

/** The longest IPNS key a name's owner answer may carry. */
export const MAX_IPNS_KEY = 128

/** Who controls a `.eth` name, as the shell compares it with what it recorded: the account (lower case), whether the NameWrapper holds the name, and the IPNS key the name's contenthash names, if it names one. */
export interface NameOwnerAnswer {
  readonly owner: string
  readonly wrapped: boolean
  /** Which registries named the owner: ENSv1's, or the ENSv2 registries walked from the root. */
  readonly registry: 'v1' | 'v2'
  /** The name whose registry entry named the owner: the name asked about, or the deepest ancestor of it that has an entry. */
  readonly entry: string
  readonly ipnsKey: string | null
  /** Who answered and whether it checked its answer; proven only when the owner and the key both are. */
  readonly provenance: { readonly by: string, readonly proven: boolean, readonly block?: number }
}

/** The DNSLink values a domain publishes, as DNS says them: sorted, each of the form of a DNSLink value, and never proven, since nobody checks a DNS answer. */
export interface DnslinkValuesAnswer {
  readonly values: readonly string[]
}

/** What the shell asks the host of a site's publisher. */
export type PublisherRequest =
  /** Who controls a `.eth` name and the IPNS key its contenthash names, read at the newest block the light client of the route has verified: what the shell records when an integration is added and compares at each check. */
  | { readonly kind: 'name-owner', readonly name: string, readonly route?: TunnelRoute }
  /** The DNSLink values `_dnslink.<domain>` publishes, as DNS says them and unproven: what the shell records of the publisher of a site that a DNS name leads to. */
  | { readonly kind: 'dnslink-values', readonly domain: string, readonly route?: TunnelRoute }
