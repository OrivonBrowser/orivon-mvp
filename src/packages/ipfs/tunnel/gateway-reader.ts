// The verifying reader over the public gateways alone, for a read a site on a tunnel makes: every block is hashed against its CID before a byte of it is used, so a gateway can serve what it holds and
// cannot change it. The reads go over the page's own `fetch`, which the browser holds to the gateways its declaration names and sends by the route of the instance that runs it.
import type { Fetch } from '../../../protocols/gateways/gateways.js'
import type { ResolveTxt } from '../../../protocols/resolution/dnslink.js'
import { createIpfsGatherer } from '../../../protocols/ipfs/gatherer.js'
import type { IpfsGatherer } from '../../../protocols/ipfs/gatherer.js'
import type { IpfsLimits } from '../../../protocols/ipfs/limits.js'
import { memorySequenceStore } from '../../../protocols/ipfs/ipns.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { GATEWAYS } from '../integration/declaration.js'

/** A TXT lookup the reader is never given: a CID names its content, and a name is the browser's to read. */
const noDns: ResolveTxt = Object.assign(async (): Promise<string[][]> => { throw new ResolutionError('unsupported', 'a code read names content by its CID') }, { refuses: () => true })

export function createGatewayReader (fetch: Fetch, gateways: readonly string[] = GATEWAYS, limits?: Partial<IpfsLimits>): IpfsGatherer {
  return createIpfsGatherer({ fetch, gateways, resolveTxt: noDns, ipnsSequences: memorySequenceStore(), ipnsNameServices: [], ...(limits !== undefined && { limits }) })
}
