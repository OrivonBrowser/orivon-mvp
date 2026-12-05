// What the shell and the verifier host say to each other over the utility
// process's parent port. Plain data only: it is structured-cloned, and a
// reply that never comes is the failure to expect, so every request has a
// deadline on the shell's side.

import type { ContentIdentity, ContentRoot, PointerStep, RecordType } from '../resolution/records.js'
import type { DdocReport, ServedFrom } from '../resolution/providers.js'
import type { EntryStat, FolderEntries } from '../resolution/folder.js'
import type { LoadRow } from '../resolution/load-order.js'
import type { HeldTransport } from '../resolution/walk.js'
import type { LocalNodeState } from '../local-node/protocol.js'
import type { NameOutcome } from '../name-outcome.js'
import type { LightClientNetwork } from './chain-params.js'
import type { GnosisHostConfig, LightClientConfig, LightClientState } from './light-client-protocol.js'
import type { CheckpointFound, CheckpointGiven, CheckpointWanted } from './checkpoint-protocol.js'
import type { GatherCall, GatherConfig, GatherFailure, GatherRecordType } from './gather-protocol.js'
import type { DnslinkValuesAnswer, NameOwnerAnswer, NamePayToAnswer, NamePayToRequest, NameRecordsAnswer, PublisherRequest } from './name-owner-protocol.js'
import type { CodeCallMessage, CodeCancelMessage, CodeReply, CodeReplyMessage, ETH_READONLY_CODE, EthProviderEntry, EthProvidersMessage, EthRpcReply, EthTestNetwork } from './eth-node-protocol.js'
import type { NameOutcomeRequest, NamePathsMessage, NameResolverConfig, NameResolversMessage, RequestsCarriedMessage } from './name-resolver-protocol.js'
import type { ProtocolSchemeConfig, ProtocolSchemesMessage } from './scheme-claim-protocol.js'
import type { ProtocolCallMessage, ProtocolCancelMessage, ProtocolReplyMessage } from './protocol-call-protocol.js'
import type { RelayFromHost, RelayToHost } from './relay-protocol.js'
import type { IpfsImport, IpfsPin, IpfsPublishOp, IpfsPublished } from './keep-protocol.js'
import type { ServedFile } from './served-file.js'
import type { LoadProgressNotice, SourceHeldNotice } from './load-notices-protocol.js'
import type { CallProgressMessage } from './call-progress-protocol.js'
import type { AddressAnswer, AddressLookupAsk } from './address-lookup-protocol.js'
import type { ReaderWordAnswer, ReaderWordAsk } from './reader-word-protocol.js'

export * from './checkpoint-protocol.js'
export * from './gather-protocol.js'
export * from './light-client-protocol.js'
export * from './eth-node-protocol.js'
export * from './name-owner-protocol.js'
export * from './name-resolver-protocol.js'
export * from './scheme-claim-protocol.js'
export * from './protocol-call-protocol.js'
export * from './relay-protocol.js'
export * from './keep-protocol.js'
export * from './load-notices-protocol.js'
export * from './call-progress-protocol.js'
export * from './address-lookup-protocol.js'
export * from './reader-word-protocol.js'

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
/** The most bytes a read for a principal's code hands back. */
export const MAX_CODE_READ_BYTES = 4 * 1024 * 1024
/** The longest content type a file read for a page may carry, as `DATA_GATHERING_0_1` declares it. */
export const MAX_CONTENT_TYPE = 128
/** The most partition keys one `swarm-forget` names: a partition has a key for the direct route and one for each tunnel. */
export const MAX_FORGET_SITES = 256
/** The longest host name a request names: a DNS name is at most 253 characters. */
export const MAX_HOST_CHARS = 253
/** What a name's records answer may hold: the records, the longest value and protocol, and the longest name of the node that answered. */
export const MAX_NAME_RECORDS = 16
export const MAX_NAME_RECORD_VALUE = 2048
export const MAX_NAME_PROTOCOL = 32
export const MAX_ANSWERED_BY = 80

/** The tunnels a website can have: Nym, the person's own SOCKS5 proxy, or the active third-party tunnel integration. */
export type TunnelRoute = 'nym' | 'socks5' | 'integration'

/**
 * How a request's fetches leave this process. `direct`: Electron's `net`, outside the tunnel unless the whole browser is on
 * it. `nym`, `socks5` and `integration`: a website in that tunnel's profile, which only that profile's front carries
 * (`HostConfig.profileFronts`).
 */
export type FetchRoute = 'direct' | TunnelRoute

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

/**
 * The header the shell stamps on a request of a tab that is in the scope of a scheme a site serves for the pages it opens, to a host of that scheme:
 * its value is the opaque token of the scope, which the host hands back with each call to the row. Set or stripped on every request, so no page can name a scope.
 */
export const PROTOCOL_SCOPE_HEADER = 'x-orivon-protocol-scope'
/** What a scope token looks like: the host passes on only a value of this shape, and main takes a call to a row only with a live token. */
export const PROTOCOL_SCOPE_TOKEN = /^[A-Za-z0-9_-]{22}$/

/** The fragment of the page's own address the Add to browser link of the page a load outside every scope gets goes to, and the shell reads. */
export const ADD_TO_BROWSER_FRAGMENT = 'orivon-add-to-browser'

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
 * The origins the shell serves from a copy it keeps, whole each time: a request for one of their hosts is handed to the shell.
 */
export interface ShellServes {
  readonly type: 'shell-serves'
  readonly origins: readonly string[]
  /** Counts the shell's announcements: the host answers each with `shell-serves-applied` naming it, once the set is in force. */
  readonly seq?: number
}

export interface HostConfig extends NameResolverConfig, ProtocolSchemeConfig {
  readonly port: number
  /**
   * The loopback port of each tunnel's listener, beside `port`, which is the host's own road's. A front on a tunnel splices a connection to the listener of its own tunnel, so the route
   * of a request is the one its connection arrived on. A tunnel with no port here has no listener. 0 is a port the system chooses, which a test asks the running host for.
   */
  readonly routePorts?: Readonly<Partial<Record<TunnelRoute, number>>>
  /** Undefined when the light client does not run: every `.eth` and `.og` name then fails closed. */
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
   * network context at it with `app.setProxy`). Its sign-in is answered in main for this process, so the host never holds the
   * secret and fetches with `net.fetch` whichever road its requests have.
   */
  readonly front?: { readonly port: number }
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
  /** The address scheme each top-level-domain name's content was last found under, as main kept it from earlier runs: what the host's own pages spell the name with. Absent: none. */
  readonly nameSchemes?: Readonly<Record<string, string>>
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
    /** Per-profile random bytes in hex that the key scopes are made with (`keyScopeOf`), kept apart from `partitionSalt` because clearing cached data replaces that one. Absent when it could not be read: no key is then made, listed or used. */
    readonly keyScopeSalt?: string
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
  /** Test builds only: `.eth` and `.og` names mapped to content with no light client: a contenthash, or an object of the name's records. */
  readonly fixtures?: Readonly<Record<string, string | Readonly<Record<string, string>>>>
  /** Test builds only, honoured only when `HostDeps.fixturesAllowed` is set: a record that names a web server may name one on this computer. */
  readonly recordUrlsOnLoopback?: true
  /** Test builds only: the loopback JSON-RPC endpoint that answers an Ethereum read in place of the light client, proving nothing. */
  readonly fixtureEthRpc?: string
  /** Test builds only, honoured only when `HostDeps.fixturesAllowed` is set: the instant, in ms, Gnosis Chain's light client reads as the time, so answers recorded from the chain are replayed while they are still checked against a time (`pinGnosisClock`). */
  readonly fixtureGnosisClockMs?: number
  /** The Ethereum nodes that answer a name, in the person's order (`eth-providers` changes it while the host runs). Absent: the light client alone. */
  readonly ethProviders?: readonly EthProviderEntry[]
  /**
   * The hosts the shell answers for from a copy it keeps, and the secret by which a read of the shell's own is told from a page's
   * (`loader/fetch/own-read.ts`). `origins` is the set as of this start; `shell-serves` replaces it while the host runs. Absent, no
   * request is handed to the shell.
   */
  readonly shell?: { readonly ownReadToken: string, readonly origins: readonly string[] }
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
  /** Gnosis Chain's light client, started by a read that names `gnosis` and stopped after a while with none. */
  readonly gnosis?: GnosisHostConfig
}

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

/** The source that loaded a mount: its row of the load order and the name the person reads it by. */
export interface SiteSource {
  readonly id: string
  readonly name: string
}

export interface SiteProvenance {
  readonly host: string
  readonly resolver: string
  /** The handle main gave the row of the person's order that chose the records this mount loaded (`NameResolverEntry.handle`); left out when no row did. */
  readonly nameRow?: string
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
  /** The scope of a scheme a site serves for its own pages that the request is in, as the shell stamped it. The mount is kept apart from every other, so a load in no scope never reads one a scope made. */
  readonly scope?: string
}

/** A `LoadChoice` as a request to the host carries it, each field present only when set. */
export interface HostLoadChoice {
  readonly loadFrom?: string
  readonly crossCheck?: true
  readonly holdUnchecked?: readonly HeldTransport[]
  readonly holdsSiteData?: true
  /** The token of the scope a read of a scheme's page is made in, so that main reads the mount the page's own tab made (`LoadChoice.scope`). */
  readonly scope?: string
}

export type HostRequest =
  /** What is mounted for a host in a partition now, or null; never resolves anything. A site's own choice is part of what names a mount. */
  | ({ readonly kind: 'provenance', readonly host: string, readonly partition: string, readonly route?: TunnelRoute } & HostLoadChoice)
  /** Resolves and mounts the host in the partition if it is not mounted there, then answers as `provenance` does. `only`: the walk keeps the first record of that type and no other. `latest` proves the name now even when it is mounted. `lane: 'page'`: the mount is for a page the person asked to open (the loader's first look at it), so an installed resolver is asked for room beside the lookups a page's own files cause; never with `latest`. */
  | ({ readonly kind: 'mount', readonly host: string, readonly partition: string, readonly route?: TunnelRoute, readonly only?: RecordType, readonly latest?: true, readonly lane?: 'page' } & HostLoadChoice)
  | { readonly kind: 'status' }
  /** One file of IPFS content, every block checked, read in `partition` (a principal's own, `code:<principal>`): `maxBytes` at most `MAX_CODE_READ_BYTES`. The reply names the file that was served and the type the source gave it, so a page of the browser's own can serve it as a site would. */
  | { readonly kind: 'ipfs-get', readonly cid: string, readonly path?: string, readonly partition: string, readonly route?: TunnelRoute, readonly maxBytes: number }
  /** What `path` of IPFS content holds (the root when none): a file, or a folder's entries each typed and at most `MAX_FOLDER_ENTRIES` of them, every block checked, read in `partition`. */
  | { readonly kind: 'ipfs-folder', readonly cid: string, readonly path?: string, readonly partition: string, readonly route?: TunnelRoute }
  /** Whether `path` of IPFS content (the root when none) is a file or a folder, and its size, every block read checked, read in `partition`: no file is read and no folder walked. */
  | { readonly kind: 'ipfs-stat', readonly cid: string, readonly path?: string, readonly partition: string, readonly route?: TunnelRoute }
  /** Adds `bytes` (at most `MAX_ADD_BYTES`) to the IPFS node in `partition`; the CID is answered only after the bytes were read back and compared. */
  | { readonly kind: 'ipfs-add', readonly partition: string, readonly bytes: Uint8Array, readonly route?: TunnelRoute }
  /** Has the IPFS node keep the folder or file the CAR `bytes` (at most `MAX_IMPORT_BYTES`) holds, pinned in `partition`; the CID is answered only when it is the root the CAR's own header names. */
  | { readonly kind: 'ipfs-import', readonly partition: string, readonly bytes: Uint8Array, readonly route?: TunnelRoute }
  /** Has the IPFS node fetch, check and keep `cid` in `partition`, or let go of it with `unpin`. `deadlineMs` is the time the caller was given: a pin waits for its turn and runs within it, and never past the host's own bound. */
  | { readonly kind: 'ipfs-pin', readonly cid: string, readonly partition: string, readonly unpin?: boolean, readonly deadlineMs?: number, readonly route?: TunnelRoute }
  | { readonly kind: 'ipfs-pins', readonly partition: string, readonly route?: TunnelRoute }
  /**
   * Asks the IPFS node, in `partition`, to announce a root that partition keeps, stop announcing it, list what it announces, make or list its IPNS keys
   * in the key scope `keys`, or point a key's name at a root. `keys` is the name of the principal's partition at generation 0, unhashed: it does not change
   * when cached data is cleared or the site is deleted, and the host makes the node's scope from it. `deadlineMs` is the time the caller was given.
   */
  | { readonly kind: 'ipfs-publish', readonly partition: string, readonly keys: string, readonly publish: IpfsPublishOp, readonly deadlineMs?: number, readonly route?: TunnelRoute }
  /** One file of Swarm content, every chunk checked; `reference` is 64 hex characters or a Swarm CID. */
  | { readonly kind: 'swarm-get', readonly reference: string, readonly path?: string, readonly partition: string, readonly route?: TunnelRoute, readonly maxBytes: number }
  /** Deletes the Swarm chunks and followed feed updates the host keeps on disk under the partition keys `sites` (at most `MAX_FORGET_SITES`; `chunkStoreKeys` makes them): a Delete of a site. Answered once the rows are gone. */
  | { readonly kind: 'swarm-forget', readonly sites: readonly string[] }
  /** Drops every mount of the name `host` the host keeps, in each partition and route, so the next request for it proves the name again: after the person's own change of where it points. Answered with how many mounts were kept. */
  | { readonly kind: 'name-forget', readonly host: string }
  /** A read of Ethereum a page asked for, answered by the light client of the route, or `eth_sendRawTransaction`, sent once to one execution server of that route and never retried (`light-client/single-send.ts`). `ccipRead` false: an `eth_call` that needs an offchain lookup answers its revert data instead of following it. `network`: absent is mainnet; a test network is answered by its own light client, and only while test networks are on, and `gnosis` by Gnosis Chain's. `unprovenHistory`: the caller asked for the answer with its proof when there is one, so `eth_getLogs` and `eth_getTransactionByHash`, which the light client cannot prove for blocks older than it follows, may be answered by the execution servers instead, marked unproven (`EthAnsweredBy.proven` false); absent, only the light client answers. */
  | { readonly kind: 'eth-rpc', readonly method: string, readonly params: readonly unknown[], readonly route?: TunnelRoute, readonly ccipRead?: boolean, readonly network?: LightClientNetwork, readonly deadlineMs?: number, readonly unprovenHistory?: true }
  /** The records of a top-level-domain name (`vitalik.eth`) a page asked for, read the way a load of the name reads them and never more: a name's resolver and its records, not an Ethereum call a page chooses. `ccipRead` false: the lookup follows no offchain (EIP-3668) gateway, so a name whose records one answers is `unavailable`; absent follows them, and no other value is accepted. */
  | { readonly kind: 'name-records', readonly name: string, readonly route?: TunnelRoute, readonly ccipRead?: false }
  | NameOutcomeRequest
  | PublisherRequest
  | NamePayToRequest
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
  'ipfs-get': CodeReply<ServedFile>
  'ipfs-folder': CodeReply<FolderEntries>
  'ipfs-stat': CodeReply<EntryStat>
  'ipfs-add': CodeReply<{ readonly cid: string }>
  'ipfs-import': CodeReply<{ readonly imported: IpfsImport }>
  'ipfs-pin': CodeReply<{ readonly pin: IpfsPin }>
  'ipfs-pins': CodeReply<{ readonly pins: readonly IpfsPin[] }>
  'ipfs-publish': CodeReply<{ readonly published: IpfsPublished }>
  'swarm-get': CodeReply<{ readonly bytes: Uint8Array }>
  /** `removed`: the chunk rows deleted. */
  'swarm-forget': { readonly removed: number }
  /** `forgotten`: the mounts dropped. */
  'name-forget': { readonly forgotten: number }
  'name-records': CodeReply<NameRecordsAnswer>
  'name-outcome': NameOutcome
  'name-owner': CodeReply<NameOwnerAnswer>
  'name-pay-to': CodeReply<NamePayToAnswer>
  'dnslink-values': CodeReply<DnslinkValuesAnswer>
  'record-fetch': CodeReply<{
    readonly bytes: Uint8Array
    readonly contentType?: string
    readonly identity: string
    /** The name of the row that served, for the person's Uses page; main strips it before a page is answered. */
    readonly servedBy?: string
    /** The row of the installed reader whose word is the only check of the bytes (`ServedFrom.checkedBy`), when it is: main asks how that reader is rated before it tells the page the content was checked, and strips it with `servedBy`. */
    readonly checkedBy?: string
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
  /** The person cleared what Orivon kept of where each name's content lives: the host spells names as these schemes say, and as their origins when none is given. */
  | { readonly type: 'name-schemes', readonly schemes: Readonly<Record<string, string>> }
  | EthProvidersMessage
  | NameResolversMessage
  | NamePathsMessage
  | RequestsCarriedMessage
  | ProtocolSchemesMessage
  | CodeReplyMessage
  /** The answer to `gather-call` `id`, or why there is none. */
  | { readonly type: 'gather-reply', readonly id: number, readonly ok: true, readonly value: unknown }
  | { readonly type: 'gather-reply', readonly id: number, readonly ok: false, readonly code: GatherFailure }
  | ProtocolReplyMessage
  | CallProgressMessage
  | CheckpointGiven
  | ShellServes
  | RelayToHost
  | AddressAnswer
  | ReaderWordAnswer

export type FromHost =
  | { readonly type: 'listening', readonly fingerprint: string }
  | { readonly type: 'failed', readonly stage: 'start' | 'listen', readonly message: string }
  | { readonly type: 'reply', readonly id: number, readonly ok: true, readonly value: unknown }
  | { readonly type: 'reply', readonly id: number, readonly ok: false, readonly message: string }
  | { readonly type: 'status', readonly status: LightClientState }
  /** What Gnosis Chain's light client is doing (the shared route's one): `off` when it was never started or has stopped after a while with no read. Sent when it changes. */
  | { readonly type: 'gnosis-status', readonly status: LightClientState }
  /** The set of origins in `shell-serves` number `seq` is in force: every request for one of them from here on is handed to the shell. */
  | { readonly type: 'shell-serves-applied', readonly seq: number }
  | CheckpointFound
  | { readonly type: 'ipns-sequence', readonly key: string, readonly sequence: string }
  | { readonly type: 'swarm-feed-index', readonly feed: string, readonly index: string }
  | NodeWanted
  /** What the host has read from the local node `node` this session: reads in flight now, and bytes read in all. Sent at most once a second, and only while the node is read. */
  | { readonly type: 'node-traffic', readonly node: string, readonly active: number, readonly bytes: number }
  | SourceHeldNotice
  | LoadProgressNotice
  /** A top-level-domain name was mounted from content of the protocol serving `scheme`, so the shell can show `<scheme>://<host>`. An empty `scheme` is a source with none (a web server's record): main forgets the name's scheme and the shell shows its plain origin. */
  | { readonly type: 'name-scheme', readonly host: string, readonly scheme: string }
  /**
   * A resolution began (`start`) or stopped (`end`) waiting on a standard code, so the shell shows it among the calls waiting now. `id` pairs the two;
   * `onBehalfOf` says whom the wait serves ("load of bisq.eth"). Only `ETH_NET_0_1_READONLY` is a code the host waits on.
   */
  | { readonly type: 'code-wait', readonly id: number, readonly code: typeof ETH_READONLY_CODE, readonly onBehalfOf: string, readonly state: 'start' | 'end' }
  | CodeCallMessage
  | CodeCancelMessage
  /**
   * The host asks the source of the row `row` (an installed integration that runs as a page) for one step of a load, for the load `onBehalfOf` names
   * in the profile space whose opaque key is `partition` (the same as a mount's), within `deadlineMs`. Main answers with `gather-reply` of the same `id`, and only for a row that is an installed source and not Off.
   * `progress: true`: the host shows the source's lines of what it is doing for this call, so main sends them as `call-progress`.
   */
  | { readonly type: 'gather-call', readonly id: number, readonly row: string, readonly onBehalfOf: string, readonly partition: string, readonly deadlineMs: number, readonly call: GatherCall, readonly progress?: true }
  /** The host no longer waits for the answer to `gather-call` `id`: main stops that call. */
  | { readonly type: 'gather-cancel', readonly id: number }
  | ProtocolCallMessage
  | ProtocolCancelMessage
  | CheckpointWanted
  | RelayFromHost
  | AddressLookupAsk
  | ReaderWordAsk
