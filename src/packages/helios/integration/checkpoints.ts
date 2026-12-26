// The checkpoint a light client starts from, chosen in the page. The release ships one for each network; after each sync the client reports a newer one, which the page keeps in its
// own storage; when both have aged out, one fetched from beacon servers that agree on it (`checkpoint-fetch.ts`) is kept in the same place. The newest not past its age is used.
// The rules that decide what a checkpoint is worth are this folder's (`checkpoint.ts`, `checkpoint-fetch.ts`); what is the page's own is where it asks and where it keeps.
import { CHAIN_PARAMS } from './chain-params.js'
import type { LightClientNetwork } from './chain-params.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { GNOSIS_ENDPOINTS, TESTNET_ENDPOINTS, ETHEREUM_ENDPOINTS } from './endpoints.js'
import { chooseCheckpoint, parseCheckpoint, parseStoredCheckpoint } from './checkpoint.js'
import type { Checkpoint, StoredCheckpoint } from './checkpoint.js'
import { BOOTSTRAP_SEGMENT, ATTEMPT_DEADLINE_MS, CheckpointFetcher, CutShort, MalformedAnswer, NotFoundAnswer, RateLimited, fetchAgreedCheckpoint } from './checkpoint-fetch.js'
import type { BeaconGet, FetchOutcome, FetchProblem, ToldSilence } from './checkpoint-fetch.js'
import { readClocks } from './light-client/clock.js'
import type { ClockLead } from './light-client/clock.js'
import { CUT_SHORT_REASON, NoRecentCheckpoint } from './light-client/helios-errors.js'
import { BEACON_SILENCE_MS } from './light-client/pace.js'
import { DIRECT_ROUTE } from '../../../protocols/route-pace.js'
import type { RoutePace } from '../../../protocols/route-pace.js'
import { problemOf } from './light-client/rpc-failover.js'
import { outcomeOf } from './light-client/server-tally.js'
import type { ServerOutcome } from './light-client/server-tally.js'
import { UNTRUSTED_REASON, wrongDateReason } from './light-client/cert-dates.js'
import hoodiShipped from './hoodi-checkpoint.json'
import mainnetShipped from './mainnet-checkpoint.json'
import sepoliaShipped from './sepolia-checkpoint.json'

/** The networks whose clients start from a checkpoint the release ships. Gnosis Chain's has none: one would be past its age before anyone installs the release (`gnosis-checkpoints.ts`). */
export type EthereumNetwork = Exclude<LightClientNetwork, 'gnosis'>
/** Every chain a client of the package follows. */
export type HeliosNetwork = LightClientNetwork

/** What a network is asked of: its execution servers, its consensus server and the beacon servers that vouch for a checkpoint together. */
export interface NetworkServers {
  readonly executionRpcs: readonly string[]
  /** Asked before those for logs and for a transaction by its hash (`light-client/log-servers.ts`). */
  readonly logRpcs?: readonly string[]
  readonly consensusRpc: string
  readonly checkpointBeaconApis: readonly string[]
  /** Beacon servers the light client asks, in order, when `consensusRpc` gives no usable answer. */
  readonly consensusFallbackRpcs?: readonly string[]
  /** Checkpoint servers that answer a block root and nothing else (`checkpoint-fetch.ts`). */
  readonly checkpointRootApis?: readonly string[]
}

export const SERVERS: Readonly<Record<HeliosNetwork, NetworkServers>> = {
  mainnet: ETHEREUM_ENDPOINTS,
  gnosis: GNOSIS_ENDPOINTS,
  sepolia: TESTNET_ENDPOINTS.sepolia,
  hoodi: TESTNET_ENDPOINTS.hoodi
}

const SHIPPED: Readonly<Record<EthereumNetwork, Checkpoint>> = {
  mainnet: parseCheckpoint(mainnetShipped) as Checkpoint,
  sepolia: parseCheckpoint(sepoliaShipped) as Checkpoint,
  hoodi: parseCheckpoint(hoodiShipped) as Checkpoint
}

/** How long a beacon server found unreachable is held back, and one that cut an answer short is asked only for short ones: past it, one start pays for finding it so again. */
export const SILENT_BEACON_MS = 60 * 60_000
const SILENT_BEACON_KEY = 'silent-beacon'
const CUT_BEACON_KEY = 'cut-beacon'

/** Where the newest checkpoint a network's client reported is kept, and what was lately found of a beacon server. */
export interface CheckpointStore {
  readonly read: (network: EthereumNetwork) => StoredCheckpoint | undefined
  readonly write: (network: EthereumNetwork, checkpoint: StoredCheckpoint) => void
  /** Whether `server` was found unreachable within the last `SILENT_BEACON_MS`. A time after now (a clock set back) counts as none. */
  readonly beaconSilent: (server: string, now?: number) => boolean
  /** Remembers that `server` could not be reached, or forgets it. Only a server's address and the time are kept, and a storage that refuses is no error. */
  readonly saveBeaconSilent: (server: string, silent: boolean, now?: number) => void
  /** Whether `server` was found to stop part way through a long answer within the last `SILENT_BEACON_MS`. */
  readonly beaconCut: (server: string, now?: number) => boolean
  /** Remembers that it was. Nothing takes it back but time: a short answer from it says nothing of a long one. */
  readonly saveBeaconCut: (server: string, now?: number) => void
}

const keyOf = (network: EthereumNetwork): string => `checkpoint-${network}`

export function storedCheckpoints (storage: Pick<Storage, 'getItem' | 'setItem'>): CheckpointStore {
  /** What was found of a beacon server and is kept under `key`. */
  const found = (key: string): { server?: unknown, at?: unknown } | null => {
    try {
      return JSON.parse(storage.getItem(key) ?? 'null') as { server?: unknown, at?: unknown } | null
    } catch {
      return null
    }
  }
  const lately = (key: string, server: string, now: number): boolean => {
    const kept = found(key)
    return kept?.server === server && typeof kept.at === 'number' && now >= kept.at && now - kept.at < SILENT_BEACON_MS
  }
  const keep = (key: string, value: { readonly server: string, readonly at: number } | null): void => {
    try {
      storage.setItem(key, JSON.stringify(value))
    } catch {
      // A full or refused storage only costs the next start the wait.
    }
  }
  return {
    beaconSilent: (server, now = Date.now()) => lately(SILENT_BEACON_KEY, server, now),
    saveBeaconSilent: (server, isSilent, now = Date.now()) => {
      if (isSilent) keep(SILENT_BEACON_KEY, { server, at: now })
      else if (found(SILENT_BEACON_KEY)?.server === server) keep(SILENT_BEACON_KEY, null)
    },
    beaconCut: (server, now = Date.now()) => lately(CUT_BEACON_KEY, server, now),
    saveBeaconCut: (server, now = Date.now()) => { keep(CUT_BEACON_KEY, { server, at: now }) },
    read: (network) => {
      try {
        const text = storage.getItem(keyOf(network))
        return text === null ? undefined : parseStoredCheckpoint(JSON.parse(text))
      } catch {
        return undefined
      }
    },
    write: (network, checkpoint) => {
      try {
        storage.setItem(keyOf(network), JSON.stringify(checkpoint))
      } catch {
        // A full or refused storage only costs the next start a fetch.
      }
    }
  }
}

/**
 * One request's whole time to answer; a whole attempt is cut off by `fetchAgreedCheckpoint`'s own deadline. A satellite or poor mobile link, with round trips of 600 ms and lost packets,
 * spends several seconds on the name lookup, the handshakes and their retransmissions before the answer starts. A silent server does not cost this long when others agree.
 */
const BEACON_TIMEOUT_MS = 15_000
/**
 * How long an answer that has begun may send nothing more before it is given up on, whatever is left of its time: the light client's own limit. Some networks let a connection bring in
 * about 16 kB and then nothing.
 */
const BODY_SILENCE_MS = BEACON_SILENCE_MS
const MAX_ANSWER_BYTES = 64 * 1024
const MAX_BOOTSTRAP_BYTES = 512 * 1024

/** A `Retry-After` given in seconds; a date is left to the default wait. */
function retryAfterMs (header: string | null): number | undefined {
  const seconds = header === null ? Number.NaN : Number(header.trim() || Number.NaN)
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined
}

/** The body as text, at most `limit` bytes of it. Rejects with `CutShort` when it stops part way; `arriving` is told each time more of it is in. Exported for its test. */
export async function readCapped (response: Response, limit: number, arriving?: () => void, shown = 'the server', silenceMs = BODY_SILENCE_MS): Promise<string> {
  if (response.body === null) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  for (;;) {
    let timer: ReturnType<typeof setTimeout> | undefined
    const stopped = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new CutShort(`${shown} stopped part way through its answer, after ${String(size)} bytes`)) }, silenceMs) })
    const { done, value } = await Promise.race([reader.read(), stopped]).catch((error: unknown) => {
      reader.cancel().catch(() => {})
      throw error
    }).finally(() => { clearTimeout(timer) })
    if (done) return text + decoder.decode()
    arriving?.()
    size += value.byteLength
    if (size > limit) {
      reader.cancel().catch(() => {})
      throw new MalformedAnswer('the answer is larger than a header can be')
    }
    text += decoder.decode(value, { stream: true })
  }
}

/** A GET of a beacon server's JSON, through the page's `fetch`: a 404 is an answer, and a body too large to be what was asked for, or one that stops part way, is refused. `heard` is told the answer's `Date`, `arriving` each time more of its body is in. */
export function beaconJson (fetch: (url: string, init?: RequestInit) => Promise<Response>, route: () => RoutePace = () => DIRECT_ROUTE): BeaconGet {
  return async (url, heard, arriving) => {
    const sentAt = Date.now()
    // A cached answer would carry the time it was made, not the server's time now.
    const response = await fetch(url, { headers: { accept: 'application/json' }, cache: 'no-store', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(route().firstWait(BEACON_TIMEOUT_MS)) })
    const at = new URL(url)
    const serverMs = Date.parse(response.headers.get('date') ?? '')
    if (Number.isFinite(serverMs)) heard?.({ serverMs, sentAt, receivedAt: Date.now(), server: at.hostname })
    const shown = at.host
    if (response.status === 404) throw new NotFoundAnswer(`${shown} answered 404`)
    if (response.status === 429) throw new RateLimited(`${shown} answered 429`, retryAfterMs(response.headers.get('retry-after')))
    // A checkpoint server says 500 "block not found" for a slot it has no block for.
    if (response.status === 500 && url.endsWith('/root') && (await response.text()).slice(0, MAX_ANSWER_BYTES).includes('block not found')) throw new NotFoundAnswer(`${shown} has no block there`)
    if (!response.ok) throw new Error(`${shown} answered ${String(response.status)}`)
    const text = await readCapped(response, url.includes(BOOTSTRAP_SEGMENT) ? MAX_BOOTSTRAP_BYTES : MAX_ANSWER_BYTES, arriving, shown, route().wait(BODY_SILENCE_MS))
    try {
      return JSON.parse(text) as unknown
    } catch {
      throw new MalformedAnswer(`${shown} did not answer with JSON`)
    }
  }
}

/** A 404 or a body that does not read is still an answer; an error status is a refusal. */
function beaconOutcome (error: unknown): ServerOutcome {
  if (error instanceof CutShort) return 'cut'
  if (error instanceof NotFoundAnswer || error instanceof MalformedAnswer) return 'answered'
  return error instanceof Error && / answered \d+$/.test(error.message) ? 'refused' : outcomeOf(problemOf(error))
}

/** `get`, telling `heard` how each request ended by the place in `listed` of the server it asked. */
export function countedCheckpointGet (get: BeaconGet, listed: readonly string[], heard: CheckpointDeps['heard']): BeaconGet {
  return async (url, told, arriving) => {
    const place = listed.findIndex((server) => url.startsWith(`${server}/`)) + 1
    try {
      const body = await get(url, told, arriving)
      if (place > 0) heard?.(place, 'answered')
      return body
    } catch (error) {
      if (place > 0) heard?.(place, beaconOutcome(error))
      throw error
    }
  }
}

/** A wall clock that moved this far against the monotonic one was set, or the computer slept: a lead measured before says nothing now. */
const CLOCK_SET_MS = 60_000

export interface CheckpointDeps {
  /** The pace of the route the requests travel, read at each one; absent, a direct connection's. */
  readonly route?: () => RoutePace
  readonly network: EthereumNetwork
  /** The page's `fetch`. */
  readonly fetch: (url: string, init?: RequestInit) => Promise<Response>
  readonly store: CheckpointStore
  readonly now: () => number
  /** The servers that vouch for a fetched checkpoint, read at each fetch; Orivon's for the network when absent. A consensus server of the person's is the only voice: `sole`. */
  readonly servers?: () => NetworkServers & { readonly sole?: boolean }
  /** A test build's stand-ins, for Ethereum's own network only (`test-seam.ts`): the beacon servers asked in place of Orivon's, the first of them taking the consensus server's part, and how old the release's checkpoint is taken to be. */
  readonly test?: { readonly beaconApis?: readonly string[], readonly rootApis?: readonly string[], readonly shippedAgeDays?: number, readonly shippedRoot?: string }
  /** Told how each request to a checkpoint server ended, by its place in the list asked (from 1): for a bug report. */
  readonly heard?: (place: number, outcome: ServerOutcome) => void
  /** Told how far this computer's clock is behind the beacon servers', each time their headers agree on it. */
  readonly onLead?: (lead: ClockLead) => void
}

/** Where the checkpoint a client would start from comes from, and what is wrong when none can be had: what a test reads of the page (`orivonHeliosCheckpoint`), and nothing a person is shown. */
export type CheckpointReading =
  | { readonly ok: true, readonly source: 'release' | 'this-install' | 'fetched', readonly ageSeconds: number, readonly fetchedFrom?: readonly string[], readonly asked: readonly string[] }
  | { readonly ok: false, readonly problem: string, readonly ageSeconds?: number, readonly fetchProblem?: string, readonly asked: readonly string[] }

export interface Checkpoints {
  /** The root a client starts from: the newest the release and the page's storage hold that is not past its age, else one fetched from the beacon servers. Rejects when none can be had. */
  readonly start: () => Promise<string>
  /** A newer root for a client that failed to start, or undefined when the beacon servers cannot give one; a test network's client asks it at each retry (its servers bootstrap only a checkpoint finalized minutes ago). */
  readonly renew: () => Promise<string | undefined>
  /**
   * The root for a retry of a mainnet client, or for the client that replaces one which stopped following: the newest usable checkpoint at hand, less those the consensus server said it has no bootstrap
   * for (`bootstrapMissing`), else one fetched from the beacon servers, asked at most once in flight and not again within the wait after a failure. Undefined while the root the client was configured with
   * stands, or nothing better than a refused one can be had. Rejects with `NoRecentCheckpoint` when the configured root is past its age and none newer can be had.
   */
  readonly retry: () => Promise<string | undefined>
  /** The client reported that the consensus server has no bootstrap for the root it started from: that root is not chosen again in this run. */
  readonly bootstrapMissing: () => void
  /** Keeps what a running client reported, when it is newer than what is kept. */
  readonly note: (root: string, timestamp: number) => void
  /** The checkpoint at hand now and where it is from, or why none is usable, with the servers asked for a fresh one. */
  readonly reading: () => CheckpointReading
  /** The servers that gave nothing to weigh in the last fetch, by host; a server of the person's is never named by its address. */
  readonly silent?: () => readonly ToldSilence[]
  /** The computer is back online: the wait after a failed fetch ends, unless an attempt began moments ago. */
  readonly hurry?: () => void
  /** The person signed in to the system's proxy: the wait after a failed fetch ends however recent it was, since what refused it was not the servers. */
  readonly proxyAnswers?: () => void
  /** The lead the last beacon servers' time gave for this computer's clock, 0 when the clock is right or nothing was measured. */
  readonly clockLeadMs?: () => number
}

export function checkpointsOf ({ network, fetch, store, now, servers: serverChoice, route = () => DIRECT_ROUTE, test, heard, onLead }: CheckpointDeps): Checkpoints {
  const chain = CHAIN_PARAMS[network]
  const standIn = network === 'mainnet' ? test : undefined
  const serversOf = serverChoice === undefined && standIn?.beaconApis === undefined
    ? undefined
    : (): NetworkServers & { readonly sole?: boolean } => {
        const own = serverChoice?.() ?? SERVERS[network]
        const beacon = standIn?.beaconApis
        // A test's servers stand alone.
        return beacon === undefined || beacon.length === 0 ? own : { ...own, checkpointBeaconApis: beacon, consensusRpc: beacon[0] as string, consensusFallbackRpcs: [], checkpointRootApis: standIn?.rootApis ?? [] }
      }
  const shipped = (): Checkpoint => standIn?.shippedAgeDays === undefined ? SHIPPED[network] : { root: standIn.shippedRoot ?? SHIPPED[network].root, timestamp: Math.floor(now() / 1000) - Math.round(standIn.shippedAgeDays * 86_400) }
  const get = beaconJson(fetch, route)
  /** The last lead the beacon servers' time gave, and where the wall clock stood against the monotonic one then. */
  let measured: { readonly leadMs: number, readonly clock: number } | undefined
  /** Where the wall clock stood against the monotonic one when an attempt failed on a clock too far off, or on a wrong date. */
  let offAt: number | undefined
  const stood = (): number => now() - performance.now()
  /** How far this computer's clock is behind the servers', negative when ahead; forgotten when the clock has since been set, or the computer slept. */
  const leadMs = (): number => {
    if (measured !== undefined && Math.abs(stood() - measured.clock) > CLOCK_SET_MS) measured = undefined
    return measured?.leadMs ?? 0
  }
  /** The time a checkpoint's age is judged by: this computer's, corrected by the lead measured from the beacon servers. */
  const nowSeconds = (): number => Math.floor((now() + leadMs()) / 1000)
  /** Roots the consensus server has no bootstrap for: none is chosen again in this run. */
  const unserved = new Set<string>()
  /** The slot of each root fetched in this run, for the fetcher's outcome. */
  const slots = new Map<string, number>()
  /** The root the running client was started from, so that a failed bootstrap is held against the checkpoint that caused it. */
  let startedFrom: string | undefined
  /** The checkpoint `start` last answered, which is the running client's configured one. */
  let configured: Checkpoint | undefined
  const choose = (): ReturnType<typeof chooseCheckpoint> => chooseCheckpoint(shipped(), store.read(network), nowSeconds(), chain.maxCheckpointAgeSeconds, unserved)
  const begins = (checkpoint: Checkpoint): string => {
    configured = checkpoint
    return (startedFrom = checkpoint.root)
  }
  /** What tells the client to begin from the root in use: nothing when that is the configured one. */
  const inUse = (): string | undefined => startedFrom === configured?.root ? undefined : startedFrom
  /** One ask of the beacon servers: the checkpoint they agreed on, kept; or what they said was wrong. */
  const asked = async (): Promise<{ readonly checkpoint: StoredCheckpoint } | { readonly problem: FetchProblem }> => {
    const servers = serversOf?.() ?? SERVERS[network]
    const sole = 'sole' in servers && servers.sole === true
    const rootOnly = servers.checkpointRootApis ?? []
    const listed = [...servers.checkpointBeaconApis, ...rootOnly]
    // Of Orivon's own consensus server only: a person's is alone, and there is nothing to ask ahead of it.
    const remembered = network === 'mainnet' && standIn?.beaconApis === undefined && servers.consensusRpc === SERVERS.mainnet.consensusRpc
    const found = await fetchAgreedCheckpoint(countedCheckpointGet(get, listed, heard), servers.checkpointBeaconApis, servers.consensusRpc, Math.floor(now() / 1000), {
      chain,
      unserved,
      deadlineMs: route().firstWait(ATTEMPT_DEADLINE_MS),
      rootOnly,
      laggards: new Set(remembered && (store.beaconSilent(servers.consensusRpc) || store.beaconCut(servers.consensusRpc)) ? [servers.consensusRpc] : []),
      bootstrapFallbacks: servers.consensusFallbackRpcs ?? [],
      // The light client's other servers, asked the time when a lead past a day needs a third operator.
      otherClocks: async (beacons) => {
        const already = new Set(beacons.map((url) => new URL(url).origin))
        const others = [servers.consensusRpc, ...servers.executionRpcs].filter((url) => !already.has(new URL(url).origin))
        return others.length === 0 ? { readings: [], asked: 0 } : await readClocks(others, async (url, init) => await fetch(url, { ...init, cache: 'no-store', redirect: 'error', credentials: 'omit' }))
      },
      onLead: (lead) => {
        measured = { leadMs: lead.ms, clock: stood() }
        onLead?.(lead)
      },
      ...(sole ? { minServers: 1 as const } : {})
    })
    lastSilent = (found.silent ?? []).map(({ server, problem }) => ({ name: sole && server === servers.consensusRpc ? 'your beacon server' : new URL(server).hostname, problem }))
    if (!found.ok) {
      if (found.problem === 'clock-off' || found.problem === 'wrong-date') offAt = stood()
      return { problem: found.problem }
    }
    if (remembered) {
      if (found.silent?.some(({ server, problem }) => server === servers.consensusRpc && problem === 'cut-short') === true) store.saveBeaconCut(servers.consensusRpc)
      if (found.checkpoint.servers.includes(servers.consensusRpc)) store.saveBeaconSilent(servers.consensusRpc, false)
      else if (found.silent?.some(({ server, problem }) => server === servers.consensusRpc && problem === 'unreachable') === true) store.saveBeaconSilent(servers.consensusRpc, true)
    }
    // A server of the person's may hold a key in its address, so it is never kept.
    const fetchedFrom = sole ? [] : found.checkpoint.servers
    const checkpoint: StoredCheckpoint = { root: found.checkpoint.root, timestamp: found.checkpoint.timestamp, ...(fetchedFrom.length === 0 ? {} : { fetchedFrom }) }
    // A fetched checkpoint replaces the one kept, newer or not: the kept one may be the very root the consensus server will not bootstrap.
    slots.set(checkpoint.root, found.checkpoint.slot)
    store.write(network, checkpoint)
    return { checkpoint }
  }
  const fetched = async (): Promise<StoredCheckpoint | undefined> => {
    const answer = await asked()
    return 'checkpoint' in answer ? answer.checkpoint : undefined
  }
  /** One attempt for the fetcher: a root already given up is a failed attempt, and waits as one. */
  const attempt = async (): Promise<FetchOutcome> => {
    const answer = await asked()
    if (!('checkpoint' in answer)) return { ok: false, problem: answer.problem }
    const found = answer.checkpoint
    return choose().ok ? { ok: true, checkpoint: { root: found.root, slot: slots.get(found.root) ?? 0, timestamp: found.timestamp, servers: found.fetchedFrom ?? [] } } : { ok: false, problem: 'no-bootstrap' }
  }
  let lastSilent: readonly ToldSilence[] = []
  const fetcher = new CheckpointFetcher({ run: attempt, now })
  /** A failure that said the clock is too far off says nothing once the clock has been set: it is forgotten, with its wait. */
  const forgetSetClock = (): void => {
    if (offAt === undefined || Math.abs(stood() - offAt) <= CLOCK_SET_MS) return
    offAt = undefined
    const problem = fetcher.lastProblem()
    if (problem === 'clock-off' || problem === 'wrong-date') fetcher.reset()
  }
  /** The servers the last renewal asked, so that the wait a failure left is not held against servers the person chose since. */
  let askedOf: string | undefined
  const renewed = async (): Promise<FetchOutcome> => {
    const servers = serversOf?.() ?? SERVERS[network]
    // The execution servers count too: they are asked the time when the beacon servers alone cannot settle a clock days off (`otherClocks`).
    const asking = JSON.stringify([servers.consensusRpc, servers.checkpointBeaconApis, servers.executionRpcs])
    if (askedOf !== undefined && askedOf !== asking) fetcher.reset()
    askedOf = asking
    return await fetcher.renew()
  }
  const note = (root: string, timestamp: number): void => {
    const kept = store.read(network)
    if (kept === undefined || timestamp > kept.timestamp) store.write(network, { root, timestamp })
  }
  return {
    note,
    silent: () => lastSilent,
    hurry: () => { fetcher.hurry() },
    proxyAnswers: () => { fetcher.reset() },
    clockLeadMs: () => leadMs(),
    reading: () => {
      forgetSetClock()
      const asking = serversOf?.() ?? SERVERS[network]
      const servers = [...asking.checkpointBeaconApis, ...(asking.checkpointRootApis ?? [])]
      const choice = choose()
      if (choice.ok) return { ok: true, source: choice.source, ageSeconds: choice.ageSeconds, ...(choice.fetchedFrom === undefined ? {} : { fetchedFrom: choice.fetchedFrom }), asked: servers }
      const fetchProblem = fetcher.lastProblem()
      return { ok: false, problem: choice.problem, ...('ageSeconds' in choice ? { ageSeconds: choice.ageSeconds } : {}), ...(fetchProblem === undefined ? {} : { fetchProblem }), asked: servers }
    },
    renew: async () => (await fetched())?.root,
    bootstrapMissing: () => {
      if (startedFrom !== undefined) unserved.add(startedFrom)
    },
    retry: async () => {
      if (startedFrom === undefined) return undefined
      // The newest at hand, which a client that ran for days has moved on from the one it was configured with (`note`).
      const atHand = choose()
      if (atHand.ok) {
        startedFrom = atHand.checkpoint.root
        return inUse()
      }
      // A clock behind every checkpoint says nothing of their age: the one in use stands unless it is refused.
      if (atHand.problem === 'clock-behind' && !unserved.has(startedFrom)) return inUse()
      const outcome = await renewed()
      const chosen = outcome.ok ? choose() : undefined
      if (chosen?.ok === true) return (startedFrom = chosen.checkpoint.root)
      // The client falls back to the root it was configured with, which must not be started from once it is past its age, refused or not.
      if (configured !== undefined && nowSeconds() - configured.timestamp > chain.maxCheckpointAgeSeconds) throw new NoRecentCheckpoint(chain.name)
      return undefined
    },
    start: async () => {
      forgetSetClock()
      // A test network's servers bootstrap only a checkpoint finalized minutes ago, so a fresh one is asked for first and the release's stands when it cannot be had.
      if (network !== 'mainnet') {
        const fresh = await fetched()
        if (fresh !== undefined) return fresh.root
      }
      const choice = choose()
      if (choice.ok) return begins(choice.checkpoint)
      // The beacon servers are asked through the fetcher: once at a time and not again within the wait after a failure, however often a page asks.
      const outcome = network === 'mainnet' ? await renewed() : undefined
      const fresh = outcome?.ok === true ? choose() : undefined
      if (fresh?.ok === true) return begins(fresh.checkpoint)
      if (fetcher.lastProblem() === 'wrong-date') throw new ResolutionError('unavailable', wrongDateReason(new Date(now())))
      if (fetcher.lastProblem() === 'certificate-refused') throw new ResolutionError('unavailable', UNTRUSTED_REASON)
      if (fetcher.lastProblem() === 'cut-short') throw new ResolutionError('unavailable', CUT_SHORT_REASON)
      const off = fetcher.lastProblem() === 'clock-off'
      throw new ResolutionError('unavailable', off ? "this computer's clock is too far off the servers' for a checkpoint to be dated: set the date and time in the system's settings" : choice.problem === 'clock-behind' ? "this computer's clock is behind the chain's checkpoint" : `no recent ${chain.name} checkpoint could be had`)
    }
  }
}
