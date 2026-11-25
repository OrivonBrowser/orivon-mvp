// What the shell asks the verifier host of a name or a feed that changes: the file or the content id an IPNS key points at now, and the file of the newest
// update of a Swarm feed. Each is read in a partition of the caller's own like `ipfs-get` and `swarm-get`, and `maxBytes` is at most `MAX_CODE_READ_BYTES`.
import type { TunnelRoute } from './protocol.js'

export type MutableReadRequest =
  /** One file of the content the IPNS key `name` points at now, which the host proves again for the read: the record's signature, validity and sequence are checked as for `ipns://<key>`, then every block against its content id. Read in `partition` like `ipfs-get`. */
  | { readonly kind: 'ipns-get', readonly name: string, readonly path?: string, readonly partition: string, readonly route?: TunnelRoute, readonly maxBytes: number }
  /** The content id the IPNS key `name` points at now, proved as `ipns-get` proves it, and the sequence of the record when it is a safe integer. Reads no block. */
  | { readonly kind: 'ipns-resolve', readonly name: string, readonly partition: string, readonly route?: TunnelRoute }
  /** One file of the content the newest update of the feed whose manifest is `reference` names, the update looked up through the node for this read and never taken from one kept before, its signer and index checked as for `bzz://<manifest>`. A reference that is not a feed's manifest is refused. */
  | { readonly kind: 'swarm-feed-get', readonly reference: string, readonly path?: string, readonly partition: string, readonly route?: TunnelRoute, readonly maxBytes: number }
