// The verifying reader over the node on this computer and nothing else, for the node page's reads and for the read-back of what it was asked to keep: every block is hashed against its CID,
// and the one source is the node's endpoint, so no public gateway can serve or vouch for what a site's code reads or adds. The space a read is made in is the key the node's store holds
// what it fetched under (`PARTITION_HEADER`), the stamp the browser made.
import { PARTITION_HEADER } from './protocol.js'
import type { Fetch } from '../../../protocols/gateways/gateways.js'
import { createIpfsGatherer } from '../library/gatherer.js'
import type { IpfsGatherer } from '../library/gatherer.js'
import type { ResolveTxt } from '../../../protocols/resolution/dnslink.js'
import type { IpfsLimits } from '../library/limits.js'
import { memorySequenceStore } from '../library/ipns.js'
import type { SequenceStore } from '../library/ipns.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { IPFS_NODE_NAME, NODE_ENDPOINT } from './declaration.js'

/** A TXT lookup the reader is never given: a CID names its content, and a name is the browser's to read. */
const noDns: ResolveTxt = Object.assign(async (): Promise<string[][]> => { throw new ResolutionError('unsupported', 'a code read names content by its CID') }, { refuses: () => true })

/** The block reads the node's page has open at the node in all, and the most one space holds of them: a third, so a space whose reads hang leaves the rest to the others. */
export const NODE_PAGE_READS = 32
export const NODE_PAGE_PARTITION_READS = 16
/** The same two for the read-back of a keep, which shares the node with the keep it checks and every other request that is no block read. */
export const READ_BACK_READS = 12
export const READ_BACK_PARTITION_READS = 4

/** `sequences` holds the newest record seen of each IPNS name a page reads, so a record older than one seen is never taken; the reads by content id never use it. */
export function createNodeReader (fetch: Fetch, endpoint: string = NODE_ENDPOINT, limits?: Partial<IpfsLimits>, sequences: SequenceStore = memorySequenceStore(), now: () => number = Date.now): IpfsGatherer {
  return createIpfsGatherer({
    fetch,
    gateways: [endpoint],
    localNode: true,
    sourceName: IPFS_NODE_NAME,
    resolveTxt: noDns,
    ipnsSequences: sequences,
    ipnsNow: now,
    limits: { perGatewayConcurrency: NODE_PAGE_READS, perPartitionConcurrency: NODE_PAGE_PARTITION_READS, ...limits },
    storeKey: { header: PARTITION_HEADER, key: (space) => space }
  })
}

/**
 * What the read-back of a keep is given: no second try. The node has just said it stored the bytes under that content id, so a block it lacks or cannot give is not one it will find later, and
 * the patience a read has for a node that was asked for something the person kept (`LOCAL_NODE_BLOCK_RETRY`) would hold the call until its deadline for a node that names what it does not hold.
 */
export const READ_BACK_LIMITS: Partial<IpfsLimits> = { blockRetry: { waitMs: 0, maxRetries: 0, startByMs: 0 }, perGatewayConcurrency: READ_BACK_READS, perPartitionConcurrency: READ_BACK_PARTITION_READS }

/** The reader a keep's read-back goes through: the node's own endpoint and every block checked, as for a read, and no patience for a block the node does not give. Its own reader, so a node a read found lying does not hold the read-back back, and the other way round. */
export const createReadBackReader = (fetch: Fetch, endpoint: string = NODE_ENDPOINT): IpfsGatherer => createNodeReader(fetch, endpoint, READ_BACK_LIMITS)
