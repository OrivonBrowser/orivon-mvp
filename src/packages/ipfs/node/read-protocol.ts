// What the node's page answers of the blocks, the providers and the signed records of IPFS (`IPFS_0_3`'s `block`, `providers` and `nameRecord`): each is
// a question to the IPFS node on this computer, which the page checks before it answers (`named-reads.ts`). The bounds are the standard's own.

import type { TunnelRoute } from '../../../protocols/verifier-host/protocol.js'

/** The most bytes of one block a read answers: the standard's bound, and the trustless gateway spec's own ceiling. */
export const MAX_BLOCK_BYTES = 2 * 1024 * 1024
/** The longest a signed IPNS record, and the value it carries, may be: the size the IPNS specification bounds a record to. */
export const MAX_IPNS_RECORD_BYTES = 10 * 1024
/** The most peers a lookup of who provides a content id lists, and the longest peer id it carries. */
export const MAX_PROVIDER_PEERS = 64
export const MAX_PEER_ID_CHARS = 100
/** How long, in milliseconds, a lookup of providers may be asked to run: the node is told, and clamps to its own bound. */
export const MIN_PROVIDERS_MS = 1_000
export const MAX_PROVIDERS_MS = 30_000

/** A page's lookups of providers the host runs at once: one for a site and two for the computer, which the node's own two places (`429 busy`) are shared by. */
export const PROVIDER_LOOKUPS_PER_PARTITION = 1
export const PROVIDER_LOOKUPS_IN_ALL = 2

export type IpfsReadRequest =
  /** One block of `cid`, at most `MAX_BLOCK_BYTES`, from the node and checked against `cid`. Read in `partition` (the node keeps what it fetched under it), or from the network alone with `network`, which sends the node no partition at all. */
  | { readonly kind: 'ipfs-block', readonly cid: string, readonly partition: string, readonly network?: true, readonly deadlineMs?: number, readonly route?: TunnelRoute }
  /** Who provides `cid`, asked of the node's own lookup for at most `timeoutMs` and `max` peers. `partition` names the site only, to count its lookups: the question is the network's and the node is sent no partition. */
  | { readonly kind: 'ipfs-providers', readonly cid: string, readonly partition: string, readonly timeoutMs: number, readonly max: number, readonly deadlineMs?: number, readonly route?: TunnelRoute }
  /** The signed record of the IPNS key `name` as its key signed it, checked as `ipns-resolve` checks one (signature, end, a sequence that never goes below one seen), without reading any content: one hop, whatever the record's value is. */
  | { readonly kind: 'ipns-record', readonly name: string, readonly partition: string, readonly deadlineMs?: number, readonly route?: TunnelRoute }

/** Who the network says provides a content id: how many were found, whether the lookup ran to its end by itself, and the peers (at most `MAX_PROVIDER_PEERS`). */
export interface IpfsProviders {
  readonly count: number
  readonly complete: boolean
  readonly peers: readonly string[]
}

/**
 * What a name's record is. `found`: the record as its key signed it, its value, the sequence (left out past 2^53) and when it ends (ms since 1970).
 * `none`: a lookup the node says it ran to its end found no record (only a node that checks its 404 says so). `ended`: the newest record that checks has ended.
 */
export type IpnsRecordAnswer =
  | { readonly state: 'found', readonly record: Uint8Array, readonly value: string, readonly sequence?: number, readonly validUntil: number }
  | { readonly state: 'none' }
  | { readonly state: 'ended', readonly sequence?: number, readonly validUntil: number }
