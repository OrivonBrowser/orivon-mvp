// Bounds on what a site's DAG may cost. Hitting one is an error, never a truncated success. Set with margin over
// what real sites measured: the largest block 318 KB, 289 links in one node, a file DAG six levels deep. The waits
// are written for a direct connection; the route a pool travels (../../../protocols/route-pace.ts) stretches them.

import type { PatientRetry } from '../../../protocols/gateways/fetch-passes.js'

export interface IpfsLimits {
  /** The trustless gateway spec's own ceiling for one block. */
  readonly maxBlockBytes: number
  readonly maxLinksPerNode: number
  readonly maxBlocksPerOpen: number
  /** A file's DAG, counted from its root node. */
  readonly maxDagDepth: number
  readonly maxBytesPerOpen: number
  readonly blockTimeoutMs: number
  /** For a source that remembers a failed lookup: a block it could not give is asked for again after its memory has passed. Unset for public gateways, whose passes already retry. */
  readonly blockRetry?: PatientRetry
  /** The wait for one IPNS record from one source; `blockTimeoutMs` when unset. */
  readonly recordTimeoutMs?: number
  /** Per gateway, not a total shared across all of them -- a hung gateway
   * must not be able to starve the others of their own slots. */
  readonly perGatewayConcurrency: number
  /** The most of a gateway's slots one partition's block fetches hold at once; unset, a partition may hold them all. */
  readonly perPartitionConcurrency?: number
  /** The longest wait for the first attempt before starting a second,
   * different gateway for the same block -- a hedge, not a replacement:
   * the first attempt keeps running, and whichever verifies first wins.
   * A block fetch waits less once gateways have answered (`GatewayPool.hedgeDelay`). */
  readonly hedgeDelayMs: number
  /** How long a folder listing may spend reading the folder and typing its entries before it is sent with what it has; `LISTING_BUDGET_MS` when unset. */
  readonly listingBudgetMs?: number
  /** IPNS and DNSLink hops from a name to its root. */
  readonly maxPointerHops: number
}

export const DEFAULT_LIMITS: IpfsLimits = {
  maxBlockBytes: 2 * 1024 * 1024,
  maxLinksPerNode: 10_000,
  maxBlocksPerOpen: 10_000,
  maxDagDepth: 64,
  maxBytesPerOpen: 1024 * 1024 * 1024,
  blockTimeoutMs: 30_000,
  perGatewayConcurrency: 4,
  hedgeDelayMs: 2_000,
  maxPointerHops: 4
}

/**
 * `limits` with each wait for a first byte lengthened to `patienceMs` when that is longer: for a call that is allowed more time than a gatherer's own waits assume, as one on a route slower than a
 * direct connection is. It only lengthens. A call with less time left than the gatherer waits keeps the gatherer's own wait, which the call's own signal still cuts short.
 */
export function lengthened (limits: IpfsLimits, patienceMs: number | undefined): IpfsLimits {
  if (patienceMs === undefined) return limits
  const block = Math.max(limits.blockTimeoutMs, patienceMs)
  const record = limits.recordTimeoutMs === undefined ? undefined : Math.max(limits.recordTimeoutMs, patienceMs)
  if (block === limits.blockTimeoutMs && record === limits.recordTimeoutMs) return limits
  return { ...limits, blockTimeoutMs: block, ...(record !== undefined && { recordTimeoutMs: record }) }
}
