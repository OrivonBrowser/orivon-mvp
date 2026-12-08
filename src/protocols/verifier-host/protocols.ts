// The protocols the verifier host runs, each given the one way it may reach
// the network. Adding a built-in protocol is a descriptor in ../builtin.ts
// and its providers here; nothing else in the host changes.

import { defineProtocol } from '../protocol.js'
import type { LoadSource, Protocol } from '../protocol.js'
import { createEthNodes } from './eth-nodes.js'
import type { EthNodes } from './eth-nodes.js'
import type { SequenceStore } from '../ipfs/ipns.js'
import { dnslinkRecords, resolveDnslink } from '../ipfs/dnslink.js'
import { NO_SCHEME_READS, schemeRow } from './scheme-row.js'
import type { DnsValueOf, SchemeReads } from './scheme-row.js'
import type { DnsRecordsOf } from './serve/scheme-mount.js'
import { acceptedRowSources } from './scheme-row-source.js'
import { dohTxtResolver } from './doh.js'
import { allowlisted } from './egress.js'
import type { CcipDeps } from './egress.js'
import { createFixtureSeam } from './fixture-resolver.js'
import type { FixtureSeam } from './fixture-resolver.js'
import type { EndpointTransport } from './endpoint-fence.js'
import { namesRows } from './names-rows.js'
import { loopbackAllowed, withRecordSources } from './record-source.js'
import { createGatherAsker } from './gather-asker.js'
import type { GatherAsker } from './gather-asker.js'
import { gatherRows } from './integration-source.js'
import type { ByteBudget } from './record-source.js'
import { BufferBudget } from './serve/buffer-budget.js'
import type { HostConfig } from './protocol.js'
import type { NodeLinks } from './node-link.js'
import type { HostDeps } from './service.js'
import { routeFor } from './pace.js'
import { DIRECT_ROUTE } from '../route-pace.js'
import type { RoutePace } from '../route-pace.js'

export interface RunningProtocols {
  /** In the order their providers are tried. */
  readonly protocols: readonly Protocol[]
  readonly stores: SharedStores
  /** The route the host's own requests travel: slower than a direct connection when the whole browser is on a tunnel. */
  readonly route: RoutePace
  /** What a typed DNS name publishes, read on the direct route. */
  readonly dnsRecords: DnsRecordsOf
}

/** What both routes keep across the host's life: the newest IPNS record seen, which must only ever move forward whichever route saw it, and the room the files a record's server sent, read whole, may take together. */
export interface SharedStores {
  readonly ipnsSequences: SequenceStore
  readonly recordBytes: ByteBudget
  /** The calls to sources that run as pages, which main answers: one for both routes, since the answers are matched by number. */
  readonly gather: GatherAsker
}

export function sequenceStore (initial: Readonly<Record<string, string>>, post: HostDeps['post']): SequenceStore {
  const highest = new Map<string, bigint>()
  for (const [key, value] of Object.entries(initial)) {
    if (/^\d+$/.test(value)) highest.set(key, BigInt(value))
  }
  return {
    highest: (key) => highest.get(key),
    record: (key, sequence) => {
      const current = highest.get(key)
      if (current !== undefined && sequence <= current) return
      highest.set(key, sequence)
      post({ type: 'ipns-sequence', key, sequence: sequence.toString() })
    }
  }
}

/** A test build's fixture names, answered in place of a row of a group at that row's turn (`name-chains.ts`); none in any other build, so a release has no seam at all. */
export function fixtureSeamOf (config: Pick<HostConfig, 'fixtures'>, deps: Pick<HostDeps, 'fixturesAllowed' | 'post'>): FixtureSeam | undefined {
  return config.fixtures === undefined || !deps.fixturesAllowed ? undefined : createFixtureSeam(config.fixtures, deps.post)
}

/** What the shell can change while the host runs. */
export interface HostControls {
  /** Whether a name service may be asked for an IPNS record after the IPFS node. */
  lookupService: boolean
}

/** What a DNS name publishes that names content, read as every DNS name of a load is: through DNS over HTTPS, by `fetch` and the pace of the route the load is on. */
export function dnsValueReader (config: HostConfig, fetch: HostDeps['fetch'], route: RoutePace): DnsValueOf {
  const resolveTxt = dohTxtResolver(config.dnsOverHttps, allowlisted(config.dnsOverHttps, fetch, 'DNS-over-HTTPS'), route)
  return async (name, signal) => await resolveDnslink(name, resolveTxt, signal ?? new AbortController().signal)
}

/** The records a DNS name publishes, read as every DNS name of a load is (`dnsValueReader`): one per usable DNSLink value and the name's DDOC record, for the walk of a typed DNS name to try in turn. */
export function dnsRecordsReader (config: HostConfig, fetch: HostDeps['fetch'], route: RoutePace): DnsRecordsOf {
  const resolveTxt = dohTxtResolver(config.dnsOverHttps, allowlisted(config.dnsOverHttps, fetch, 'DNS-over-HTTPS'), route)
  return async (domain, signal) => await dnslinkRecords(domain, resolveTxt, signal)
}

/** How a source an installed integration brought is reached on the direct route: the way a CCIP-Read request of a page is, through the browser's proxy or tunnel when one applies. */
export function endpointTransport (config: HostConfig, deps: HostDeps): EndpointTransport {
  return { directFetch: deps.directFetch, fetch: deps.fetch, resolveHost: checkLookup(deps), direct: config.ccipDirect, farEnd: config.front !== undefined }
}

/** The lookup the check of an address the host reaches by itself judges a name by: the name relay's while it runs, which main answers for (`relayed-addresses.ts`), the host's own otherwise. */
function checkLookup (deps: HostDeps): HostDeps['resolveHost'] {
  return deps.resolveForCheck ?? deps.resolveHost
}

/** The route a local node's reads wait for: the host's route when the node runs through the tunnel, a direct connection's otherwise. */
export function nodeRouteOf (config: HostConfig, route: RoutePace): RoutePace {
  return config.nodesRouted === true ? route : DIRECT_ROUTE
}

/**
 * The route of a CCIP-Read request a website's page caused, and of the light client's own: the browser's, so through the tunnel while the whole browser is on it. A URL a
 * page's contract chose is fetched from where the page itself would be, and its name is judged by the lookup of the check (`checkLookup`), so the one the proxy resolves is
 * the one the fence saw.
 */
export function pageCcipDeps (config: HostConfig, deps: HostDeps): CcipDeps {
  return { directFetch: deps.ccipFetch, fetch: deps.fetch, resolveHost: checkLookup(deps), direct: config.ccipDirect, farEnd: config.front !== undefined }
}

/** `protocol` with the rows of the sources installed integrations brought that run as pages: the protocol of the rows every name loads from serves them, as it does the rows of a website's own server. */
export function withGatherSources (protocol: Protocol, rows: readonly LoadSource[]): Protocol {
  return rows.length === 0 ? protocol : defineProtocol(protocol.descriptor, { resolvers: protocol.resolvers, sources: [...protocol.sources, ...rows] })
}

/** How a website's own server named by a record is reached: the way a CCIP-Read request is, with the check's lookup. */
export function recordTransport (config: HostConfig, deps: HostDeps) {
  return { directFetch: deps.recordFetch, fetch: deps.fetch, resolveHost: checkLookup(deps), direct: config.ccipDirect, farEnd: config.front !== undefined }
}

/** The protocol of the rows every name loads from, with the rows `https` and `http`: a website's own server, dialled at the address the fence checked. Under a proxy or the tunnel an `https` server goes by name and an `http` one only when it is an IP literal. Never outside the tunnel. */
function withRecords (config: HostConfig, deps: HostDeps, protocol: Protocol, stores: SharedStores, route: RoutePace): Protocol {
  const transport = recordTransport(config, deps)
  // A proxy for plain HTTP is its own question: one that applies to `http:` alone is not gone around because none applies to `https:`.
  const named = withRecordSources(protocol, transport, loopbackAllowed(config, deps), stores.recordBytes, { ...transport, direct: config.recordHttpDirect === true })
  return withGatherSources(named, gatherRows(config, stores.gather, stores.recordBytes, undefined, 'direct', route))
}

/** `reads`: what the rows protocol integrations brought ask of the integration that declared each, read each time an address is opened. */
export function startProtocols (config: HostConfig, deps: HostDeps, _nodes?: NodeLinks, _controls: HostControls = { lookupService: config.ipfsNode?.lookupService !== false }, _ethNodes: EthNodes = createEthNodes(config.ethProviders, deps.post), reads: () => SchemeReads = () => NO_SCHEME_READS): RunningProtocols {
  const route = routeFor(config.front !== undefined)
  const stores: SharedStores = {
    ipnsSequences: sequenceStore(config.ipnsSequences, deps.post),
    recordBytes: new BufferBudget(),
    gather: createGatherAsker(deps.post)
  }
  return {
    protocols: [withGatherSources(withRecords(config, deps, namesRows(), stores, route), acceptedRowSources(config.protocolRows).map((source) => schemeRow(source, reads, dnsValueReader(config, deps.fetch, route))))],
    stores,
    route,
    dnsRecords: dnsRecordsReader(config, deps.fetch, route)
  }
}
