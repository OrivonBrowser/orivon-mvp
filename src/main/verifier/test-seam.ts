// Test builds only: the end-to-end suite's `.eth` fixture names, gateways
// and DNS-over-HTTPS endpoints, read from the environment. Gated on the
// same compiled-in flag as the developer grant (../dev/dev-grant.ts), so an
// ordinary build carries none of it; scripts/check-dev-grant-absent.mjs
// proves that by looking for __orivonDevEthFixtures in the output.

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

// `var`, not `let`/`const`: TypeScript requires it for a `declare global` augmentation.
declare global {
  var __orivonDevEthFixtures: { readonly fixtures: EthFixtures, listening: boolean, start?: () => void, idle?: () => void } | undefined
}

/** A fixture name's content: its contenthash, or an object of its records keyed `contenthash` and the ENS text keys. */
export type EthFixtures = Readonly<Record<string, string | Readonly<Record<string, string>>>>

export interface EthTestSeam {
  readonly fixtures: EthFixtures
  readonly gateways: readonly string[] | undefined
  readonly swarmEndpoints: readonly string[] | undefined
  readonly dnsOverHttps: readonly string[] | undefined
  /** A fixture standing in for the IPFS node Orivon runs: IPFS is read from it, as from the real one, and `retryWaitMs` replaces the wait before a block it could not give is asked for again. */
  readonly ipfsNode?: { readonly endpoint: string, readonly retryWaitMs?: number }
  /** Records that name a web server may name one on this computer, so a suite can serve it from a fixture. */
  readonly recordUrlsOnLoopback?: true
  /** A loopback JSON-RPC endpoint that answers a page's read of Ethereum in place of the light client, proving nothing. */
  readonly ethRpc?: string
}

function list (value: string | undefined): string[] | undefined {
  const items = value?.split(',').map((item) => item.trim()).filter((item) => item !== '')
  return items === undefined || items.length === 0 ? undefined : items
}

function isFixtureEntry (entry: unknown): boolean {
  return typeof entry === 'string' || (typeof entry === 'object' && entry !== null && !Array.isArray(entry) && Object.values(entry).every((v) => typeof v === 'string'))
}

/** Throws on a malformed fixture map: a test naming content it cannot load must fail loudly. */
export function parseEthTestSeam (env: Readonly<Record<string, string | undefined>>): EthTestSeam | undefined {
  const raw = env['ORIVON_TEST_ETH_FIXTURES']
  if (raw === undefined) return undefined
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed) || !Object.values(parsed).every(isFixtureEntry)) {
    throw new Error('ORIVON_TEST_ETH_FIXTURES must be a JSON object of "name.eth": "ipfs://..." or "bzz://...", or "name.eth": { "contenthash": "ipfs://...", "content.https": "https://..." }')
  }
  const nodeEndpoint = env['ORIVON_TEST_IPFS_NODE']?.trim()
  const retryWait = Number(env['ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS'])
  const ipfsNode = nodeEndpoint === undefined || nodeEndpoint === '' ? undefined : { endpoint: nodeEndpoint, ...(Number.isFinite(retryWait) && retryWait > 0 && { retryWaitMs: retryWait }) }
  const ethRpc = env['ORIVON_TEST_ETH_RPC']?.trim()
  if (ethRpc !== undefined && ethRpc !== '' && !/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+\/?$/.test(ethRpc)) throw new Error('ORIVON_TEST_ETH_RPC must be a loopback http://127.0.0.1:<port> origin')
  return { fixtures: parsed as EthFixtures, ...(env['ORIVON_TEST_RECORD_URLS_ON_LOOPBACK'] === '1' && { recordUrlsOnLoopback: true as const }), gateways: list(env['ORIVON_TEST_IPFS_GATEWAYS']), swarmEndpoints: list(env['ORIVON_TEST_SWARM_ENDPOINTS']), dnsOverHttps: list(env['ORIVON_TEST_DOH']), ...(ipfsNode !== undefined && { ipfsNode }), ...(ethRpc !== undefined && ethRpc !== '' && { ethRpc }) }
}

export function ethTestSeam (): EthTestSeam | undefined {
  if (!SEAM_ENABLED) return undefined
  const seam = parseEthTestSeam(process.env)
  if (seam !== undefined) globalThis.__orivonDevEthFixtures ??= { fixtures: seam.fixtures, listening: false }
  return seam
}

/** Test builds only: lets a suite start the verifier host before it opens an address, since an ordinary launch starts it only when something needs it, and put it to sleep (`idle`) as ten idle minutes do, so every mount is forgotten. */
export function exposeVerifierStart (start: () => void, idle: () => void): void {
  if (!SEAM_ENABLED || ethTestSeam() === undefined || globalThis.__orivonDevEthFixtures === undefined) return
  globalThis.__orivonDevEthFixtures.start = start
  globalThis.__orivonDevEthFixtures.idle = idle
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

/** Test builds only: the Esplora servers the Bitcoin node asks in place of mempool.space and blockstream.info (`ORIVON_TEST_ESPLORA_URL`, comma separated, each a loopback http origin). */
export function esploraTestUrls (): readonly string[] | undefined {
  if (!SEAM_ENABLED) return undefined
  const urls = list(process.env['ORIVON_TEST_ESPLORA_URL'])
  if (urls === undefined) return undefined
  if (!urls.every((url) => /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(url))) throw new Error('ORIVON_TEST_ESPLORA_URL must be loopback http://127.0.0.1:<port> origins, comma separated')
  return urls
}

/** Test builds only: the THORNode origin the THORChain node asks in place of thornode.ninerealms.com (`ORIVON_TEST_THORNODE_URL`, a loopback http origin). */
export function thornodeTestUrl (): string | undefined {
  if (!SEAM_ENABLED) return undefined
  const url = process.env['ORIVON_TEST_THORNODE_URL']?.trim()
  if (url === undefined || url === '') return undefined
  if (!/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(url)) throw new Error('ORIVON_TEST_THORNODE_URL must be a loopback http://127.0.0.1:<port> origin')
  return url
}
