// The protocols the verifier host runs, each given the one way it may reach
// the network. Adding a built-in protocol is a descriptor in ../builtin.ts
// and its providers here; nothing else in the host changes.

import { defineProtocol } from '../protocol.js'
import type { LoadSource, Protocol } from '../protocol.js'
import { createEthNodes } from './eth-nodes.js'
import type { EthNodes } from './eth-nodes.js'
import type { CcipRequest } from '../resolution/eth-call.js'
import type { SequenceStore } from '../ipfs/ipns.js'
import { dnslinkRecords, resolveDnslink } from '../ipfs/dnslink.js'
import { NO_SCHEME_READS, schemeRow } from './scheme-row.js'
import type { DnsValueOf, SchemeReads } from './scheme-row.js'
import type { DnsRecordsOf } from './serve/scheme-dns-name.js'
import { acceptedRowSources } from './scheme-row-source.js'
import { dohTxtResolver } from './doh.js'
import { allowlisted, DEFAULT_CCIP_LIMITS, guardedCcipRequest } from './egress.js'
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
import type { HostDeps, LightClient } from './service.js'
import { lightClientPace, paceOn, routeFor } from './pace.js'
import { DIRECT_ROUTE } from '../route-pace.js'
import type { RoutePace } from '../route-pace.js'
import { offEthSource } from './eth-rpc.js'
import type { EthSource } from './eth-rpc.js'
import { lightClientFetch } from './light-client/lane-fetch.js'

export interface RunningProtocols {
  /** In the order their providers are tried. */
  readonly protocols: readonly Protocol[]
  readonly lightClient: LightClient | undefined
  /** What answers a page's read of Ethereum on the direct route: the same light client and the same CCIP-Read fence as a `.eth` name's. */
  readonly eth: EthSource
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

/** The reason given when the host has no light client and main said nothing more. */
export const LIGHT_CLIENT_NOT_RUNNING = 'Helios, the Ethereum light client, is not running, so no .eth or .og name can be verified'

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

/** The light client this host runs, and the source of the reads a page makes of Ethereum: that client's, or the reason there is none. The names of `.eth` are read by the resolver an installed integration provides, through the Ethereum code. */
function startNames (config: HostConfig, deps: HostDeps, tunnel: RoutePace): { lightClient: LightClient | undefined, eth: EthSource } {
  const ccip = pageCcipDeps(config, deps)
  const ccipRequest: CcipRequest = async (parameters, signal) => await guardedCcipRequest(parameters, ccip, DEFAULT_CCIP_LIMITS, signal)
  if (config.lightClient === undefined) return { lightClient: undefined, eth: offEthSource(config.lightClientOff ?? LIGHT_CLIENT_NOT_RUNNING) }
  const reach = lightClientFetch(config.lightClient, deps.fetch, deps.localFetch, 'the light client')
  if ('off' in reach) {
    // Main logs a failed status once per reason, and shows it on the status page and in a report; the host prints nothing for this one.
    const why = `the Ethereum servers set in Settings cannot be used: ${reach.off}`
    deps.post({ type: 'status', status: { state: 'failed', reason: why, retryAt: undefined } })
    return { lightClient: undefined, eth: offEthSource(why) }
  }
  const lightClient = deps.startLightClient(config.lightClient, reach.send, deps.post, undefined, lightClientPace(paceOn(tunnel)))
  return { lightClient, eth: { provider: lightClient.provider, status: lightClient.status, ccipRequest, by: 'helios', servers: lightClient.serverReads } }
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
  const names = startNames(config, deps, route)
  const stores: SharedStores = {
    ipnsSequences: sequenceStore(config.ipnsSequences, deps.post),
    recordBytes: new BufferBudget(),
    gather: createGatherAsker(deps.post)
  }
  return {
    protocols: [withGatherSources(withRecords(config, deps, namesRows(), stores, route), acceptedRowSources(config.protocolRows).map((source) => schemeRow(source, reads, dnsValueReader(config, deps.fetch, route))))],
    lightClient: names.lightClient,
    eth: names.eth,
    stores,
    route,
    dnsRecords: dnsRecordsReader(config, deps.fetch, route)
  }
}
