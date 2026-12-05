// The checkpoint a light client starts from, chosen in the page. The release ships one for each network; after each sync the client reports a newer one, which the page keeps in its
// own storage; when both have aged out, one fetched from beacon servers that agree on it (`checkpoint-fetch.ts`) is kept in the same place. The newest not past its age is used.
// The rules that decide what a checkpoint is worth are the verifier's (`../../../main/verifier/checkpoint*.ts`); what is the page's own is where it asks and where it keeps.
import { CHAIN_PARAMS } from '../../../protocols/verifier-host/chain-params.js'
import type { LightClientNetwork } from '../../../protocols/verifier-host/chain-params.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { DEFAULT_ENDPOINTS, TESTNET_ENDPOINTS } from '../../../main/verifier/endpoints.js'
import { chooseCheckpoint, parseCheckpoint, parseStoredCheckpoint } from '../../../main/verifier/checkpoint.js'
import type { Checkpoint, StoredCheckpoint } from '../../../main/verifier/checkpoint.js'
import { BOOTSTRAP_SEGMENT, CheckpointFetcher, MalformedAnswer, NotFoundAnswer, fetchAgreedCheckpoint } from '../../../main/verifier/checkpoint-fetch.js'
import type { FetchOutcome } from '../../../main/verifier/checkpoint-fetch.js'
import hoodiShipped from '../../../main/verifier/hoodi-checkpoint.json'
import mainnetShipped from '../../../main/verifier/mainnet-checkpoint.json'
import sepoliaShipped from '../../../main/verifier/sepolia-checkpoint.json'

/** The networks the package reads: Gnosis Chain's client has no checkpoint in the release and is the package's later piece. */
export type EthereumNetwork = Exclude<LightClientNetwork, 'gnosis'>

/** What a network is asked of: its execution servers, its consensus server and the beacon servers that vouch for a checkpoint together. */
export interface NetworkServers {
  readonly executionRpcs: readonly string[]
  readonly consensusRpc: string
  readonly checkpointBeaconApis: readonly string[]
}

export const SERVERS: Readonly<Record<EthereumNetwork, NetworkServers>> = {
  mainnet: DEFAULT_ENDPOINTS,
  sepolia: TESTNET_ENDPOINTS.sepolia,
  hoodi: TESTNET_ENDPOINTS.hoodi
}

const SHIPPED: Readonly<Record<EthereumNetwork, Checkpoint>> = {
  mainnet: parseCheckpoint(mainnetShipped) as Checkpoint,
  sepolia: parseCheckpoint(sepoliaShipped) as Checkpoint,
  hoodi: parseCheckpoint(hoodiShipped) as Checkpoint
}

/** Where the newest checkpoint a network's client reported is kept. */
export interface CheckpointStore {
  readonly read: (network: EthereumNetwork) => StoredCheckpoint | undefined
  readonly write: (network: EthereumNetwork, checkpoint: StoredCheckpoint) => void
}

const keyOf = (network: EthereumNetwork): string => `checkpoint-${network}`

export function storedCheckpoints (storage: Pick<Storage, 'getItem' | 'setItem'>): CheckpointStore {
  return {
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

/** One request's whole time to answer; a whole attempt is cut off by `fetchAgreedCheckpoint`'s own deadline. */
const BEACON_TIMEOUT_MS = 6_000
const MAX_ANSWER_BYTES = 64 * 1024
const MAX_BOOTSTRAP_BYTES = 512 * 1024

/** A GET of a beacon server's JSON, through the page's `fetch`: a 404 is an answer, and a body too large to be what was asked for is refused. */
export function beaconJson (fetch: (url: string, init?: RequestInit) => Promise<Response>): (url: string) => Promise<unknown> {
  return async (url) => {
    const response = await fetch(url, { headers: { accept: 'application/json' }, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(BEACON_TIMEOUT_MS) })
    const shown = new URL(url).host
    if (response.status === 404) throw new NotFoundAnswer(`${shown} answered 404`)
    if (!response.ok) throw new Error(`${shown} answered ${String(response.status)}`)
    const limit = url.includes(BOOTSTRAP_SEGMENT) ? MAX_BOOTSTRAP_BYTES : MAX_ANSWER_BYTES
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > limit) throw new MalformedAnswer('the answer is larger than a header can be')
    try {
      return JSON.parse(new TextDecoder().decode(bytes)) as unknown
    } catch {
      throw new MalformedAnswer(`${shown} did not answer with JSON`)
    }
  }
}

export interface CheckpointDeps {
  readonly network: EthereumNetwork
  /** The page's `fetch`. */
  readonly fetch: (url: string, init?: RequestInit) => Promise<Response>
  readonly store: CheckpointStore
  readonly now: () => number
  /** The servers that vouch for a fetched checkpoint, read at each fetch; Orivon's for the network when absent. A consensus server of the person's is the only voice: `sole`. */
  readonly servers?: () => NetworkServers & { readonly sole?: boolean }
}

export interface Checkpoints {
  /** The root a client starts from: the newest the release and the page's storage hold that is not past its age, else one fetched from the beacon servers. Rejects when none can be had. */
  readonly start: () => Promise<string>
  /** A newer root for a client that failed to start, or undefined when the beacon servers cannot give one; a test network's client asks it at each retry (its servers bootstrap only a checkpoint finalized minutes ago). */
  readonly renew: () => Promise<string | undefined>
  /**
   * The root for a retry of a mainnet client, which begins from the one in use until the consensus server says it has no bootstrap for it (`bootstrapMissing`): then another usable checkpoint at hand,
   * else one fetched from the beacon servers, asked at most once in flight and not again within the wait after a failure. Undefined while the root in use stands, or nothing better can be had.
   */
  readonly retry: () => Promise<string | undefined>
  /** The client reported that the consensus server has no bootstrap for the root it started from: that root is not chosen again in this run. */
  readonly bootstrapMissing: () => void
  /** Keeps what a running client reported, when it is newer than what is kept. */
  readonly note: (root: string, timestamp: number) => void
}

export function checkpointsOf ({ network, fetch, store, now, servers: serversOf }: CheckpointDeps): Checkpoints {
  const chain = CHAIN_PARAMS[network]
  const get = beaconJson(fetch)
  const nowSeconds = (): number => Math.floor(now() / 1000)
  /** Roots the consensus server has no bootstrap for: none is chosen again in this run. */
  const unserved = new Set<string>()
  /** The slot of each root fetched in this run, for the fetcher's outcome. */
  const slots = new Map<string, number>()
  /** The root the running client was started from, so that a failed bootstrap is held against the checkpoint that caused it. */
  let startedFrom: string | undefined
  const choose = (): ReturnType<typeof chooseCheckpoint> => chooseCheckpoint(SHIPPED[network], store.read(network), nowSeconds(), chain.maxCheckpointAgeSeconds, unserved)
  const fetched = async (): Promise<StoredCheckpoint | undefined> => {
    const servers = serversOf?.() ?? SERVERS[network]
    const sole = 'sole' in servers && servers.sole === true
    const found = await fetchAgreedCheckpoint(get, servers.checkpointBeaconApis, servers.consensusRpc, nowSeconds(), { chain, unserved, ...(sole ? { minServers: 1 as const } : {}) })
    if (!found.ok) return undefined
    const checkpoint: StoredCheckpoint = { root: found.checkpoint.root, timestamp: found.checkpoint.timestamp, fetchedFrom: found.checkpoint.servers }
    // A fetched checkpoint replaces the one kept, newer or not: the kept one may be the very root the consensus server will not bootstrap.
    slots.set(checkpoint.root, found.checkpoint.slot)
    store.write(network, checkpoint)
    return checkpoint
  }
  /** One attempt for the fetcher: a root already given up is a failed attempt, and waits as one. */
  const attempt = async (): Promise<FetchOutcome> => {
    const found = await fetched()
    if (found === undefined) return { ok: false, problem: 'unreachable' }
    return choose().ok ? { ok: true, checkpoint: { root: found.root, slot: slots.get(found.root) ?? 0, timestamp: found.timestamp, servers: found.fetchedFrom ?? [] } } : { ok: false, problem: 'no-bootstrap' }
  }
  const fetcher = new CheckpointFetcher({ run: attempt, now })
  /** The servers the last renewal asked, so that the wait a failure left is not held against servers the person chose since. */
  let askedOf: string | undefined
  const renewed = async (): Promise<FetchOutcome> => {
    const servers = serversOf?.() ?? SERVERS[network]
    const asking = JSON.stringify([servers.consensusRpc, servers.checkpointBeaconApis])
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
    renew: async () => (await fetched())?.root,
    bootstrapMissing: () => {
      if (startedFrom !== undefined) unserved.add(startedFrom)
    },
    retry: async () => {
      if (startedFrom === undefined || !unserved.has(startedFrom)) return undefined
      const atHand = choose()
      if (atHand.ok) return (startedFrom = atHand.checkpoint.root)
      const outcome = await renewed()
      const chosen = outcome.ok ? choose() : undefined
      return chosen?.ok === true ? (startedFrom = chosen.checkpoint.root) : undefined
    },
    start: async () => {
      // A test network's servers bootstrap only a checkpoint finalized minutes ago, so a fresh one is asked for first and the release's stands when it cannot be had.
      if (network !== 'mainnet') {
        const fresh = await fetched()
        if (fresh !== undefined) return fresh.root
      }
      const choice = choose()
      if (choice.ok) return (startedFrom = choice.checkpoint.root)
      // The beacon servers are asked through the fetcher: once at a time and not again within the wait after a failure, however often a page asks.
      const outcome = network === 'mainnet' ? await renewed() : undefined
      const fresh = outcome?.ok === true ? choose() : undefined
      if (fresh?.ok === true) return (startedFrom = fresh.checkpoint.root)
      throw new ResolutionError('unavailable', choice.problem === 'clock-behind' ? "this computer's clock is behind the chain's checkpoint" : `no recent ${chain.name} checkpoint could be had`)
    }
  }
}
