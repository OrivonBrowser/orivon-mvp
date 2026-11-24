// The requests the loader and the shell make of the verifier host: wait for it to listen, then ask. Split out of
// ./verifier-subsystem.ts, which owns the host's state and hands this factory the reads it needs.

import type { ContentAddress } from '../../broker/policy/pin.js'
import { servedByVerifier } from '../../loader/fetch/verifier-origin.js'
import type { NameOutcome } from '../../protocols/name-outcome.js'
import type { RecordType } from '../../protocols/resolution/records.js'
import { ETH_TEST_NETWORKS, fetchPartyOf, TESTNETS_OFF_REASON } from '../../protocols/verifier-host/protocol.js'
import type { EthRpcReply, EthTestNetwork, GatherRecordType, HostLoadChoice, HostReplies, HostRequest, TunnelRoute } from '../../protocols/verifier-host/protocol.js'
import { INTERNAL_PARTITION } from '../../protocols/verifier-host/keep-protocol.js'
import type { IpfsForgetOp, IpfsPageOp, IpfsPublishing } from '../../protocols/verifier-host/keep-protocol.js'
import type { LightClientNetwork } from '../../protocols/verifier-host/chain-params.js'
import { mountCeilingMs } from '../../protocols/verifier-host/pace.js'
import type { Profile } from '../route/site-partition.js'
import { codePartition } from './code-partitions.js'
import { contentAddressOf } from './content-address.js'
import type { HostSupervisor } from './host-supervisor.js'
import type { ListeningGate } from './listening-gate.js'
import { fixtureProvenReply } from './test-seam.js'

export { codePartition }

/** A mount may wait for the light client to sync, resolve a name and follow its pointers: the host's own bound (verifier-host/pace.ts) and this much beyond it, so the host's answer is the one that comes. */
const MOUNT_GRACE_MS = 5_000

/** How many different failures of the test networks one run writes to the log (*provisional*: a developer reads a handful of reasons, and a page that varies a word of one can make thousands). */
const MAX_LOGGED_TESTNET_FAILURES = 32

const isEthTestNetwork = (network: LightClientNetwork): network is EthTestNetwork => (ETH_TEST_NETWORKS as readonly string[]).includes(network)

/** The outcomes no group needs to allow: a page the verifier serves. */
const servedOnly = (_host: string, outcome: NameOutcome): boolean => outcome.kind === 'content' || outcome.kind === 'stop'

/** The route of a profile: the tunnel it is the profile of, none for the direct one. */
function routeForProfile (profile: Profile | undefined): { readonly route?: TunnelRoute } {
  return profile === undefined || profile === 'direct' ? {} : { route: profile }
}

export interface VerifierRequestInputs {
  readonly startHost: () => void
  readonly listeningGate: ListeningGate
  readonly supervisor: () => HostSupervisor | undefined
  /** Whether a tab's tunnel choice covers the page at `origin` but cannot carry it (this computer's own pages): its reads fail as a stopped tunnel's do, and are never sent direct. */
  readonly barredOf?: (origin: string, webContentsId?: number) => boolean
  /** What the person chose for the site at `origin` about where it loads from: a mount follows it, so an install or an update check reads the source the tab does. */
  readonly choiceOf: (origin: string) => HostLoadChoice
  /** The profile (session) the website at `origin` runs in for the page in the web contents `webContentsId` (none: for the tab that shows it first), its tab's tunnel choice first and its own entry after, or undefined for one that follows the default session. */
  readonly profileOf: (origin: string, webContentsId?: number) => Profile | undefined
  /**
   * The record an installed app at `origin` was installed from (`contenthash` for the owner's), or undefined for an origin with no
   * pin of that kind: a mount for such an origin follows that record and no other, so an update check compares like with like.
   */
  readonly pinnedRecordOf?: (origin: string) => Promise<RecordType | undefined>
  readonly throughTunnel: () => boolean
  /** Whether the groups main sent the host allow what it said becomes of `host`: a host that lies is not believed when it sends a name to DNS or to an address of its choosing. Absent: only content and a stop are believed. */
  readonly outcomeAdmitted?: (host: string, outcome: NameOutcome) => boolean
  /** How many times the principal's code partition in `profile` (undefined: the shared one) has been retired (see `codePartition`). */
  readonly generationOf: (principal: string, profile?: Profile) => number
  /** Records that the principal's code is about to ask the node to keep something, so that Delete knows to let go of it. Throws when it cannot be recorded. */
  readonly noteKept: (principal: string) => void
  /** Records that the principal's code is about to read Swarm content, so that Delete finds the chunks the host keeps for its partition. Throws when it cannot be recorded. */
  readonly noteRead?: (principal: string) => void
  /** Records that the principal is about to ask the node for a key, so that a Delete finds the keys again after cached data is cleared. Throws when it cannot be recorded, and then no key is made. */
  readonly noteKeyed?: (principal: string) => void
  /** Records that the principal is about to ask the node to announce a root, so that a Delete knows to withdraw what it announced. Throws when it cannot be recorded. */
  readonly noteAnnounced?: (principal: string) => void
}

/** The operations a page's call can send: nothing else reaches the node through `verifierIpfsPublish`, whatever its type was cast to. */
const PAGE_OPS: ReadonlySet<string> = new Set<IpfsPageOp['op']>(['provide', 'unprovide', 'provided', 'key-create', 'keys', 'name-publish', 'name-put', 'name-kept', 'name-unkeep', 'peer-addresses'])

export interface VerifierRequests {
  requestHost: <K extends HostRequest['kind']>(request: Extract<HostRequest, { kind: K }>, timeoutMs: number) => Promise<HostReplies[K]>
  verifierContentAddress: (origin: string, partition?: string, latest?: boolean) => Promise<ContentAddress | undefined>
  verifierEthContentCid: (host: string, partition: string) => Promise<string | undefined>
  /** Each read below takes a `signal` and then the web contents of the page it is made for: when the signal fires the host is told to stop the work, and the request settles with the host's answer once the work has stopped (a failure reply, as a rule), or rejects at its deadline. */
  verifierIpfsGet: (principal: string, cid: string, path: string | undefined, maxBytes: number, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number) => Promise<HostReplies['ipfs-get']>
  /** What `path` of the content `cid` holds (a file, or a folder's entries each typed), for the code of `principal`, every block checked. */
  verifierIpfsFolder: (principal: string, cid: string, path: string | undefined, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number) => Promise<HostReplies['ipfs-folder']>
  /** One file of the content the IPNS key `name` points at now, for the code of `principal`: the record and every block checked, the name proved again for this read. */
  verifierIpnsGet: (principal: string, name: string, path: string | undefined, maxBytes: number, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number) => Promise<HostReplies['ipns-get']>
  /** The content id the IPNS key `name` points at now, and the sequence of its record, for the code of `principal`: the record checked, no block read. */
  verifierIpnsResolve: (principal: string, name: string, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number) => Promise<HostReplies['ipns-resolve']>
  /** Whether `path` of the content `cid` is a file or a folder, and its size, for the code of `principal`, every block checked and no file read. */
  verifierIpfsStat: (principal: string, cid: string, path: string | undefined, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number) => Promise<HostReplies['ipfs-stat']>
  /** One raw block of the content id `cid`, hashed against it by the host, for the code of `principal`; with `network`, read from the network alone, so the node keeps nothing under the principal. */
  verifierIpfsBlock: (principal: string, cid: string, network: boolean, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number) => Promise<HostReplies['ipfs-block']>
  /** Who the network says provides `cid`, for the code of `principal`: the node's own lookup, which asks nothing of any partition. */
  verifierIpfsProviders: (principal: string, cid: string, timeoutMs: number, max: number, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number) => Promise<HostReplies['ipfs-providers']>
  /** The signed record of the IPNS key `name`, for the code of `principal`: proved as `verifierIpnsResolve` proves it, and answered whatever its value points at. */
  verifierIpnsRecord: (principal: string, name: string, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number) => Promise<HostReplies['ipns-record']>
  verifierIpfsAdd: (principal: string, bytes: Uint8Array, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number) => Promise<HostReplies['ipfs-add']>
  verifierIpfsImport: (principal: string, car: Uint8Array, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number) => Promise<HostReplies['ipfs-import']>
  verifierIpfsPin: (principal: string, cid: string, unpin: boolean, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number) => Promise<HostReplies['ipfs-pin']>
  verifierIpfsPins: (principal: string, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number) => Promise<HostReplies['ipfs-pins']>
  /**
   * Asks the IPFS node to announce a root `principal` keeps, stop announcing it, list what it announces, make or list its IPNS keys, or point a key's name at a root.
   * A key is kept in the principal's key scope, which does not change when cached data is cleared or the site is deleted. The type leaves out the question of the
   * node's own state (`verifierIpfsPublishing`), so nothing that asks on a page's behalf can put it.
   */
  verifierIpfsPublish: (principal: string, publish: IpfsPageOp, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number) => Promise<HostReplies['ipfs-publish']>
  /**
   * What a Delete asks of the node for a principal it forgets, in the partition of one profile at the generation it holds now (`undefined`: the shared one) and the key
   * scope of that profile: what it announces, withdrawing a root, and listing and removing its keys. It starts the node, as any request does. It is main's alone: it
   * makes no key, names none and announces nothing, and a page's call never reaches it.
   */
  verifierIpfsPublishIn: (principal: string, profile: Profile | undefined, publish: IpfsForgetOp, deadlineMs: number) => Promise<HostReplies['ipfs-publish']>
  /**
   * What the IPFS node says of its publishing: how its keys are kept and what it holds, in counts. It is for no principal and not reachable from a page. It starts no
   * verifier host, and undefined is the answer when the host is not running or the node cannot say (it is off, is not a node that publishes, or answered something
   * unexpected). It reaches the node as any request does, which asks main for the node, so ask only when the node is already running.
   */
  verifierIpfsPublishing: (deadlineMs: number, signal?: AbortSignal) => Promise<IpfsPublishing | undefined>
  /** Starts the verifier host if it is not running and waits until it listens, for the one question no page is behind (the node's own state at launch); throws when it never started. */
  verifierHostAwake: () => Promise<void>
  /** The pins of `principal` in its partition of `profile` (undefined: the shared one), whatever profile its site runs in now: what a forget reaches, which has no page to follow. */
  verifierIpfsPinsIn: (principal: string, profile: Profile | undefined, deadlineMs: number, beforeSettled?: boolean) => Promise<HostReplies['ipfs-pins']>
  /** Lets go of one pin in the same partition `verifierIpfsPinsIn` lists. */
  verifierIpfsUnpinIn: (principal: string, profile: Profile | undefined, cid: string, deadlineMs: number, beforeSettled?: boolean) => Promise<HostReplies['ipfs-pin']>
  /** Has the host delete the Swarm chunk rows kept under these partition keys. It starts nothing: a host that is not listening rejects. */
  verifierSwarmForget: (sites: readonly string[], deadlineMs: number) => Promise<HostReplies['swarm-forget']>
  /** Has the host drop every mount of the name `host`, so the next load of it proves the name again. It starts nothing: a host that is not listening rejects. */
  verifierNameForget: (host: string, deadlineMs: number) => Promise<HostReplies['name-forget']>
  verifierSwarmGet: (principal: string, reference: string, path: string | undefined, maxBytes: number, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number) => Promise<HostReplies['swarm-get']>
  /** One file of the content the newest update of the feed whose manifest is `reference` names, for the code of `principal`: the feed looked up again for this read, the update's signer and index checked. */
  verifierSwarmFeedGet: (principal: string, reference: string, path: string | undefined, maxBytes: number, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number) => Promise<HostReplies['swarm-feed-get']>
  /** One file of the content the record `recordType`/`value` names, for the code of `principal`, read through the person's rows for the type and checked against the record; the calls to a source go out for the page of `origin` (or an anonymous page), by the route of the tab that shows it. */
  verifierRecordFetch: (principal: string, recordType: GatherRecordType, value: string, path: string | undefined, maxBytes: number, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number) => Promise<HostReplies['record-fetch']>
  verifierEthRpc: (origin: string, method: string, params: readonly unknown[], deadlineMs: number, ccipRead?: boolean, signal?: AbortSignal, network?: LightClientNetwork, webContentsId?: number) => Promise<EthRpcReply>
  verifierNameRecords: (origin: string, name: string, deadlineMs: number, signal?: AbortSignal, webContentsId?: number, ccipRead?: boolean) => Promise<HostReplies['name-records']>
  /** The account the name `name` is paid to on the coin `coinType`, read for the page at `origin` by the route its requests travel, at a block the light client has verified or from the nodes the person ordered. `ccipRead` false follows no offchain gateway, as `verifierNameRecords` does. */
  verifierNamePayTo: (origin: string, name: string, coinType: number, deadlineMs: number, signal?: AbortSignal, webContentsId?: number, ccipRead?: boolean) => Promise<HostReplies['name-pay-to']>
  /** Who controls the name `name` and the IPNS key its contenthash names, read through the light client of the route `origin` travels at a block it has verified. */
  verifierNameOwner: (origin: string, name: string, deadlineMs: number, signal?: AbortSignal) => Promise<HostReplies['name-owner']>
  verifierDnslinkValues: (origin: string, domain: string, deadlineMs: number, signal?: AbortSignal) => Promise<HostReplies['dnslink-values']>
  /**
   * What becomes of the host `host`: the rows of its group walked in the person's order on `route`, the tunnel profile the front that asks travels in (undefined: a front on none,
   * which the host answers on its own road), ending in content the verifier serves, the address of a server, the built-in engine, or a stop. It waits as long as a mount of a name
   * does on that route. When `signal` ends the host is told to cancel the question: it stops the walk, with the call of each resolver the walk is making, once no other question
   * waits for it, and keeps no answer of a walk it stopped; the request stays open until the host has said it stopped, or its wait runs out, so the caller's count of walks stays
   * true. A host the verifier cannot spell as a name is a stop of `invalid-name`; a verifier that is down rejects. Nothing is mounted: content is served by the next load of the name.
   */
  askOutcome: (host: string, route: TunnelRoute | undefined, signal?: AbortSignal) => Promise<NameOutcome>
}

export function createVerifierRequests (inputs: VerifierRequestInputs): VerifierRequests {
  /** The host's supervisor, starting the host if it is not running and waiting until it listens; throws when it never started. */
  async function readySupervisor (): Promise<HostSupervisor> {
    inputs.startHost()
    await inputs.listeningGate.whenSettled()
    const supervisor = inputs.supervisor()
    if (supervisor === undefined) throw new Error('the verifier has not started')
    return supervisor
  }

  async function verifierHostAwake (): Promise<void> {
    await readySupervisor()
  }

  /** Asks the host, starting it if it is not running and waiting until it listens; throws when it never started. */
  async function requestHost<K extends HostRequest['kind']> (request: Extract<HostRequest, { kind: K }>, timeoutMs: number): Promise<HostReplies[K]> {
    return await (await readySupervisor()).request(request, timeoutMs)
  }

  /**
   * Where an origin's bundle is served from, for the loader: undefined for
   * any origin no protocol serves and for a name loaded from a web server its
   * record names (no content address, so a hosted site), and a throw when its
   * name cannot be verified now.
   *
   * Mounted in `partition` when given, the origin's own otherwise (the one a tab
   * opening it uses). A caller that is not that origin passes a partition of its
   * own, so what it asks never warms a name for anyone else (A256). An origin whose pin names a record is mounted from that record only, and only for the loader's own calls (no `partition`): a caller's lookup never follows the person's pin.
   * `latest` asks the name itself, not what a mounted site holds: the check of whether an installed app's name moved.
   */
  async function verifierContentAddress (origin: string, partition?: string, latest = false): Promise<ContentAddress | undefined> {
    if (!servedByVerifier(origin)) return undefined
    // The route and the tunnel flag are read once the host is up: the host sets the flag when it starts, and the ceiling must match the one the host itself waits for.
    const supervisor = await readySupervisor()
    const routed = routeForProfile(inputs.profileOf(origin))
    const only = partition === undefined ? await inputs.pinnedRecordOf?.(origin) : undefined
    const ceilingMs = mountCeilingMs(inputs.throughTunnel() || routed.route !== undefined) + MOUNT_GRACE_MS
    return contentAddressOf(await supervisor.request({ kind: 'mount', host: new URL(origin).hostname, partition: partition ?? new URL(origin).origin, ...routed, ...inputs.choiceOf(origin), ...(only !== undefined && { only }), ...(latest ? { latest } : {}), ...(partition === undefined && !latest ? { lane: 'page' as const } : {}) }, ceilingMs))
  }

  /** The content CID a `.eth` host names, proven now in `partition`; undefined when it does not resolve. Never throws. */
  async function verifierEthContentCid (host: string, partition: string): Promise<string | undefined> {
    try {
      return (await verifierContentAddress(`https://${host}`, partition))?.cid
    } catch {
      return undefined
    }
  }

  /** The profile a read made for `origin` leaves in; it throws when the tab's tunnel choice cannot carry the page, so nothing is sent direct. */
  function profileFor (origin: string, webContentsId?: number): Profile | undefined {
    if (inputs.barredOf?.(origin, webContentsId) === true) throw new Error('unavailable: the tab\'s tunnel cannot carry this page')
    return inputs.profileOf(origin, webContentsId)
  }

  /**
   * A read of Ethereum for the page at `origin`, answered by the light client of the route that origin's requests travel: a
   * tunnel-profile website's read leaves through its tunnel, any other through the direct route. The route is read once the host is
   * up. `deadlineMs` bounds the whole wait, a first sync included. Rejects when the host is down or does not answer in time;
   * a refusal or a failure of the read itself is the reply. `network` is mainnet unless a test network is named, which the host answers
   * only while the person has test networks on.
   */
  async function verifierEthRpc (origin: string, method: string, params: readonly unknown[], deadlineMs: number, ccipRead?: boolean, signal?: AbortSignal, network?: LightClientNetwork, webContentsId?: number): Promise<EthRpcReply> {
    const supervisor = await readySupervisor()
    const reply = fixtureProvenReply(method, await supervisor.request({ kind: 'eth-rpc', method, params, deadlineMs, ...routeForProfile(profileFor(origin, webContentsId)), ...(ccipRead === false && { ccipRead }), ...(network !== undefined && network !== 'mainnet' && { network }) }, deadlineMs, signal))
    if (network !== undefined && isEthTestNetwork(network) && !reply.ok) noteTestnetFailure(network, reply.reason)
    return reply
  }

  /**
   * The host's own output does not reach a bug report and a test network's client reports no status, so a failure of one is a line of main's log: once for each
   * reason, not for each read, and for at most `MAX_LOGGED_TESTNET_FAILURES` reasons, since a page chooses some of the words (the block it asked for) and a log line
   * for each would push every other line out of the ring the report reads. Gnosis Chain is not here: it reports its own status.
   */
  const loggedTestnetFailures = new Set<string>()
  let furtherNoted = false
  function noteTestnetFailure (network: EthTestNetwork, reason: string): void {
    const key = `${network}/${reason}`
    if (reason === TESTNETS_OFF_REASON || loggedTestnetFailures.has(key)) return
    if (loggedTestnetFailures.size >= MAX_LOGGED_TESTNET_FAILURES) {
      if (!furtherNoted) console.error('[verifier] further test network failures are not logged')
      furtherNoted = true
      return
    }
    loggedTestnetFailures.add(key)
    console.error(`[verifier] ${network}: ${reason}`)
  }

  /**
   * The records of the name `name` for the page at `origin`, read by the resolver of the route that origin's requests travel, as a load of the
   * name would read them. A name with no record is an answer with none; a resolution that fails is the reply's `failure`, and a host that is
   * down or silent rejects. `ccipRead` false: the lookup follows no offchain gateway, as `verifierEthRpc` does when told, so a name that one answers is `unavailable`.
   */
  async function verifierNameRecords (origin: string, name: string, deadlineMs: number, signal?: AbortSignal, webContentsId?: number, ccipRead?: boolean): Promise<HostReplies['name-records']> {
    const supervisor = await readySupervisor()
    return await supervisor.request({ kind: 'name-records', name, ...routeForProfile(profileFor(origin, webContentsId)), ...(ccipRead === false && { ccipRead }) }, deadlineMs, signal)
  }

  /** The origin a host is asked about as, or undefined for a host that is not one a URL can hold. */
  function originOfHost (host: string): string | undefined {
    try {
      return new URL(`https://${host}`).origin
    } catch {
      return undefined
    }
  }

  async function askOutcome (host: string, route: TunnelRoute | undefined, signal?: AbortSignal): Promise<NameOutcome> {
    if (originOfHost(host) === undefined) return { kind: 'stop', reason: 'invalid-name' }
    const supervisor = await readySupervisor()
    // The tunnel flag is read once the host is up, as a mount's is: the ceiling must match the one the host itself waits for.
    const ceilingMs = mountCeilingMs(inputs.throughTunnel() || route !== undefined) + MOUNT_GRACE_MS
    const outcome = await supervisor.request({ kind: 'name-outcome', host, ...(route === undefined ? {} : { route }) }, ceilingMs, signal)
    if (!(inputs.outcomeAdmitted ?? servedOnly)(host, outcome)) {
      console.error('[verifier] dropped a name-outcome reply from the host that the groups main sent it do not allow')
      throw new Error('the verifier host answered name-outcome with something that is not one')
    }
    return outcome
  }

  /** The account `name` is paid to on `coinType` for the page at `origin`: a reply that says `proven` was read through the light client at the block it names. */
  async function verifierNamePayTo (origin: string, name: string, coinType: number, deadlineMs: number, signal?: AbortSignal, webContentsId?: number, ccipRead?: boolean): Promise<HostReplies['name-pay-to']> {
    const supervisor = await readySupervisor()
    return await supervisor.request({ kind: 'name-pay-to', name, coinType, ...routeForProfile(profileFor(origin, webContentsId)), ...(ccipRead === false && { ccipRead }) }, deadlineMs, signal)
  }

  /** Who controls `name` for the integrations of the site at `origin`; a reply that says `proven` was checked against the consensus the light client follows. */
  async function verifierNameOwner (origin: string, name: string, deadlineMs: number, signal?: AbortSignal): Promise<HostReplies['name-owner']> {
    const supervisor = await readySupervisor()
    return await supervisor.request({ kind: 'name-owner', name, ...routeForProfile(profileFor(origin)) }, deadlineMs, signal)
  }

  /** The DNSLink values of `domain`, the DNS name the site at `origin` is served from, read on the route that origin's requests travel. DNS is not proven, and the reply says nothing of it. */
  async function verifierDnslinkValues (origin: string, domain: string, deadlineMs: number, signal?: AbortSignal): Promise<HostReplies['dnslink-values']> {
    const supervisor = await readySupervisor()
    return await supervisor.request({ kind: 'dnslink-values', domain, ...routeForProfile(profileFor(origin)) }, deadlineMs, signal)
  }

  /**
   * What a request for a principal's code names besides the request itself: its partition, which is its own (in the profile of the origin it runs for, when it runs for one) and no website's, and that origin's route.
   * `keys` is the same name at generation 0, which a Delete does not retire: the scope the principal's IPNS keys are kept under.
   */
  async function forCode (principal: string, origin: string | undefined, webContentsId: number | undefined): Promise<{ readonly supervisor: HostSupervisor, readonly partition: string, readonly keys: string, readonly route: { readonly route?: TunnelRoute } }> {
    // Named before the wait, together: a call keeps the partition and the route it had when it started, even if Delete retires the partition or the tab shows another tunnel meanwhile, so a read never leaves by a route its partition is not the profile of.
    const profile = origin === undefined ? undefined : profileFor(origin, webContentsId)
    const route = routeForProfile(profile)
    const partition = codePartition(principal, inputs.generationOf(principal, profile), profile)
    const supervisor = await readySupervisor()
    return { supervisor, partition, keys: codePartition(principal, 0, profile), route }
  }

  /** One file of IPFS content, every block checked, for the code of `principal` (running for `origin`, whose tunnel the read follows). A failure of the read is the reply; a host that is down or silent rejects. */
  async function verifierIpfsGet (principal: string, cid: string, path: string | undefined, maxBytes: number, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number): Promise<HostReplies['ipfs-get']> {
    const { supervisor, partition, route } = await forCode(principal, origin, webContentsId)
    return await supervisor.request({ kind: 'ipfs-get', cid, ...(path !== undefined && { path }), partition, maxBytes, ...route }, deadlineMs, signal)
  }

  async function verifierIpnsGet (principal: string, name: string, path: string | undefined, maxBytes: number, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number): Promise<HostReplies['ipns-get']> {
    const { supervisor, partition, route } = await forCode(principal, origin, webContentsId)
    return await supervisor.request({ kind: 'ipns-get', name, ...(path !== undefined && { path }), partition, maxBytes, ...route }, deadlineMs, signal)
  }

  async function verifierIpnsResolve (principal: string, name: string, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number): Promise<HostReplies['ipns-resolve']> {
    const { supervisor, partition, route } = await forCode(principal, origin, webContentsId)
    return await supervisor.request({ kind: 'ipns-resolve', name, partition, ...route }, deadlineMs, signal)
  }

  async function verifierIpfsFolder (principal: string, cid: string, path: string | undefined, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number): Promise<HostReplies['ipfs-folder']> {
    const { supervisor, partition, route } = await forCode(principal, origin, webContentsId)
    return await supervisor.request({ kind: 'ipfs-folder', cid, ...(path !== undefined && { path }), partition, ...route }, deadlineMs, signal)
  }

  async function verifierIpfsStat (principal: string, cid: string, path: string | undefined, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number): Promise<HostReplies['ipfs-stat']> {
    const { supervisor, partition, route } = await forCode(principal, origin, webContentsId)
    return await supervisor.request({ kind: 'ipfs-stat', cid, ...(path !== undefined && { path }), partition, ...route }, deadlineMs, signal)
  }

  async function verifierIpfsBlock (principal: string, cid: string, network: boolean, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number): Promise<HostReplies['ipfs-block']> {
    const { supervisor, partition, route } = await forCode(principal, origin, webContentsId)
    return await supervisor.request({ kind: 'ipfs-block', cid, partition, ...(network && { network: true as const }), deadlineMs, ...route }, deadlineMs, signal)
  }

  async function verifierIpfsProviders (principal: string, cid: string, timeoutMs: number, max: number, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number): Promise<HostReplies['ipfs-providers']> {
    const { supervisor, partition, route } = await forCode(principal, origin, webContentsId)
    return await supervisor.request({ kind: 'ipfs-providers', cid, partition, timeoutMs, max, deadlineMs, ...route }, deadlineMs, signal)
  }

  async function verifierIpnsRecord (principal: string, name: string, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number): Promise<HostReplies['ipns-record']> {
    const { supervisor, partition, route } = await forCode(principal, origin, webContentsId)
    return await supervisor.request({ kind: 'ipns-record', name, partition, deadlineMs, ...route }, deadlineMs, signal)
  }

  async function verifierSwarmGet (principal: string, reference: string, path: string | undefined, maxBytes: number, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number): Promise<HostReplies['swarm-get']> {
    inputs.noteRead?.(principal)
    const { supervisor, partition, route } = await forCode(principal, origin, webContentsId)
    return await supervisor.request({ kind: 'swarm-get', reference, ...(path !== undefined && { path }), partition, maxBytes, ...route }, deadlineMs, signal)
  }

  async function verifierSwarmFeedGet (principal: string, reference: string, path: string | undefined, maxBytes: number, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number): Promise<HostReplies['swarm-feed-get']> {
    const { supervisor, partition, route } = await forCode(principal, origin, webContentsId)
    return await supervisor.request({ kind: 'swarm-feed-get', reference, ...(path !== undefined && { path }), partition, maxBytes, ...route }, deadlineMs, signal)
  }

  async function verifierRecordFetch (principal: string, recordType: GatherRecordType, value: string, path: string | undefined, maxBytes: number, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number): Promise<HostReplies['record-fetch']> {
    const { supervisor, partition, route } = await forCode(principal, origin, webContentsId)
    return await supervisor.request({ kind: 'record-fetch', recordType, value, ...(path !== undefined && { path }), partition, party: fetchPartyOf(origin), maxBytes, ...route }, deadlineMs, signal)
  }

  async function verifierIpfsAdd (principal: string, bytes: Uint8Array, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number): Promise<HostReplies['ipfs-add']> {
    // Recorded before the ask goes out: one that times out here can still land in the node.
    inputs.noteKept(principal)
    const { supervisor, partition, route } = await forCode(principal, origin, webContentsId)
    return await supervisor.request({ kind: 'ipfs-add', partition, bytes, ...route }, deadlineMs, signal)
  }

  async function verifierIpfsImport (principal: string, car: Uint8Array, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number): Promise<HostReplies['ipfs-import']> {
    inputs.noteKept(principal)
    const { supervisor, partition, route } = await forCode(principal, origin, webContentsId)
    return await supervisor.request({ kind: 'ipfs-import', partition, bytes: car, ...route }, deadlineMs, signal)
  }

  async function verifierIpfsPin (principal: string, cid: string, unpin: boolean, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number): Promise<HostReplies['ipfs-pin']> {
    if (!unpin) inputs.noteKept(principal)
    const { supervisor, partition, route } = await forCode(principal, origin, webContentsId)
    return await supervisor.request({ kind: 'ipfs-pin', cid, partition, ...(unpin && { unpin }), deadlineMs, ...route }, deadlineMs, signal)
  }

  async function verifierIpfsPublish (principal: string, publish: IpfsPageOp, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number): Promise<HostReplies['ipfs-publish']> {
    // The type leaves out what is main's alone; this is the same rule for a caller that was cast, since a key is deleted only by a Delete.
    if (!PAGE_OPS.has(publish.op)) throw new Error('that operation is not one a page can ask')
    // A step up in a path is no name: a key made under either could not be removed by its label.
    if (publish.op === 'key-create' && (publish.label === '.' || publish.label === '..')) throw new Error('that label cannot name a key')
    // An announce or a key is kept in the node under the principal's partition, so a Delete of the site reaches it as it reaches a pin.
    if (publish.op === 'provide' || publish.op === 'key-create') inputs.noteKept(principal)
    if (publish.op === 'provide') inputs.noteAnnounced?.(principal)
    // Before the ask goes out, and the ask is not sent when this throws: a key that a Delete could not find again is never made, nor a name kept that it could not let go of.
    if (publish.op === 'key-create' || (publish.op === 'name-put' && publish.every !== undefined)) inputs.noteKeyed?.(principal)
    const { supervisor, partition, keys, route } = await forCode(principal, origin, webContentsId)
    return await supervisor.request({ kind: 'ipfs-publish', partition, keys, publish, deadlineMs, ...route }, deadlineMs, signal)
  }

  async function verifierIpfsPublishing (deadlineMs: number, signal?: AbortSignal): Promise<IpfsPublishing | undefined> {
    try {
      const supervisor = inputs.supervisor()
      if (supervisor === undefined) return undefined
      const reply = await supervisor.request({ kind: 'ipfs-publish', partition: INTERNAL_PARTITION, keys: INTERNAL_PARTITION, publish: { op: 'publishing' }, deadlineMs }, deadlineMs, signal)
      return reply.ok && reply.published.op === 'publishing' ? reply.published : undefined
    } catch {
      return undefined
    }
  }

  async function verifierIpfsPublishIn (principal: string, profile: Profile | undefined, publish: IpfsForgetOp, deadlineMs: number): Promise<HostReplies['ipfs-publish']> {
    const { supervisor, partition } = await inProfile(principal, profile)
    return await supervisor.request({ kind: 'ipfs-publish', partition, keys: codePartition(principal, 0, profile), publish, deadlineMs }, deadlineMs)
  }

  async function verifierIpfsPins (principal: string, deadlineMs: number, origin?: string, signal?: AbortSignal, webContentsId?: number): Promise<HostReplies['ipfs-pins']> {
    const { supervisor, partition, route } = await forCode(principal, origin, webContentsId)
    return await supervisor.request({ kind: 'ipfs-pins', partition, ...route }, deadlineMs, signal)
  }

  /**
   * The partition of `principal` in `profile` at the generation it holds now, named before the wait like any other, and no route: the node is on this computer. `beforeSettled` is for the
   * forgets owed at a start, made before requests are let through: the host that just said it listens answers them without the wait, which would otherwise be for them.
   */
  async function inProfile (principal: string, profile: Profile | undefined, beforeSettled = false): Promise<{ readonly supervisor: HostSupervisor, readonly partition: string }> {
    const partition = codePartition(principal, inputs.generationOf(principal, profile), profile)
    const supervisor = beforeSettled ? inputs.supervisor() : await readySupervisor()
    if (supervisor === undefined) throw new Error('the verifier has not started')
    return { supervisor, partition }
  }

  async function verifierIpfsPinsIn (principal: string, profile: Profile | undefined, deadlineMs: number, beforeSettled = false): Promise<HostReplies['ipfs-pins']> {
    const { supervisor, partition } = await inProfile(principal, profile, beforeSettled)
    return await supervisor.request({ kind: 'ipfs-pins', partition }, deadlineMs)
  }

  async function verifierIpfsUnpinIn (principal: string, profile: Profile | undefined, cid: string, deadlineMs: number, beforeSettled = false): Promise<HostReplies['ipfs-pin']> {
    const { supervisor, partition } = await inProfile(principal, profile, beforeSettled)
    return await supervisor.request({ kind: 'ipfs-pin', cid, partition, unpin: true, deadlineMs }, deadlineMs)
  }

  async function verifierSwarmForget (sites: readonly string[], deadlineMs: number): Promise<HostReplies['swarm-forget']> {
    const supervisor = inputs.supervisor()
    if (supervisor === undefined) throw new Error('the verifier has not started')
    return await supervisor.request({ kind: 'swarm-forget', sites }, deadlineMs)
  }

  async function verifierNameForget (host: string, deadlineMs: number): Promise<HostReplies['name-forget']> {
    const supervisor = inputs.supervisor()
    if (supervisor === undefined) throw new Error('the verifier has not started')
    return await supervisor.request({ kind: 'name-forget', host }, deadlineMs)
  }

  return { requestHost, verifierContentAddress, verifierEthContentCid, verifierEthRpc, verifierNameRecords, verifierNamePayTo, verifierNameOwner, verifierDnslinkValues, verifierIpfsGet, verifierIpnsGet, verifierIpnsResolve, verifierIpfsFolder, verifierIpfsStat, verifierIpfsBlock, verifierIpfsProviders, verifierIpnsRecord, verifierIpfsAdd, verifierIpfsImport, verifierIpfsPin, verifierIpfsPins, verifierIpfsPinsIn, verifierIpfsPublish, verifierIpfsPublishIn, verifierIpfsPublishing, verifierHostAwake, verifierIpfsUnpinIn, verifierSwarmGet, verifierSwarmFeedGet, verifierSwarmForget, verifierNameForget, verifierRecordFetch, askOutcome }
}
