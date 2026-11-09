// The load-order rows installed integrations brought that are loaded by asking a server: one verifying gatherer for each, the same gatherer
// the built-in IPFS and Swarm rows use, pointed at the one origin the declaration names. Rationale: README.md's Design notes.

import type { LoadSource } from '../protocol.js'
import { BUILTIN_ROW_IDS, isRowId } from '../resolution/load-order.js'
import { createIpfsGatherer } from '../ipfs/gatherer.js'
import type { ResolveTxt } from '../ipfs/dnslink.js'
import type { SequenceStore } from '../ipfs/ipns.js'
import { createSwarmGatherer } from '../swarm/gatherer.js'
import type { FeedIndexStore } from '../swarm/feed.js'
import type { Fetch } from '../gateways/gateways.js'
import type { RoutePace } from '../route-pace.js'
import { endpointOrigin, fencedEndpoint } from './endpoint-fence.js'
import type { EndpointTransport } from './endpoint-fence.js'
import { MAX_ENDPOINT_SOURCES, MAX_ENDPOINT_SOURCE_NAME } from './protocol.js'
import type { EndpointSource } from './protocol.js'

interface FenceDeps {
  readonly transport: EndpointTransport
  /** Test builds only (`loopbackAllowed`). */
  readonly allowLoopback: boolean
  readonly route: RoutePace
}

export interface IpfsEndpointDeps extends FenceDeps {
  readonly resolveTxt: ResolveTxt
  readonly ipnsSequences: SequenceStore
}

export interface SwarmEndpointDeps extends FenceDeps {
  readonly feedIndexes: FeedIndexStore
  readonly log: (line: string) => void
}

/** The sources the host may build a row from: shaped as `EndpointSource` says, on a built-in row's id never, each row once (the first), at most `MAX_ENDPOINT_SOURCES`, the name cut to what a row shows. */
export function acceptedEndpointSources (sources: readonly EndpointSource[] | undefined): EndpointSource[] {
  const accepted: EndpointSource[] = []
  const seen = new Set<string>()
  for (const source of sources ?? []) {
    if (accepted.length >= MAX_ENDPOINT_SOURCES) break
    if (typeof source !== 'object' || source === null) continue
    const { row, record, endpoint, name } = source
    if (!isRowId(row) || (BUILTIN_ROW_IDS as readonly string[]).includes(row) || seen.has(row)) continue
    if (record !== 'ipfs' && record !== 'bzz') continue
    const origin = endpointOrigin(endpoint)
    if (origin === undefined) continue
    seen.add(row)
    accepted.push({ row, record, endpoint: origin, name: typeof name === 'string' && name.trim() !== '' ? name.trim().slice(0, MAX_ENDPOINT_SOURCE_NAME) : new URL(origin).host })
  }
  return accepted
}

/** The fence is made once per source and checks every request it sends, so a source whose server answers from another address, or points at a local one, fails its own loads and no other row's. */
function fenceOf (source: EndpointSource, deps: FenceDeps): Fetch {
  return fencedEndpoint(source.endpoint, deps.transport, { allowLoopback: deps.allowLoopback, label: `the installed source ${source.name}` })
}

/** The IPFS rows of the sources, in the order given. No name service is asked: only the endpoint itself is asked for an IPNS record, which the gatherer checks against its signature. */
export function ipfsEndpointRows (sources: readonly EndpointSource[] | undefined, deps: IpfsEndpointDeps): LoadSource[] {
  return acceptedEndpointSources(sources).filter((source) => source.record === 'ipfs').map((source) => ({
    row: source.row,
    installed: { type: 'ipfs', name: source.name },
    gatherer: createIpfsGatherer({ fetch: fenceOf(source, deps), gateways: [source.endpoint], ipnsNameServices: [], resolveTxt: deps.resolveTxt, ipnsSequences: deps.ipnsSequences, route: deps.route, sourceName: source.name })
  }))
}

/** The Swarm rows of the sources, in the order given. */
export function swarmEndpointRows (sources: readonly EndpointSource[] | undefined, deps: SwarmEndpointDeps): LoadSource[] {
  return acceptedEndpointSources(sources).filter((source) => source.record === 'bzz').map((source) => ({
    row: source.row,
    installed: { type: 'bzz', name: source.name },
    gatherer: createSwarmGatherer({ fetch: fenceOf(source, deps), endpoints: [source.endpoint], feedIndexes: deps.feedIndexes, route: deps.route, log: deps.log, sourceName: source.name })
  }))
}
