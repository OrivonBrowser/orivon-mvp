// What the shell and the verifier host say to each other over the utility
// process's parent port. Plain data only: it is structured-cloned, and a
// reply that never comes is the failure to expect, so every request has a
// deadline on the shell's side.

import type { ContentIdentity, ContentRoot, PointerStep, RecordType } from '../resolution/records.js'
import type { DdocReport, ServedFrom } from '../resolution/providers.js'
import type { LoadRow } from '../resolution/load-order.js'
import type { HeldTransport } from '../resolution/walk.js'
import type { LocalNodeState } from '../local-node/protocol.js'
import type { GatherCall, GatherConfig, GatherFailure, GatherRecordType } from './gather-protocol.js'

export * from './gather-protocol.js'

/** A beacon block root, as a checkpoint must be: Helios, handed anything else, silently uses one compiled into it, about a year old. */
export const BLOCK_ROOT_PATTERN = /^0x[0-9a-f]{64}$/

/** The code a name's Ethereum reads wait on, and the longest `onBehalfOf` a code wait may carry. */
export const ETH_READONLY_CODE = 'ETH_NET_0_1_READONLY'
export const MAX_ON_BEHALF_OF = 300

/** The most Ethereum nodes the host is told of, the longest handle that names one, and the most arguments and the longest time one call to a node may carry. */
export const MAX_ETH_PROVIDERS = 16
export const MAX_ETH_HANDLE = 32
export const MAX_CODE_CALL_ARGS = 8
export const MAX_CODE_CALL_MS = 60_000
/** A handle as main makes it: lower case letters and digits, so it names a node and nothing else. */
export const ETH_HANDLE_PATTERN = /^[a-z0-9]{1,32}$/

/** The longest URL a pointer may carry, as a browser's own address limit is. */
export const MAX_POINTER_URL = 2048
/** The longest source or row identifier a message may carry: the longest id a load-order row can have. */
export const MAX_SOURCE_ID = 512
/** The longest name a source may be given in a mount's provenance. */
export const MAX_SOURCE_NAME = 120
/** The longest message a source failure may carry: a producer clamps to it, or main refuses the whole reply. */
export const MAX_SOURCE_MESSAGE = 1024

/** `text` clipped to `MAX_SOURCE_MESSAGE`, which a reply carrying a longer reason is refused for by main. */
export function clipMessage (text: string): string {
  return text.length > MAX_SOURCE_MESSAGE ? `${text.slice(0, MAX_SOURCE_MESSAGE - 1)}…` : text
}
/** The most failed sources a served-from may list. */
export const MAX_SOURCE_FAILURES = 64
/** The most rows a mount's provenance may list. */
export const MAX_LOAD_ROWS = 64
/** The most files one mount's cross-check compares with a second source, the most differing paths its report names, and the longest path it keeps. */
export const MAX_CROSS_CHECKS = 200
export const MAX_CROSS_CHECK_DIFFERED = 16
export const MAX_CROSS_CHECK_PATH = 512
/** The longest method name and the most parameters an Ethereum read may carry. */
export const MAX_ETH_METHOD = 64
export const MAX_ETH_PARAMS = 8
/** The most JSON nodes an Ethereum read's answer may hold, and its deepest nesting: main refuses the whole reply beyond either. */
export const MAX_ETH_RESULT_NODES = 100_000
export const MAX_ETH_RESULT_DEPTH = 16
/** The most bytes a read for a principal's code hands back, and the most one add takes in. */
export const MAX_CODE_READ_BYTES = 4 * 1024 * 1024
/** The longest content type a file read for a page may carry, as `DATA_GATHERING_0_1` declares it. */
export const MAX_CONTENT_TYPE = 128
export const MAX_ADD_BYTES = 1024 * 1024
/** The most pins one listing holds. */
export const MAX_PINS = 1000
/** The most partition keys one `swarm-forget` names: a partition has a key for the direct route and one for each tunnel. */
export const MAX_FORGET_SITES = 256
/** What a name's records answer may hold: the records, the longest value and protocol, and the longest name of the node that answered. */
export const MAX_NAME_RECORDS = 16
export const MAX_NAME_RECORD_VALUE = 2048
export const MAX_NAME_PROTOCOL = 32
export const MAX_ANSWERED_BY = 80

/**
 * The Ethereum networks a page's read may name. Mainnet is the default; a test network answers only while the person has them on
 * (`HostConfig.ethTestnets`), and each has a light client of its own that starts at the first read of that network.
 */
export const ETH_NETWORKS = ['mainnet', 'sepolia', 'hoodi'] as const
export type EthNetwork = typeof ETH_NETWORKS[number]
export type EthTestNetwork = Exclude<EthNetwork, 'mainnet'>
export const ETH_TEST_NETWORKS: readonly EthTestNetwork[] = ['sepolia', 'hoodi']

/** What a read of a test network is answered while the person has them off. */
export const TESTNETS_OFF_REASON = 'test networks are off'

/** The tunnels a website can have: Nym, the person's own SOCKS5 proxy, or the active third-party tunnel integration. */
export type TunnelRoute = 'nym' | 'socks5' | 'integration'

/**
 * How a request's fetches leave this process. `direct`: Electron's `net`, outside the tunnel unless the whole browser is on
 * it. `nym`, `socks5` and `integration`: a website in that tunnel's profile, which only that profile's front carries
 * (`HostConfig.profileFronts`).
 */
export type FetchRoute = 'direct' | TunnelRoute

export interface LightClientConfig {
  /** Asked in order: a request that fails or errors goes to the next. */
  readonly executionRpcs: readonly string[]
  readonly consensusRpc: string
  /** A finalized beacon block root, chosen by the shell. */
  readonly checkpoint: string
  /** The network the servers and the checkpoint are of. Absent: mainnet. */
  readonly network?: EthNetwork
  /**
   * Of the addresses above, those the person named that are on this computer or their home network (`localhost`, or a loopback or
   * private address literal). They are reached by `local-rpc-fetch.ts` and by nothing else, never through a proxy or a tunnel; the host
   * checks each is such a literal and refuses to start the client if one is not, or if a local address above is missing from here.
   */
  readonly localEndpoints?: readonly string[]
  /** Whether the execution servers, and the consensus server, are the person's own and not Orivon's (the person's replace Orivon's, they are never added to them). Absent: Orivon's. */
  readonly ownServers?: { readonly execution: boolean, readonly consensus: boolean }
}

/**
 * The header the shell stamps on a request of a site that holds a broad grant the person has not confirmed for a server's files: its
 * value lists the transports (`https`, `http` and `node`, in that order, comma-joined) over which the host then fetches nothing from a source it cannot check.
 * Set or stripped on every request of a session, like the load-from header.
 */
export const HOLD_UNCHECKED_HEADER = 'x-orivon-hold-unchecked'

/**
 * The header the shell stamps on a request of a site that keeps data in this browser (cookies, local storage, IndexedDB, caches), with the
 * value `1`: the host then offers a plain `http` row nothing can check instead of fetching from it. Set or stripped on every request.
 */
export const SITE_DATA_HEADER = 'x-orivon-site-data'

/** The longest web server (`host:port`) a held-source notice may name. */
export const MAX_HELD_SERVER = 261

/** A mount needs the local node `node` (a kind's name): main starts it if it is not running. */
export interface NodeWanted { readonly type: 'node-wanted', readonly node: string }
/** What main says the local node `node` is doing, as its answer to `node-wanted` and whenever it changes. */
export interface NodeNotice { readonly type: 'node', readonly node: string, readonly state: LocalNodeState['state'], readonly reason?: string }

/** The most sources installed integrations may bring that the host loads through, and the longest name one is shown under. */
export const MAX_ENDPOINT_SOURCES = 32
export const MAX_ENDPOINT_SOURCE_NAME = 80

/**
 * A source an installed integration brought that the host loads through by asking a server: a trustless IPFS gateway (`ipfs`) or a Bee API (`bzz`),
 * the `endpoint` its declaration names. The host checks every block and chunk it gets, so the server is trusted for availability only
 * (`endpoint-sources.ts`).
 */
export interface EndpointSource {
  /** The row of the load order it is: the registry's id for it (`<origin>#<declarationId>`, and `@<record type>` when its declaration lists several). Any id the load order accepts fits `MAX_SOURCE_ID`, since a reply names the row. */
  readonly row: string
  readonly record: 'ipfs' | 'bzz'
  /** An `https:` origin; the host checks it again before every request (`endpoint-fence.ts`). */
  readonly endpoint: string
  /** The name the person reads for the row, from the declaration. */
  readonly name: string
}

/**
 * One Ethereum node of the person's order, as the host is told of it. `helios` is the light client the host runs itself, wherever it
 * sits in the order. A `node` is any other provider, which only main can reach: `handle` is the short name main gave it (the host
 * hands it back to say which node to ask; main refuses one it did not give), `name` what the person sees, `state` why it cannot answer yet.
 */
export type EthProviderEntry =
  | { readonly kind: 'helios' }
  | { readonly kind: 'node', readonly handle: string, readonly name: string, readonly state?: EthNodeState }

/** What main knows of a node that cannot answer yet, for the words of a failure: it is still catching up with the chain, or still starting. */
export type EthNodeState = 'syncing' | 'starting'
export const ETH_NODE_STATES: readonly EthNodeState[] = ['syncing', 'starting']

/** Why a call to a node got no answer: the codes a call through the standards ends in. */
export type CodeCallFailure = 'unavailable' | 'timeout' | 'denied' | 'limit' | 'invalid' | 'closed'
export const CODE_CALL_FAILURES: readonly CodeCallFailure[] = ['unavailable', 'timeout', 'denied', 'limit', 'invalid', 'closed']

export interface HostConfig {
  readonly port: number
  /**
   * The namespaces installed name resolvers claim (`.sol`), as main learned them at launch and set the resolver rules with. The
   * host reads each again and drops what it would not route (a reserved or malformed name), so a snapshot that is not what main
   * checked cannot widen what the host serves. Absent: none.
   */
  readonly namespaces?: readonly string[]
  /** Undefined when the light client does not run: every `.eth` name then fails closed. */
  readonly lightClient: LightClientConfig | undefined
  /** Why it does not run, in words for the error page. */
  readonly lightClientOff?: string
  readonly gateways: readonly string[]
  /** The person's order of sources and what each does. Absent: the order a new profile starts with, with the public gateways On when there is no `ipfsNode` to read first. */
  readonly loadOrder?: readonly LoadRow[]
  /** Which of `gateways` main found to have no proxy configured, as of this
   * host's start (`main/verifier/proxy-check.ts`) -- the DNS-tamper
   * fallback (`dns-fallback.ts`) reaches one of these directly only after
   * Electron's own `net.fetch` fails it AND the system resolver disagrees
   * with a DoH one; every other gateway, and every other kind of failure,
   * still goes through `net.fetch` alone. Empty turns the fallback off
   * entirely. */
  readonly unproxiedGateways: readonly string[]
  /** Whether main found NO proxy configured for the default session, as of
   * this host's start (`main/verifier/proxy-check.ts`) -- a snapshot, like
   * `unproxiedGateways` above, not re-checked until the host restarts. Only
   * this makes `guardedCcipRequest` (`egress.ts`) dial the address it
   * already checked directly; a configured proxy must keep doing the
   * resolving, never be silently gone around for one kind of request (T20). */
  readonly ccipDirect: boolean
  /**
   * The same snapshot for plain `http://`, which a system can proxy without proxying `https://`: only this makes the `http` record row
   * dial the address it checked, and the row goes through whatever proxy applies to `http:` otherwise (T20). Absent counts as false.
   */
  readonly recordHttpDirect?: boolean
  /**
   * Present while the whole browser is on the tunnel: the front the host's requests go through (main points the process's own
   * network context at it with `app.setProxy`), and the sign-in it expects. `net.fetch` in a utility process cannot answer the
   * front's challenge, so the host fetches with `net.request` and answers it itself, for this port alone. Absent, the host
   * fetches with `net.fetch` as it always has.
   */
  readonly front?: { readonly port: number, readonly username: string, readonly password: string }
  /**
   * The front of each tunnel's profile, which every fetch for a website in that profile goes through (`routed-fetch.ts`) and
   * nothing else carries. A tunnel with none here fails such a website's fetches: they are never made another way.
   */
  readonly profileFronts?: Readonly<Partial<Record<TunnelRoute, { readonly port: number, readonly username: string, readonly password: string }>>>
  /** The sources installed integrations brought that are loaded by asking a server, one gatherer for each, in the rows the load order names. Absent: none. */
  readonly endpointSources?: readonly EndpointSource[]
  /** The sources installed integrations brought that run as pages, one gatherer for each, in the rows the load order names. Absent: none. */
  readonly gather?: GatherConfig
  /**
   * For each tunnel, whether the sources that run as pages may serve a website whose profile is that tunnel's: they leave by the whole
   * browser's tunnel or by no tunnel, so only the tunnel the whole browser is on is true. Absent: false for both.
   */
  readonly tunnelSitesReadIntegrations?: Readonly<Partial<Record<TunnelRoute, boolean>>>
  /** w3name-style services asked for an IPNS record after the gateways. */
  readonly ipnsNameServices: readonly string[]
  readonly dnsOverHttps: readonly string[]
  /** Highest IPNS sequence seen per key, as decimal strings, from earlier runs. */
  readonly ipnsSequences: Readonly<Record<string, string>>
  /** Swarm endpoints asked for `/chunks`, in order of preference. Empty means no Swarm content can be opened. */
  readonly swarmEndpoints: readonly string[]
  /** Highest feed update index seen per feed, as decimal strings keyed `<owner>/<topic>`, from earlier runs. */
  readonly swarmFeedIndexes: Readonly<Record<string, string>>
  /** `swarmEndpoints` is the Swarm node Orivon runs: as each Swarm mount begins the host asks main for it (`node-wanted`), and a read waits for its state only where a chunk has to come from it. */
  readonly swarmNode?: boolean
  /** The person has switched Swarm off. Every Swarm mount is then held for the node's answer, which says so, before it reads anything: a site kept on disk does not open against the switch. */
  readonly swarmSwitchedOff?: boolean
  /**
   * Where verified Swarm chunks are kept between runs (`swarm-chunk-database.ts`): the verifier's directory in the profile, and the
   * per-profile salt in hex that keys the rows and names the file. Present in every run that reads Swarm, whether or not the IPFS node
   * is chosen; absent, chunks are kept in memory alone.
   */
  readonly swarmChunks?: { readonly dir: string, readonly salt: string }
  /** Present when the person chose to read IPFS from the node Orivon runs: `endpoint` is its origin. Each mount asks main for the node first (`node-wanted`), and a mount the node cannot serve reads from `gateways` and says why. */
  readonly ipfsNode?: {
    readonly endpoint: string
    /** Per-profile random bytes in hex that the partition keys the node's store by are made with (`partition-key.ts`). Never sent anywhere else. */
    readonly partitionSalt: string
    /** Whether a name service may be asked for an IPNS record after the node. It follows the lookup-service setting; `ipfs-lookup` changes it while the host runs. */
    readonly lookupService: boolean
    /** Test builds only: the wait before a block the node could not give is asked for again, in place of the node's own memory. */
    readonly retryWaitMs?: number
  }
  /**
   * For each tunnel, whether the local nodes may serve a website whose profile is that tunnel's. They run outside the tunnel unless
   * the whole browser is on it, so a tunnel is true when "Use tunnel to run network nodes" is off (the person accepted direct nodes),
   * or when it is the tunnel the nodes themselves run through, so that a website on the other tunnel never reads through the exit
   * the nodes use. Absent: false for both.
   */
  readonly tunnelSitesReadNodes?: Readonly<Partial<Record<TunnelRoute, boolean>>>
  /** The local nodes run through the tunnel (the whole browser is on it and "Use tunnel to run network nodes" is on): their reads wait as long as the tunnel does. Absent: they are direct, and wait as a direct connection does. */
  readonly nodesRouted?: boolean
  /**
   * The Ethereum light client and CCIP-Read run outside the tunnel ("Use tunnel to run network nodes" is off): a tunnel-profile
   * website's name is proved by the shared client, while its page reads go to its tunnel's own client, and while the whole browser
   * is on the tunnel (`front`) the shared client's requests leave through `HostDeps.outside` and every other website's reads go to
   * a client that leaves by the front. Absent: they follow the tunnel.
   */
  readonly ethereumOutside?: boolean
  /** Test builds only: `.eth` names mapped to content with no light client: a contenthash, or an object of the name's records. */
  readonly fixtures?: Readonly<Record<string, string | Readonly<Record<string, string>>>>
  /** Test builds only, honoured only when `HostDeps.fixturesAllowed` is set: a record that names a web server may name one on this computer. */
  readonly recordUrlsOnLoopback?: true
  /** Test builds only: the loopback JSON-RPC endpoint that answers an Ethereum read in place of the light client, proving nothing. */
  readonly fixtureEthRpc?: string
  /** The Ethereum nodes that answer a name, in the person's order (`eth-providers` changes it while the host runs). Absent: the light client alone. */
  readonly ethProviders?: readonly EthProviderEntry[]
  /**
   * Present while the person has Ethereum test networks on (`developer.ethTestnets`); absent otherwise, and a read that names a test network
   * is then answered `unavailable` and starts nothing. `clients`: the light client of each network that may start, which does so at the first
   * read of that network and sleeps with the host. `off`: why a network has none, in words for the page. `fixtureRpcs`: test builds only, the
   * loopback endpoints that answer a network's reads in place of its light client, proving nothing.
   */
  readonly ethTestnets?: {
    readonly clients: Readonly<Partial<Record<EthTestNetwork, LightClientConfig>>>
    readonly off?: Readonly<Partial<Record<EthTestNetwork, string>>>
    readonly fixtureRpcs?: Readonly<Partial<Record<EthTestNetwork, string>>>
  }
}

export type LightClientState =
  | { readonly state: 'off' }
  | { readonly state: 'starting' }
  | { readonly state: 'syncing', readonly since: number }
  /** `at`: when the newest verified block was produced, in ms, so a head that stopped advancing shows its age. `clockLeadMs`: how far this computer's clock is behind the chain's, negative when it is ahead, when the light client allows for it. */
  | { readonly state: 'synced', readonly block: number, readonly at: number, readonly clockLeadMs?: number }
  /**
   * `bootstrapMissing`: Helios could not start because the consensus server answered 404 to the bootstrap of the checkpoint it was given.
   * `ownServersFailed`: a server the person named is why: every execution server they named is in trouble or none is mainnet, or their
   * beacon server did not give the bootstrap. Absent when the clock, or one of Orivon's servers, may be the cause.
   */
  | { readonly state: 'failed', readonly reason: string, readonly retryAt: number | undefined, readonly bootstrapMissing?: true, readonly ownServersFailed?: true }

/**
 * What comparing the files a site was served with the same files from a second source found so far (`LoadChoice.crossCheck`).
 * `with`: the row compared against, left out when the site has no second source to compare with. `compared`: the files whose
 * bytes were read from both and hashed. `differed`: the paths whose hashes did not match, at most `MAX_CROSS_CHECK_DIFFERED`.
 * `failed`: why a comparison could not be made, in words that follow "the second source": a failure never fails the page.
 */
export interface CrossCheckReport {
  readonly with?: string
  readonly compared: number
  readonly differed: readonly { readonly path: string }[]
  readonly failed?: string
}

/** The source that loaded a mount: its row of the load order, whether Orivon ships it, and the name the person reads it by. */
export interface SiteSource {
  readonly id: string
  readonly builtIn: boolean
  readonly name: string
}

export interface SiteProvenance {
  readonly host: string
  readonly resolver: string
  /** The source that served the bytes; left out for a mount no row of the load order loaded. */
  readonly source?: SiteSource
  /** Left out when the source vouches for no identity of the content. */
  readonly root?: ContentRoot | ContentIdentity
  readonly pointers: readonly PointerStep[]
  readonly ddoc: DdocReport
  readonly mountedAt: number
  /** The rows tried for this mount, with the record each one loaded or failed on. */
  readonly rows?: readonly { readonly row: string, readonly record: RecordType }[]
  /** The types of the name's records some row could load, whether or not a row did: what the rows a person may choose for the site are matched against. */
  readonly recordTypes?: readonly RecordType[]
  /** Where the bytes came from, for a protocol that reads from sources the person can choose between. */
  readonly servedFrom?: ServedFrom
  /** Present while the person has the cross-check on for the site. */
  readonly crossCheck?: CrossCheckReport
}

/**
 * Why an Ethereum request got no answer: `refused` for a method or parameters the host never serves, `unavailable` for a client that is off, unsynced or unreachable (a send has then reached no server),
 * `unverifiable` for an answer that failed its proof, `reverted` for a call the chain refused, `failed` for the rest. Of a send alone: `rejected` for a server that answered it will not take the transaction,
 * and `undetermined` for one that was sent and gave no usable answer, so the network may hold it.
 */
export type EthRpcFailure = 'refused' | 'unavailable' | 'unverifiable' | 'reverted' | 'failed' | 'rejected' | 'undetermined'

/** Who answered an Ethereum read. `proven`: the answer was checked against the consensus the light client follows, which not every method can be; `block` is the block it was read at, when that is known. */
export interface EthAnsweredBy {
  readonly provider: 'helios' | 'fixture'
  readonly proven: boolean
  readonly block?: number
  /** The test network the answer is of; left out for mainnet. */
  readonly network?: EthTestNetwork
}

export type EthRpcReply =
  /** `offchainLookup`: the revert data of an EIP-3668 lookup that a call was told not to follow (`ccipRead` false); `result` is then null. */
  | { readonly ok: true, readonly result: unknown, readonly answeredBy: EthAnsweredBy, readonly offchainLookup?: string }
  /** `data`: the revert data of a `reverted` call. */
  | { readonly ok: false, readonly failure: EthRpcFailure, readonly reason: string, readonly data?: string }

/** Why a read or a keep for a principal's code got no answer: `refused` for what the host never does, `unavailable` for no source that could serve, `unverifiable` for a source that lied, `not-found` for a path or content that is not there, `limit` for past a size. */
export type CodeFailure = 'refused' | 'unavailable' | 'unverifiable' | 'not-found' | 'limit'

export type CodeReply<T extends object = Record<never, never>> = (T & { readonly ok: true }) | { readonly ok: false, readonly failure: CodeFailure, readonly reason: string }

/** A pin the IPFS node holds in a partition. */
export interface IpfsPin {
  readonly cid: string
  readonly blocks?: number
  readonly bytes?: number
}

/** The record types a name lists beside its owner's default: the text records that name content. `link` is only shown, and the contenthash is the default. */
export const LISTED_RECORD_TYPES = ['ipfs', 'bzz', 'arw', 'magnet', 'https', 'http', 'ddoc'] as const
export type ListedRecordType = typeof LISTED_RECORD_TYPES[number]

/** A name's records as `NAMES_0_1` answers them: values are written as an address is (`ipfs://<cid>`), and a record this build cannot read is left out. */
export interface NameRecordsAnswer {
  /** The contenthash, with the protocol it names (`ipfs`, `ipns`, `bzz`, `arw`); null when the name has none this build can read. */
  readonly ownerDefault: { readonly type: string, readonly value: string } | null
  readonly records: readonly { readonly type: ListedRecordType, readonly value: string }[]
  /** Who answered and whether it checked its answer; the weakest of the records', and unproven for a name with none. */
  readonly provenance: { readonly by: string, readonly proven: boolean, readonly block?: number }
}

/**
 * How one site is mounted: what the person chose for it about where it loads from (the row to load through before the others, `from`,
 * and whether a second source is compared), `only`, the one record, by its own type, that an update check of an installed
 * app holds the load to, `holdUnchecked`, the transports over which the site holds a broad grant not yet confirmed for a source
 * nothing checks, which the walk then refuses to fetch from, and `holdsSiteData`, that the site keeps data a plain http server's files
 * would read, which the walk offers that row for instead of fetching from it. A mount held to a record or held back from unchecked
 * sources is kept apart from the same site mounted without it.
 */
export interface LoadChoice {
  readonly from?: string
  readonly crossCheck: boolean
  readonly only?: RecordType
  readonly holdUnchecked?: readonly HeldTransport[]
  readonly holdsSiteData?: true
}

/** A `LoadChoice` as a request to the host carries it, each field present only when set. */
export interface HostLoadChoice {
  readonly loadFrom?: string
  readonly crossCheck?: true
  readonly holdUnchecked?: readonly HeldTransport[]
  readonly holdsSiteData?: true
}

export type HostRequest =
  /** What is mounted for a host in a partition now, or null; never resolves anything. A site's own choice is part of what names a mount. */
  | ({ readonly kind: 'provenance', readonly host: string, readonly partition: string, readonly route?: TunnelRoute } & HostLoadChoice)
  /** Resolves and mounts the host in the partition if it is not mounted there, then answers as `provenance` does. `only`: the walk keeps the first record of that type and no other. */
  | ({ readonly kind: 'mount', readonly host: string, readonly partition: string, readonly route?: TunnelRoute, readonly only?: RecordType } & HostLoadChoice)
  | { readonly kind: 'status' }
  /** One file of IPFS content, every block checked, read in `partition` (a principal's own, `code:<principal>`): `maxBytes` at most `MAX_CODE_READ_BYTES`. */
  | { readonly kind: 'ipfs-get', readonly cid: string, readonly path?: string, readonly partition: string, readonly route?: TunnelRoute, readonly maxBytes: number }
  /** Adds `bytes` (at most `MAX_ADD_BYTES`) to the IPFS node in `partition`; the CID is answered only after the bytes were read back and compared. */
  | { readonly kind: 'ipfs-add', readonly partition: string, readonly bytes: Uint8Array, readonly route?: TunnelRoute }
  /** Has the IPFS node fetch, check and keep `cid` in `partition`, or let go of it with `unpin`. `deadlineMs` is the time the caller was given: a pin waits for its turn and runs within it, and never past the host's own bound. */
  | { readonly kind: 'ipfs-pin', readonly cid: string, readonly partition: string, readonly unpin?: boolean, readonly deadlineMs?: number, readonly route?: TunnelRoute }
  | { readonly kind: 'ipfs-pins', readonly partition: string, readonly route?: TunnelRoute }
  /** One file of Swarm content, every chunk checked; `reference` is 64 hex characters or a Swarm CID. */
  | { readonly kind: 'swarm-get', readonly reference: string, readonly path?: string, readonly partition: string, readonly route?: TunnelRoute, readonly maxBytes: number }
  /** Deletes the Swarm chunks and followed feed updates the host keeps on disk under the partition keys `sites` (at most `MAX_FORGET_SITES`; `chunkStoreKeys` makes them): a Delete of a site. Answered once the rows are gone. */
  | { readonly kind: 'swarm-forget', readonly sites: readonly string[] }
  /** A read of Ethereum a page asked for, answered by the light client of the route, or `eth_sendRawTransaction`, sent once to one execution server of that route and never retried (`light-client/single-send.ts`). `ccipRead` false: an `eth_call` that needs an offchain lookup answers its revert data instead of following it. `network`: absent is mainnet; a test network is answered by its own light client, and only while test networks are on. */
  | { readonly kind: 'eth-rpc', readonly method: string, readonly params: readonly unknown[], readonly route?: TunnelRoute, readonly ccipRead?: boolean, readonly network?: EthNetwork }
  /** The records of a top-level-domain name (`vitalik.eth`) a page asked for, read the way a load of the name reads them and never more: a name's resolver and its records, not an Ethereum call a page chooses. */
  | { readonly kind: 'name-records', readonly name: string, readonly route?: TunnelRoute }
  /**
   * One file of the content a record names, which a page asked for by the record's type and value (`DATA_GATHERING_0_1` `fetch`): read in `partition` (a principal's own, `code:<principal>`)
   * through the person's rows for the type, `maxBytes` at most `MAX_CODE_READ_BYTES`. `party` is whom the calls to a source that runs as a page are made for (`fetchPartyOf`).
   * Only a record that names its content by its hash is read; a mutable one is refused.
   */
  | { readonly kind: 'record-fetch', readonly recordType: GatherRecordType, readonly value: string, readonly path?: string, readonly partition: string, readonly party: string, readonly route?: TunnelRoute, readonly maxBytes: number }

export interface HostReplies {
  provenance: SiteProvenance | null
  mount: SiteProvenance
  status: LightClientState
  'eth-rpc': EthRpcReply
  'ipfs-get': CodeReply<{ readonly bytes: Uint8Array }>
  'ipfs-add': CodeReply<{ readonly cid: string }>
  'ipfs-pin': CodeReply<{ readonly pin: IpfsPin }>
  'ipfs-pins': CodeReply<{ readonly pins: readonly IpfsPin[] }>
  'swarm-get': CodeReply<{ readonly bytes: Uint8Array }>
  /** `removed`: the chunk rows deleted. */
  'swarm-forget': { readonly removed: number }
  'name-records': CodeReply<NameRecordsAnswer>
  'record-fetch': CodeReply<{
    readonly bytes: Uint8Array
    readonly contentType?: string
    readonly identity: string
    /** The name of the row that served, for the person's Uses page; main strips it before a page is answered. */
    readonly servedBy?: string
  }>
}

export type ToHost =
  | { readonly type: 'start', readonly config: HostConfig }
  | { readonly type: 'request', readonly id: number, readonly request: HostRequest }
  /** The shell no longer waits for the answer to request `id` (its caller gave up, or its deadline passed): the host stops that request's work as far as it can and still answers it, with whatever the stopped work ended in; the shell keeps the request open until that reply or its deadline. A request that has already ended is not found, and the message does nothing. */
  | { readonly type: 'cancel', readonly id: number }
  | NodeNotice
  /** The person changed whether IPFS may ask a lookup service: from the next IPNS lookup, a name service is asked or not. */
  | { readonly type: 'ipfs-lookup', readonly allowed: boolean }
  /** The person changed the load order: from the next mount, sources are tried in this order. */
  | { readonly type: 'load-order', readonly order: readonly LoadRow[] }
  /** The person's Ethereum nodes changed: no mount made under the old order is served again, and the next name is read through this one. */
  | { readonly type: 'eth-providers', readonly providers: readonly EthProviderEntry[] }
  /** The answer to `code-call` `id`, or why there is none. */
  | { readonly type: 'code-reply', readonly id: number, readonly ok: true, readonly value: unknown }
  | { readonly type: 'code-reply', readonly id: number, readonly ok: false, readonly code: CodeCallFailure }
  /** The answer to `gather-call` `id`, or why there is none. */
  | { readonly type: 'gather-reply', readonly id: number, readonly ok: true, readonly value: unknown }
  | { readonly type: 'gather-reply', readonly id: number, readonly ok: false, readonly code: GatherFailure }

/**
 * A load of `host` reached a row nothing can check while the shell held the site back from one, and was answered with the holding page.
 * `server`: the web server the row would load from. `navigation`: the request was a page load, not a file. Main asks about the site
 * `host` names, in the tabs showing it, whatever page the request came from.
 */
export interface SourceHeldNotice {
  readonly type: 'source-held'
  readonly host: string
  readonly row: string
  readonly server?: string
  /** The Ethereum node that said where the name points without proving it, for a load held because of that and not because of a server. */
  readonly node?: string
  readonly navigation: boolean
}

export type FromHost =
  | { readonly type: 'listening', readonly fingerprint: string }
  | { readonly type: 'failed', readonly stage: 'start' | 'listen', readonly message: string }
  | { readonly type: 'reply', readonly id: number, readonly ok: true, readonly value: unknown }
  | { readonly type: 'reply', readonly id: number, readonly ok: false, readonly message: string }
  | { readonly type: 'status', readonly status: LightClientState }
  /** A newer finalized checkpoint the light client verified, for the shell to store. */
  | { readonly type: 'checkpoint', readonly root: string, readonly timestamp: number }
  | { readonly type: 'ipns-sequence', readonly key: string, readonly sequence: string }
  | { readonly type: 'swarm-feed-index', readonly feed: string, readonly index: string }
  | NodeWanted
  /** What the host has read from the local node `node` this session: reads in flight now, and bytes read in all. Sent at most once a second, and only while the node is read. */
  | { readonly type: 'node-traffic', readonly node: string, readonly active: number, readonly bytes: number }
  | SourceHeldNotice
  /** A top-level-domain name was mounted from content of the protocol serving `scheme`, so the shell can show `<scheme>://<host>`. An empty `scheme` is a source with none (a web server's record): main forgets the name's scheme and the shell shows its plain origin. */
  | { readonly type: 'name-scheme', readonly host: string, readonly scheme: string }
  /**
   * A resolution began (`start`) or stopped (`end`) waiting on a standard code, so the shell shows it among the calls waiting now. `id` pairs the two;
   * `onBehalfOf` says whom the wait serves ("load of bisq.eth"). Only `ETH_NET_0_1_READONLY` is a code the host waits on.
   */
  | { readonly type: 'code-wait', readonly id: number, readonly code: typeof ETH_READONLY_CODE, readonly onBehalfOf: string, readonly state: 'start' | 'end' }
  /**
   * The host asks the Ethereum node `provider` (a handle main gave it) to answer one function of the read-only code, for the load `onBehalfOf` names,
   * within `deadlineMs`. Main answers with `code-reply` of the same `id`, and only for a handle it last sent; it never walks on to another node.
   */
  | { readonly type: 'code-call', readonly id: number, readonly code: typeof ETH_READONLY_CODE, readonly fn: string, readonly args: readonly unknown[], readonly deadlineMs: number, readonly onBehalfOf: string, readonly provider: string }
  /** The host no longer waits for the answer to `code-call` `id`: main stops that call. */
  | { readonly type: 'code-cancel', readonly id: number }
  /**
   * The host asks the source of the row `row` (an installed integration that runs as a page) for one step of a load, for the load `onBehalfOf` names
   * in the profile space whose opaque key is `partition` (the same as a mount's), within `deadlineMs`. Main answers with `gather-reply` of the same `id`, and only for a row that is an installed source and not Off.
   */
  | { readonly type: 'gather-call', readonly id: number, readonly row: string, readonly onBehalfOf: string, readonly partition: string, readonly deadlineMs: number, readonly call: GatherCall }
  /** The host no longer waits for the answer to `gather-call` `id`: main stops that call. */
  | { readonly type: 'gather-cancel', readonly id: number }
