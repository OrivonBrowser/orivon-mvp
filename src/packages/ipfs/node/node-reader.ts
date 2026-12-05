// The verifying reader over the node on this computer and nothing else, for the node page's reads and for the read-back of what it was asked to keep: every block is hashed against its CID,
// and the one source is the node's endpoint, so no public gateway can serve or vouch for what a site's code reads or adds. The space a read is made in is the key the node's store holds
// what it fetched under (`PARTITION_HEADER`), the stamp the browser made.
import { PARTITION_HEADER } from '../../../protocols/ipfs-node/protocol.js'
import type { Fetch } from '../../../protocols/gateways/gateways.js'
import { createIpfsGatherer } from '../../../protocols/ipfs/gatherer.js'
import type { IpfsGatherer } from '../../../protocols/ipfs/gatherer.js'
import type { ResolveTxt } from '../../../protocols/ipfs/dnslink.js'
import type { IpfsLimits } from '../../../protocols/ipfs/limits.js'
import { memorySequenceStore } from '../../../protocols/ipfs/ipns.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { IPFS_NODE_NAME, NODE_ENDPOINT } from './declaration.js'

/** A TXT lookup the reader is never given: a CID names its content, and a name is the browser's to read. */
const noDns: ResolveTxt = Object.assign(async (): Promise<string[][]> => { throw new ResolutionError('unsupported', 'a code read names content by its CID') }, { refuses: () => true })

export function createNodeReader (fetch: Fetch, endpoint: string = NODE_ENDPOINT, limits?: Partial<IpfsLimits>): IpfsGatherer {
  return createIpfsGatherer({
    fetch,
    gateways: [endpoint],
    localNode: true,
    sourceName: IPFS_NODE_NAME,
    resolveTxt: noDns,
    ipnsSequences: memorySequenceStore(),
    ...(limits !== undefined && { limits }),
    storeKey: { header: PARTITION_HEADER, key: (space) => space }
  })
}
