// What the shell and the verifier host say to each other over the utility
// process's parent port. Plain data only: it is structured-cloned, and a
// reply that never comes is the failure to expect, so every request has a
// deadline on the shell's side.

import type { ContentRoot, PointerStep } from '../resolution/records.js'
import type { DdocReport, ServedFrom } from '../resolution/providers.js'
import type { LocalNodeState } from '../local-node/protocol.js'
import type { ResolutionFailure } from '../resolution/records.js'
import type { LightClientFailure } from './light-client/helios-errors.js'
import type { ServerCounts } from './light-client/server-tally.js'

/** A beacon block root, as a checkpoint must be: Helios, handed anything else, silently uses one compiled into it, about a year old. */
export const BLOCK_ROOT_PATTERN = /^0x[0-9a-f]{64}$/
/** How old a checkpoint the light client starts from may be: Helios's own limit for mainnet, which its JavaScript build does not enforce. */
export const MAX_CHECKPOINT_AGE_SECONDS = 14 * 24 * 60 * 60

/** The tunnels a website can have: Nym, or the person's own SOCKS5 proxy. */
export type TunnelRoute = 'nym' | 'socks5'

/**
 * How a request's fetches leave this process. `direct`: Electron's `net`, outside the tunnel unless the whole browser is on
 * it. `nym` and `socks5`: a website in that tunnel's profile, which only that profile's front carries
 * (`HostConfig.profileFronts`).
 */
export type FetchRoute = 'direct' | TunnelRoute

export interface LightClientConfig {
  /** Asked in order: a request that fails or errors goes to the next. */
  readonly executionRpcs: readonly string[]
  /** Asked before those for logs and for a transaction by its hash, and for nothing else. Absent: none, as when the person named their own. */
  readonly logRpcs?: readonly string[]
  readonly consensusRpc: string
  /** Beacon servers asked, in order, when `consensusRpc` gives no usable answer. Absent: none, as when the person named their own. */
  readonly consensusFallbackRpcs?: readonly string[]
  /** `consensusRpc` was found unreachable lately: it is asked after the others until it answers the request that tries it again. */
  readonly consensusSilent?: true
  /** `consensusRpc` was found lately to stop part way through a long answer: only what is short is asked of it. */
  readonly consensusCut?: true
  /** A finalized beacon block root, chosen by the shell. */
  readonly checkpoint: string
  /**
   * Of the addresses above, those the person named that are on this computer or their home network (`localhost`, or a loopback or
   * private address literal). They are reached by `local-rpc-fetch.ts` and by nothing else, never through a proxy or a tunnel; the host
   * checks each is such a literal and refuses to start the client if one is not, or if a local address above is missing from here.
   */
  readonly localEndpoints?: readonly string[]
  /** Whether the execution servers, and the consensus server, are the person's own and not Orivon's (the person's replace Orivon's, they are never added to them). Absent: Orivon's. */
  readonly ownServers?: { readonly execution: boolean, readonly consensus: boolean }
  /** How far this computer's clock is behind the servers', negative when ahead, as main measured it for the checkpoint; the host's own measurements replace it. Absent: nothing was measured, or the clock is right. */
  readonly clockLeadMs?: number
}

/** A mount needs the local node `node` (a kind's name): main starts it if it is not running. */
export interface NodeWanted { readonly type: 'node-wanted', readonly node: string }
/** What main says the local node `node` is doing, as its answer to `node-wanted` and whenever it changes. */
export interface NodeNotice { readonly type: 'node', readonly node: string, readonly state: LocalNodeState['state'], readonly reason?: string }

/** Headers as the pairs they were sent in, so one sent twice stays twice. */
export type HeaderPairs = ReadonlyArray<readonly [string, string]>

/** The most header pairs one relayed head or request may carry, and the most bytes one pair may: both sides check the other's message against them. */
export const MAX_RELAYED_HEADERS = 256
export const MAX_RELAYED_HEADER_BYTES = 16 * 1024

/** Whether `value` is a list of at most `MAX_RELAYED_HEADERS` name and value pairs of strings, none longer than `MAX_RELAYED_HEADER_BYTES`. */
export function isHeaderPairs (value: unknown): value is HeaderPairs {
  return Array.isArray(value) && value.length <= MAX_RELAYED_HEADERS && value.every((pair) => Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && typeof pair[1] === 'string' && pair[0].length + pair[1].length <= MAX_RELAYED_HEADER_BYTES)
}

/** The largest piece of a body the shell sends in one message. */
export const RELAY_CHUNK_BYTES = 128 * 1024
/** The bytes the shell may have sent that the host has not yet said it wrote to the socket, per request: a file larger than this never piles up in the host. */
export const RELAY_WINDOW_BYTES = 512 * 1024
/** The requests handed to the shell that are unanswered at once, on either side; a further one is refused. */
export const MAX_RELAYS = 256

/** A request for a host the shell serves from a copy it keeps, as the host read it. The shell answers it with `relay-head`, `relay-body` and `relay-end`, or `relay-error`. */
export interface RelayRequest { readonly type: 'relay-request', readonly id: number, readonly method: string, readonly url: string, readonly headers: HeaderPairs }
/** The client of request `id` left: the shell stops answering it. */
export interface RelayAbort { readonly type: 'relay-abort', readonly id: number }
/** The socket took `bytes` more of request `id`'s body: the shell may send that much more. */
export interface RelayWrote { readonly type: 'relay-wrote', readonly id: number, readonly bytes: number }
export type RelayFromHost = RelayRequest | RelayAbort | RelayWrote

/** The shell's answer to a request it was handed: the head, then the body in pieces of at most `RELAY_CHUNK_BYTES`, then the end; or an error, which fails the client's load. */
export type RelayToHost =
  | { readonly type: 'relay-head', readonly id: number, readonly status: number, readonly headers: HeaderPairs }
  | { readonly type: 'relay-body', readonly id: number, readonly chunk: Uint8Array }
  | { readonly type: 'relay-end', readonly id: number }
  | { readonly type: 'relay-error', readonly id: number, readonly message: string }

/** The host asks main for the addresses of `host` as the name relay finds them, to judge a CCIP-Read gateway before it reads it. Main answers with `address-answer`. */
export interface AddressLookupAsk { readonly type: 'address-lookup', readonly id: number, readonly host: string }

/** What main found for `address-lookup` `id`: the addresses, `none` while no relay runs (the host looks the name up as it always did), or `refused` when the relay could not (the host fails the check, and looks nothing up). */
export type AddressAnswer = { readonly type: 'address-answer', readonly id: number, /** A proxy applies to `https://host/`: it must not be dialled around. */ readonly proxied?: true } & (
  | { readonly kind: 'addresses', readonly addresses: readonly string[] }
  | { readonly kind: 'none' }
  | { readonly kind: 'refused' }
)

/** The most addresses one answer may carry: a name with more is refused, never cut, since the check judges every one. */
export const MAX_ANSWERED_ADDRESSES = 32

/**
 * The origins the shell serves from a copy it keeps, whole each time: a request for one of their hosts is handed to the shell.
 */
export interface ShellServes {
  readonly type: 'shell-serves'
  readonly origins: readonly string[]
  /** Counts the shell's announcements: the host answers each with `shell-serves-applied` naming it, once the set is in force. */
  readonly seq?: number
}

export interface HostConfig {
  readonly port: number
  /** Undefined when the light client does not run: every `.eth` and `.og` name then fails closed. */
  readonly lightClient: LightClientConfig | undefined
  /** Why it does not run, in words for the error page. */
  readonly lightClientOff?: string
  /** When the reason in `lightClientOff` may have passed, in epoch ms; absent when it does not pass by itself. */
  readonly lightClientOffRetryAt?: number
  readonly gateways: readonly string[]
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
  /** A proxy applies to one of the light client's servers, though not to every address: none of them is dialled directly. */
  readonly serversProxied?: true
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
   * The Ethereum light client and CCIP-Read run outside the tunnel ("Use tunnel to run network nodes" is off): a website in the tunnel
   * profile is proved by the shared light client and not by a tunnelled one of its own, and while the whole browser is on the tunnel
   * (`front`) the shared client's requests leave through `HostDeps.outside`. Absent: they follow the tunnel as before.
   */
  readonly ethereumOutside?: boolean
  /** Test builds only: `.eth` and `.og` names mapped to content with no light client. */
  readonly fixtures?: Readonly<Record<string, string>>
  /** Test builds only: how long after the first ask a fixture name answers `not-synced`, as a light client still syncing does. */
  readonly fixturesNotSyncedMs?: number
  /** Test builds only: a host with no light client does not answer a fixture name, so it fails as a real one does. */
  readonly fixturesNeedCheckpoint?: boolean
  /**
   * The hosts the shell answers for from a copy it keeps, and the secret by which a read of the shell's own is told from a page's
   * (`loader/fetch/own-read.ts`). `origins` is the set as of this start; `shell-serves` replaces it while the host runs. Absent, no
   * request is handed to the shell.
   */
  readonly shell?: { readonly ownReadToken: string, readonly origins: readonly string[] }
  /** With no light client: no checkpoint could be fetched because this network stops every longer answer part way. */
  readonly lightClientOffCut?: true
  /** The system's proxy asks for a sign-in nobody has given, as of this start; `proxy-asks` says when that changes. */
  readonly proxyAsks?: true
}

export type LightClientState =
  | { readonly state: 'off' }
  | { readonly state: 'starting' }
  | { readonly state: 'syncing', readonly since: number }
  /** `at`: when the newest verified block was produced, in ms, so a head that stopped advancing shows its age. `clockLeadMs`: how far this computer's clock is behind the chain's, negative when it is ahead, when the light client allows for it. `clockLeadBroad`: three operators agree on it with none differing, so main lends it to the IPFS node too. `olderHeadMinutes`: present while only a fallback beacon server answers and its older block is what is read, that many minutes old. */
  | { readonly state: 'synced', readonly block: number, readonly at: number, readonly olderHeadMinutes?: number, readonly clockLeadMs?: number, readonly clockLeadBroad?: true }
  /**
   * `bootstrapMissing`: Helios could not start because the consensus server answered 404 to the bootstrap of the checkpoint it was given.
   * `ownServersFailed`: a server the person named is why: every execution server they named is in trouble or none is mainnet, or their
   * beacon server did not give the bootstrap. Absent when the clock, or one of Orivon's servers, may be the cause.
   * `code`: the same reason as one fixed word, for a bug report. `clockLeadMs`: what the servers said this computer's clock is behind
   * theirs by, when this attempt asked them.
   */
  | { readonly state: 'failed', readonly reason: string, readonly retryAt: number | undefined, readonly bootstrapMissing?: true, readonly ownServersFailed?: true, readonly code?: LightClientFailure, readonly clockLeadMs?: number }

export interface SiteProvenance {
  readonly host: string
  readonly resolver: string
  readonly root: ContentRoot
  readonly pointers: readonly PointerStep[]
  readonly ddoc: DdocReport
  readonly mountedAt: number
  /** Where the bytes came from, for a protocol that reads from sources the person can choose between. */
  readonly servedFrom?: ServedFrom
}

export type HostRequest =
  /** What is mounted for a host in a partition now, or null; never resolves anything. */
  | { readonly kind: 'provenance', readonly host: string, readonly partition: string, readonly route?: TunnelRoute }
  /** Resolves and mounts the host in the partition if it is not mounted there, then answers as `provenance` does. `latest` proves the name now even when it is mounted. */
  | { readonly kind: 'mount', readonly host: string, readonly partition: string, readonly route?: TunnelRoute, readonly latest?: true }
  | { readonly kind: 'status' }

export interface HostReplies {
  provenance: SiteProvenance | null
  mount: SiteProvenance
  status: LightClientState
}

/** A host started with no light client has none still: the reason its names' pages give from here on, and when the shell asks again (`HostConfig.lightClientOffRetryAt`). */
export interface LightClientOffNotice { readonly type: 'light-client-off', readonly reason: string, readonly retryAt: number | undefined, readonly cutShort?: true }

export type ToHost =
  | { readonly type: 'start', readonly config: HostConfig }
  | { readonly type: 'request', readonly id: number, readonly request: HostRequest }
  | NodeNotice
  /** The person changed whether IPFS may ask a lookup service: from the next IPNS lookup, a name service is asked or not. */
  | { readonly type: 'ipfs-lookup', readonly allowed: boolean }
  /** The computer is back online: a light client that failed tries again now. */
  | { readonly type: 'network-back' }
  /** The system's proxy asks for a sign-in nobody has given, which a page that fails meanwhile says; or no longer does. */
  | { readonly type: 'proxy-asks', readonly asks: boolean }
  | LightClientOffNotice
  | ShellServes
  | RelayToHost
  | AddressAnswer

/** How one load of a `.eth` page ended: opened, or failed while proving the name or while loading its content, and how long it took. No name and no address. */
export interface EthPageLoad {
  readonly type: 'eth-page'
  readonly result: 'opened' | 'name' | 'content'
  readonly failure?: ResolutionFailure
  readonly ms: number
}

export type FromHost =
  | { readonly type: 'listening', readonly fingerprint: string }
  | { readonly type: 'failed', readonly stage: 'start' | 'listen', readonly message: string }
  | { readonly type: 'reply', readonly id: number, readonly ok: true, readonly value: unknown }
  | { readonly type: 'reply', readonly id: number, readonly ok: false, readonly message: string }
  | { readonly type: 'status', readonly status: LightClientState }
  /** How each Ethereum server the light client asks has answered since this host started: counts by place in the list, for a bug report. */
  | { readonly type: 'eth-servers', readonly servers: readonly ServerCounts[] }
  /** The first beacon server gave nothing while another answered (`silent`), or has answered again; `cut`: it stopped part way through a long answer that another gave whole. */
  | { readonly type: 'beacon-reach', readonly silent: boolean, readonly cut?: true }
  | EthPageLoad
  /** The set of origins in `shell-serves` number `seq` is in force: every request for one of them from here on is handed to the shell. */
  | { readonly type: 'shell-serves-applied', readonly seq: number }
  /** A newer finalized checkpoint the light client verified, for the shell to store. */
  | { readonly type: 'checkpoint', readonly root: string, readonly timestamp: number }
  /** A client that stopped following the chain has no checkpoint young enough to start again from: the shell fetches one as a start does. Repeated while that lasts. */
  | { readonly type: 'checkpoint-aged' }
  | { readonly type: 'ipns-sequence', readonly key: string, readonly sequence: string }
  | { readonly type: 'swarm-feed-index', readonly feed: string, readonly index: string }
  | NodeWanted
  /** What the host has read from the local node `node` this session: reads in flight now, and bytes read in all. Sent at most once a second, and only while the node is read. */
  | { readonly type: 'node-traffic', readonly node: string, readonly active: number, readonly bytes: number }
  /** A top-level-domain name was mounted from content of the protocol serving `scheme`, so the shell can show `<scheme>://<host>`. */
  | { readonly type: 'name-scheme', readonly host: string, readonly scheme: string }
  | RelayFromHost
  | AddressLookupAsk
