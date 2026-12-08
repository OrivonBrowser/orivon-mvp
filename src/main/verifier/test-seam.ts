// Test builds only: the end-to-end suite's `.eth` fixture names
// and DNS-over-HTTPS endpoints, read from the environment. Gated on the
// same compiled-in flag as the developer grant (../dev/dev-grant.ts), so an
// ordinary build carries none of it; scripts/guards/dev-grant-absent.mjs
// proves that by looking for __orivonDevEthFixtures in the output.

import { parseStandardCode } from '../../broker/policy/standard-code.js'
import { ETH_NETWORKS } from '../../protocols/verifier-host/protocol.js'
import type { EthNetwork, EthRpcReply, FetchRoute } from '../../protocols/verifier-host/protocol.js'
import type { LoadSteps } from '../../protocols/resolution/progress.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

// `var`, not `let`/`const`: TypeScript requires it for a `declare global` augmentation.
declare global {
  var __orivonDevEthFixtures: { readonly fixtures: EthFixtures, listening: boolean, start?: () => void, idle?: () => void, ethRpc?: EthRpcAsker, nodeBroadcast?: NodeBroadcast, loadProgress?: LoadProgressTeller, holdServed?: (hold: boolean) => void } | undefined
}

/** A transaction the Swarm node would send, given as hex, put through the node's chain answerer as the node's own call is: its answer is `ok`, or the failure that ended it (`denied` when the broadcast gate refused it). */
export type NodeBroadcast = (rawHex: string) => Promise<{ readonly ok: boolean, readonly failure?: string }>

/** A read of Ethereum on `network`, asked of the verifier host as a wallet would, for a suite that has no page to ask it with (a page names no network). */
export type EthRpcAsker = (network: EthNetwork, method: string, params: readonly unknown[]) => Promise<EthRpcReply>

/** What the verifier host's `load-progress` message does in main: the steps of the load of `host` in `partition` over `route`, as a host that reports them. */
export type LoadProgressTeller = (host: string, partition: string, route: FetchRoute, steps: LoadSteps) => void

/**
 * A node a suite stands in for the module code it names: the loopback JSON-RPC endpoint that answers every call of the module, and the block its answers about a contract's code
 * and storage read as proven at, for a suite that drives a lookup of a copy by its code.
 */
export interface FixtureNode {
  readonly endpoint: string
  readonly provenBlock?: number
}

/** The nodes a suite stands in, by the module code each answers: the only codes the fixture is asked for. */
export type FixtureNodes = Readonly<Record<string, FixtureNode>>

/** A fixture name's content: its contenthash, or an object of its records keyed `contenthash` and the ENS text keys. */
export type EthFixtures = Readonly<Record<string, string | Readonly<Record<string, string>>>>

export interface EthTestSeam {
  readonly fixtures: EthFixtures
  readonly dnsOverHttps: readonly string[] | undefined
  /** A fixture standing in for the IPFS node Orivon runs: IPFS is read from it, as from the real one. The wait before a block it could not give is asked for again is the IPFS reader's own, lent to its page by the test launch (`ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS`, `src/packages/ipfs/integration/test-seam.ts`). */
  readonly ipfsNode?: { readonly endpoint: string, readonly mapping?: 'mapped' | 'none' | 'not-public', readonly settleMs?: number, readonly starts?: true }
  /** Records that name a web server may name one on this computer, so a suite can serve it from a fixture. */
  readonly recordUrlsOnLoopback?: true
  /** A loopback JSON-RPC endpoint that answers a page's read of Ethereum in place of the light client, proving nothing. */
  readonly ethRpc?: string
  /** The nodes the router asks first among the rows, for the codes they list (`ORIVON_TEST_NODE_RPC`), whatever answers those codes in an ordinary build. */
  readonly nodes?: FixtureNodes
  /** The id of the registry row (`<origin>#<declaration id>`) whose turn in each group the fixture names take, as an ordinary build's shipped resolver of the group would answer them; absent, the last row of the group. */
  readonly namesInPlaceOf?: string
  /** Gnosis Chain's light client asks the real beacon servers for a checkpoint, as an ordinary build's does, so a suite can prove the fetch. */
  readonly liveTestnetCheckpoints?: true
  /** A fixture standing in for the Swarm node's storage: the node's API, the chain its wallet is read from, and the wallet's address, the first two on this computer. */
  readonly swarmStorage?: { readonly node: string, readonly rpc: string, readonly address: string }
  /** The instant Gnosis Chain's light client and the fetch of its checkpoint read as the time, in ms, so answers recorded from the chain can be replayed. */
  readonly gnosisClockMs?: number
}

/** Whether the beacon servers are asked for the checkpoint of Gnosis Chain's light client: always in an ordinary build, in a test build only when a suite opts in. */
export function asksBeaconServers (seam: EthTestSeam | undefined): boolean {
  return seam === undefined || seam.liveTestnetCheckpoints === true
}

function list (value: string | undefined): string[] | undefined {
  const items = value?.split(',').map((item) => item.trim()).filter((item) => item !== '')
  return items === undefined || items.length === 0 ? undefined : items
}

function isFixtureEntry (entry: unknown): boolean {
  return typeof entry === 'string' || (typeof entry === 'object' && entry !== null && !Array.isArray(entry) && Object.values(entry).every((v) => typeof v === 'string'))
}

const LOOPBACK_ORIGIN = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+\/?$/

/**
 * `ORIVON_TEST_ETH_RPC`: loopback origins separated by commas, each bare (mainnet's node) or `network=origin`. Only mainnet's answers a read of this host; a test network's
 * entry is the router's (`test/support/fixture-nodes-env.mjs` turns it into the node of that network's code). Throws on an entry that is not a loopback origin, names a network
 * twice, or names one that is not read.
 */
function parseEthRpc (raw: string | undefined): { readonly ethRpc?: string } {
  const named = new Map<EthNetwork, string>()
  for (const entry of raw?.split(',').map((item) => item.trim()).filter((item) => item !== '') ?? []) {
    const prefixed = /^([a-z]+)=(.*)$/.exec(entry)
    const network = prefixed?.[1] ?? 'mainnet'
    const origin = (prefixed?.[2] ?? entry).trim()
    if (!(ETH_NETWORKS as readonly string[]).includes(network)) throw new Error(`ORIVON_TEST_ETH_RPC names ${network}, which is not one of ${ETH_NETWORKS.join(', ')}`)
    if (!LOOPBACK_ORIGIN.test(origin)) throw new Error('ORIVON_TEST_ETH_RPC must be a loopback http://127.0.0.1:<port> origin, bare for mainnet or as <network>=<origin>')
    if (named.has(network as EthNetwork)) throw new Error(`ORIVON_TEST_ETH_RPC names ${network} twice`)
    named.set(network as EthNetwork, origin)
  }
  const mainnet = named.get('mainnet')
  return mainnet === undefined ? {} : { ethRpc: mainnet }
}

/**
 * `ORIVON_TEST_NODE_RPC`: a JSON object of module codes, each with the loopback origin of the node that answers it, bare or as `{ "endpoint", "provenBlock" }`. Throws on a code that is
 * not a module's (a profile is no code a provider answers), an origin that is not loopback, or a block that is not a whole number.
 */
export function parseFixtureNodes (raw: string | undefined): FixtureNodes | undefined {
  if (raw === undefined || raw.trim() === '') return undefined
  const shape = 'ORIVON_TEST_NODE_RPC must be a JSON object of a module code, such as "NAME_0_1", to "http://127.0.0.1:<port>" or to {"endpoint": "http://127.0.0.1:<port>", "provenBlock": <whole number>}'
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error(shape)
  const nodes: Record<string, FixtureNode> = {}
  for (const [code, entry] of Object.entries(parsed)) {
    const standard = parseStandardCode(code)
    if (standard === null || standard.profile !== undefined || standard.definer !== undefined) throw new Error(`ORIVON_TEST_NODE_RPC names ${code}, which is not the code of a module`)
    const fields: { readonly endpoint?: unknown, readonly provenBlock?: unknown } = typeof entry === 'object' && entry !== null && !Array.isArray(entry) ? entry : { endpoint: entry }
    const { endpoint, provenBlock } = fields
    if (typeof endpoint !== 'string' || !LOOPBACK_ORIGIN.test(endpoint)) throw new Error(shape)
    if (provenBlock !== undefined && (typeof provenBlock !== 'number' || !Number.isSafeInteger(provenBlock) || provenBlock < 0)) throw new Error(shape)
    nodes[code] = { endpoint: endpoint.replace(/\/$/, ''), ...(provenBlock !== undefined && { provenBlock }) }
  }
  return Object.keys(nodes).length === 0 ? undefined : nodes
}

/** `ORIVON_TEST_SWARM_STORAGE`: a JSON object of the node's API origin, the chain's origin (both loopback) and the wallet's address. Throws on anything else. */
function parseSwarmStorage (raw: string | undefined): EthTestSeam['swarmStorage'] {
  if (raw === undefined || raw.trim() === '') return undefined
  const parsed: unknown = JSON.parse(raw)
  const fields = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  const { node, rpc, address } = fields
  if (typeof node !== 'string' || typeof rpc !== 'string' || !LOOPBACK_ORIGIN.test(node) || !LOOPBACK_ORIGIN.test(rpc) || typeof address !== 'string' || !/^0x[0-9a-f]{40}$/.test(address)) {
    throw new Error('ORIVON_TEST_SWARM_STORAGE must be {"node": "http://127.0.0.1:<port>", "rpc": "http://127.0.0.1:<port>", "address": "0x<40 lowercase hex>"}')
  }
  return { node: node.replace(/\/$/, ''), rpc: rpc.replace(/\/$/, ''), address }
}

/** Throws on a malformed fixture map: a test naming content it cannot load must fail loudly. */
export function parseEthTestSeam (env: Readonly<Record<string, string | undefined>>): EthTestSeam | undefined {
  const raw = env['ORIVON_TEST_ETH_FIXTURES']
  if (raw === undefined) return undefined
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed) || !Object.values(parsed).every(isFixtureEntry)) {
    throw new Error('ORIVON_TEST_ETH_FIXTURES must be a JSON object of "name.eth" or "name.og": "ipfs://..." or "bzz://...", or "name.eth": { "contenthash": "ipfs://...", "content.https": "https://..." }')
  }
  const nodeEndpoint = env['ORIVON_TEST_IPFS_NODE']?.trim()
  const mappingWord = env['ORIVON_TEST_IPFS_MAPPING']
  const mapping: 'mapped' | 'none' | 'not-public' | undefined = mappingWord === 'mapped' || mappingWord === 'none' || mappingWord === 'not-public' ? mappingWord : undefined
  const settle = Number(env['ORIVON_TEST_IPFS_SETTLE_MS'])
  const ipfsNode = nodeEndpoint === undefined || nodeEndpoint === '' ? undefined : { endpoint: nodeEndpoint, ...(mapping !== undefined && { mapping: mapping }), ...(Number.isFinite(settle) && settle >= 0 && env['ORIVON_TEST_IPFS_SETTLE_MS'] !== undefined && { settleMs: settle }), ...(env['ORIVON_TEST_IPFS_STARTS'] === '1' && { starts: true as const }) }
  const rpcs = parseEthRpc(env['ORIVON_TEST_ETH_RPC'])
  const gnosisClock = Number(env['ORIVON_TEST_GNOSIS_CLOCK_MS'])
  const swarmStorage = parseSwarmStorage(env['ORIVON_TEST_SWARM_STORAGE'])
  const nodes = parseFixtureNodes(env['ORIVON_TEST_NODE_RPC'])
  return { fixtures: parsed as EthFixtures, ...(env['ORIVON_TEST_NAMES_IN_PLACE_OF'] !== undefined && env['ORIVON_TEST_NAMES_IN_PLACE_OF'] !== '' && { namesInPlaceOf: env['ORIVON_TEST_NAMES_IN_PLACE_OF'] }), ...(env['ORIVON_TEST_RECORD_URLS_ON_LOOPBACK'] === '1' && { recordUrlsOnLoopback: true as const }), dnsOverHttps: list(env['ORIVON_TEST_DOH']), ...(ipfsNode !== undefined && { ipfsNode }), ...(swarmStorage !== undefined && { swarmStorage }), ...(nodes !== undefined && { nodes }), ...(env['ORIVON_TEST_LIVE_TESTNET_CHECKPOINTS'] === '1' && { liveTestnetCheckpoints: true as const }), ...(Number.isSafeInteger(gnosisClock) && gnosisClock > 0 && { gnosisClockMs: gnosisClock }), ...rpcs }
}

/**
 * The line a test build tells when it reads the rows an integration declares for public gateways as On although the person's order has them otherwise (`effectiveLoadOrder`): a build with no stand-in for
 * the IPFS node serves IPFS from the gateways it declares, so a read the person's order would stop at (a row on Ask) goes on through them. A log that holds it shows the override. No ordinary build tells it.
 */
export const loadOrderOverrideLine = (rows: readonly string[]): string => `[test] the load order's gateways rows read as On (${rows.join(', ')}): this test build runs no IPFS node stand-in (ORIVON_TEST_IPFS_NODE)`

const toldOverrides = new Set<string>()
/** Writes `line` to the app log the first time this run tells it: the host's order is asked for at every change of the registry, and the override is the same each time. */
export function tellOverrideOnce (line: string): void {
  if (toldOverrides.has(line)) return
  toldOverrides.add(line)
  console.warn(line)
}

export function ethTestSeam (): EthTestSeam | undefined {
  if (!SEAM_ENABLED) return undefined
  const seam = parseEthTestSeam(process.env)
  if (seam !== undefined) globalThis.__orivonDevEthFixtures ??= { fixtures: seam.fixtures, listening: false }
  return seam
}

/**
 * Test builds only: lets a suite start the verifier host before it opens an address, since an ordinary launch starts it only when something needs it,
 * put it to sleep (`idle`) as ten idle minutes do, so every mount is forgotten, and ask it for a read of any network (`ethRpc`) as the wallet will,
 * since a page has no way to name a test network.
 */
export function exposeVerifierStart (start: () => void, idle: () => void, ethRpc: EthRpcAsker): void {
  if (!SEAM_ENABLED || ethTestSeam() === undefined || globalThis.__orivonDevEthFixtures === undefined) return
  globalThis.__orivonDevEthFixtures.start = start
  globalThis.__orivonDevEthFixtures.idle = idle
  globalThis.__orivonDevEthFixtures.ethRpc = ethRpc
}

/** Test builds only, and only with the storage fixture: lets a suite put a signed transaction through the gate the way the node's broadcast goes, since the fixture node has no process to send one. */
export function exposeNodeBroadcast (send: NodeBroadcast): void {
  if (!SEAM_ENABLED || ethTestSeam()?.swarmStorage === undefined || globalThis.__orivonDevEthFixtures === undefined) return
  globalThis.__orivonDevEthFixtures.nodeBroadcast = send
}

/**
 * Test builds only: lets a suite tell main the steps of a load as the verifier host would, for a state a fixture cannot hold still (a source
 * that failed while the next is tried, a question waiting), so the loading screen is read in it through the whole of main's path.
 */
export function exposeLoadProgress (tell: LoadProgressTeller): void {
  if (!SEAM_ENABLED || ethTestSeam() === undefined || globalThis.__orivonDevEthFixtures === undefined) return
  globalThis.__orivonDevEthFixtures.loadProgress = tell
}

let servedHeld = false

/**
 * Test builds only: lets a suite hold back the verifier host's word of what the shell serves (`holdServed(true)`), so a page loads in
 * the window between the shell serving an app and the host knowing it, and release it (`holdServed(false)`), which sends the word at once.
 */
export function exposeServedHold (send: () => void): void {
  if (!SEAM_ENABLED || ethTestSeam() === undefined || globalThis.__orivonDevEthFixtures === undefined) return
  globalThis.__orivonDevEthFixtures.holdServed = (hold) => {
    servedHeld = hold
    if (!hold) send()
  }
}

/** Whether a test build holds back the word of what the shell serves; never in an ordinary build. */
export function servedAnnouncementHeld (): boolean {
  return SEAM_ENABLED && servedHeld
}

/** Lets a test build's suite see when the verifier can answer, rather than guess with a delay. */
export function noteVerifierListening (listening: boolean): void {
  if (!SEAM_ENABLED || globalThis.__orivonDevEthFixtures === undefined) return
  globalThis.__orivonDevEthFixtures.listening = listening
}

/** Test builds only: how long the verifier host's start is held, so a suite can open an address before the host listens. Zero in an ordinary build. */
export function verifierStartDelayMs (): number {
  if (!SEAM_ENABLED) return 0
  const delay = Number(process.env['ORIVON_TEST_VERIFIER_START_DELAY_MS'])
  return Number.isFinite(delay) && delay > 0 ? delay : 0
}

/** The interval a suite asked for between looks at the apps open in tabs, or undefined for the ordinary one. */
export function parseUpdateWatchMs (env: Readonly<Record<string, string | undefined>>): number | undefined {
  const every = Number(env['ORIVON_TEST_UPDATE_WATCH_MS'])
  return Number.isFinite(every) && every >= 100 ? every : undefined
}

/** When the sites integrations were added from are first looked at after the start: `ordinary` in an ordinary build, never in a test build, where a spec asks for the look it wants. */
export function firstLookDelayMs (ordinary: number): number | undefined {
  return SEAM_ENABLED ? undefined : ordinary
}

/** Test builds only: how often the apps open in tabs are looked at again; undefined in an ordinary build. */
export function updateWatchMs (): number | undefined {
  return SEAM_ENABLED ? parseUpdateWatchMs(process.env) : undefined
}

export function parseBackgroundPinDelayMs (env: Readonly<Record<string, string | undefined>>): number | undefined {
  const raw = env['ORIVON_TEST_BACKGROUND_PIN_DELAY_MS']
  if (raw === undefined || raw.trim() === '') return undefined
  const delay = Number(raw)
  return Number.isFinite(delay) && delay >= 0 ? delay : undefined
}

/** Test builds only: how long after an app's tab is let in its whole bundle waits to download, so a suite can look at the page before the rest arrives; undefined in an ordinary build. */
export function backgroundPinDelayMs (): number | undefined {
  return SEAM_ENABLED ? parseBackgroundPinDelayMs(process.env) : undefined
}

/** Test builds only: how long the Web3 Score provider's files are kept before they are asked for again; undefined in an ordinary build. */
export function scoreAnswerKeptMs (): number | undefined {
  if (!SEAM_ENABLED) return undefined
  const kept = Number(process.env['ORIVON_TEST_SCORE_ANSWER_KEPT_MS'])
  return Number.isFinite(kept) && kept >= 100 ? kept : undefined
}

/**
 * How long after the browser starts the block lists of the Web3 Score providers are first asked for. An ordinary build waits 20
 * seconds, so the ask never competes with the first window. A test build asks for none unless a suite sets
 * `ORIVON_TEST_SCORE_FILTERS_DELAY_MS`, so a launch of a suite that is not about them never goes out to the official provider.
 */
export function scoreFilterStartDelayMs (): number | undefined {
  if (!SEAM_ENABLED) return 20_000
  const raw = process.env['ORIVON_TEST_SCORE_FILTERS_DELAY_MS']
  if (raw === undefined || raw.trim() === '') return undefined
  const delay = Number(raw)
  return Number.isFinite(delay) && delay >= 0 ? delay : undefined
}

/**
 * How long after the browser starts the marks of the Web3 Score providers are first asked for, as `scoreFilterStartDelayMs`
 * says for the block lists: 20 seconds in an ordinary build, and in a test build none unless a suite sets
 * `ORIVON_TEST_SCORE_MARKS_DELAY_MS`.
 */
export function scoreMarksStartDelayMs (): number | undefined {
  if (!SEAM_ENABLED) return 20_000
  const raw = process.env['ORIVON_TEST_SCORE_MARKS_DELAY_MS']
  if (raw === undefined || raw.trim() === '') return undefined
  const delay = Number(raw)
  return Number.isFinite(delay) && delay >= 0 ? delay : undefined
}

/** Test builds only: beacon servers to ask for a fresh checkpoint in place of the real ones (comma-separated origins); undefined in an ordinary build. */
export function testBeaconApis (): readonly string[] | undefined {
  return SEAM_ENABLED ? list(process.env['ORIVON_TEST_BEACON_APIS']) : undefined
}

/** Test builds only: how many days old the release's own checkpoint is taken to be, so a suite reaches the state of an old release at any date; undefined in an ordinary build. */
export function shippedCheckpointAgeDays (): number | undefined {
  if (!SEAM_ENABLED) return undefined
  const days = Number(process.env['ORIVON_TEST_SHIPPED_CHECKPOINT_AGE_DAYS'])
  return Number.isFinite(days) && days >= 0 ? days : undefined
}

/**
 * Test builds only: `regtest` while a suite runs the browser's payments on a test network of its own (`ORIVON_TEST_BITCOIN_NETWORK=regtest`), so an invoice and a refund address of that network are the
 * ones a payment takes; undefined in an ordinary build, which is on the main network.
 */
export function paymentsTestNetwork (): 'regtest' | undefined {
  return SEAM_ENABLED && process.env['ORIVON_TEST_BITCOIN_NETWORK']?.trim() === 'regtest' ? 'regtest' : undefined
}

const WHOLE_NUMBER = /^[0-9]{1,15}$/
/** The only reads of the fixture node a suite may make provable: the ones a contract's code and its implementation slot are read with. */
const PROVABLE_BY_FIXTURE: ReadonlySet<string> = new Set(['eth_getCode', 'eth_getStorageAt'])

/** `ORIVON_TEST_ETH_PROVEN_BLOCK`: a whole number of blocks, or undefined for anything else. */
export function parseProvenBlock (env: Readonly<Record<string, string | undefined>>): number | undefined {
  const raw = env['ORIVON_TEST_ETH_PROVEN_BLOCK']?.trim()
  return raw !== undefined && WHOLE_NUMBER.test(raw) ? Number(raw) : undefined
}

/** `reply` with the fixture node's answer to a read of code or of storage on mainnet marked as proven at `block`; any other reply, and any answer a light client gave, as it is. */
export function provenAt (method: string, reply: EthRpcReply, block: number): EthRpcReply {
  if (!reply.ok || reply.answeredBy.provider !== 'fixture' || reply.answeredBy.network !== undefined || !PROVABLE_BY_FIXTURE.has(method)) return reply
  return { ...reply, answeredBy: { ...reply.answeredBy, proven: true, block } }
}

/**
 * Test builds only: lets a suite read a contract's code and storage through the fixture node as the light client would prove them, so the lookup
 * of a copy by its code can be driven end to end. An ordinary build returns every reply as it came, and carries neither the variable's name nor this
 * marking (scripts/guards/dev-grant-absent.mjs looks for the name).
 */
export function fixtureProvenReply (method: string, reply: EthRpcReply): EthRpcReply {
  if (!SEAM_ENABLED) return reply
  const block = parseProvenBlock(process.env)
  return block === undefined ? reply : provenAt(method, reply, block)
}
