/**
 * Reads the current finalized beacon checkpoint from independent beacon APIs
 * and checkpoint servers, refuses unless every one answers and they agree, and prints it as the checkpoint a
 * release ships (src/packages/helios/integration/mainnet-checkpoint.json). The checkpoint is
 * the block at the first slot of the newest finalized epoch that the light
 * client's consensus server (publicnode, or the one --consensus names) will
 * bootstrap from. With --write it also writes that file, for the owner to
 * review and commit. The release checklist runs it before tagging.
 *
 * `--network sepolia` or `--network hoodi` does the same for a test network's checkpoint
 * (src/packages/helios/integration/sepolia-checkpoint.json, hoodi-checkpoint.json), which the release ships the same way; mainnet is the default.
 *
 * Usage: node scripts/data/refresh-eth-checkpoint.mjs [--network <mainnet|sepolia|hoodi>] [--write] [--consensus <url>] [--root-api <url> ...] [beacon-api-url ...]
 */
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { isInvokedDirectly } from '../lib/cli.mjs'

/** The server the light client bootstraps from (`ETHEREUM_ENDPOINTS.consensusRpc` in the Helios package). */
export const DEFAULT_CONSENSUS_RPC = 'https://ethereum-beacon-api.publicnode.com'
export const DEFAULT_BEACON_APIS = [
  DEFAULT_CONSENSUS_RPC,
  'https://lodestar-mainnet.chainsafe.io'
]
/** Checkpoint servers: they answer a block root and nothing else. */
export const DEFAULT_ROOT_APIS = ['https://mainnet-checkpoint-sync.stakely.io']

/**
 * What differs between the networks: the time of the first slot, the beacon API the light client bootstraps from, the second API that vouches for the
 * block, the checkpoint servers that vouch for its root, and the file the release ships. A test network's servers are `TESTNET_ENDPOINTS` in src/packages/helios/integration/endpoints.ts, which a test compares with these.
 */
export const NETWORKS = {
  mainnet: { genesis: 1_606_824_023, consensus: DEFAULT_CONSENSUS_RPC, apis: DEFAULT_BEACON_APIS, rootApis: DEFAULT_ROOT_APIS, file: 'mainnet-checkpoint.json' },
  sepolia: { genesis: 1_655_733_600, consensus: 'https://lodestar-sepolia.chainsafe.io', apis: ['https://lodestar-sepolia.chainsafe.io', 'https://ethereum-sepolia-beacon-api.publicnode.com'], rootApis: [], file: 'sepolia-checkpoint.json' },
  hoodi: { genesis: 1_742_213_400, consensus: 'https://ethereum-hoodi-beacon-api.publicnode.com', apis: ['https://ethereum-hoodi-beacon-api.publicnode.com', 'https://lodestar-hoodi.chainsafe.io'], rootApis: [], file: 'hoodi-checkpoint.json' }
}

const SLOTS_PER_EPOCH = 32
const MAX_EPOCHS_BACK = 8
const SECONDS_PER_SLOT = 12
const BLOCK_ROOT = /^0x[0-9a-f]{64}$/

/** A server answered 404: it has nothing at that path. */
export class NotFoundAnswer extends Error {}

/**
 * @param {(url: string) => Promise<unknown>} fetchJson
 * @param {string} api
 * @param {number} slot
 * @param {boolean} rootOnly the server is a checkpoint server: it has no headers, and writes a root without `0x`
 * @returns {Promise<string | undefined>} the block root at the slot, undefined when the server has no block there
 */
async function rootAt (fetchJson, api, slot, rootOnly) {
  try {
    const body = /** @type {any} */ (await fetchJson(`${api}/eth/v1/beacon/${rootOnly ? 'blocks' : 'headers'}/${String(slot)}${rootOnly ? '/root' : ''}`))
    const raw = body?.data?.root
    const root = rootOnly && typeof raw === 'string' && !raw.startsWith('0x') ? `0x${raw}` : raw
    const otherSlot = !rootOnly && body?.data?.header?.message?.slot !== String(slot)
    if (typeof root !== 'string' || !BLOCK_ROOT.test(root) || otherSlot || body.execution_optimistic === true || body.data.canonical === false) throw new Error(`${api} returned no block root for slot ${String(slot)}`)
    return root
  } catch (error) {
    if (error instanceof NotFoundAnswer) return undefined
    throw error
  }
}

/**
 * The twin of `fetchAgreedCheckpoint` in src/packages/helios/integration/checkpoint-fetch.ts, which the browser runs when a
 * checkpoint has aged out or cannot be bootstrapped from: a script cannot import that TypeScript, so the rule is written
 * twice and scripts/data/tests/refresh-eth-checkpoint.test.ts runs the same answers through both. A release is cut by a
 * person who can run it again, so this one is stricter than the browser's: every server must answer. Every beacon API
 * must name the same finalized root and slot, and the checkpoint is the block at the first slot of the newest finalized
 * epoch (looking back at most eight epochs) for which the consensus API answers a bootstrap whose header is at that
 * slot; every other server must name the same root at that slot. Only the consensus API is asked for the bootstrap:
 * it is the one the light client bootstraps from, and the others vouch for the root.
 * @param {(url: string) => Promise<unknown>} fetchJson throws NotFoundAnswer on a 404
 * @param {string[]} apis
 * @param {string} [consensusRpc] the server whose bootstrap is required; named, never taken from the list's order
 * @param {string[]} [rootApis] checkpoint servers
 * @param {number} [genesisSeconds] the time of the network's first slot, which a slot's time is counted from
 * @returns {Promise<{ root: string, slot: number, timestamp: number, agreedBy: string[] }>}
 */
export async function agreedCheckpoint (fetchJson, apis, consensusRpc = DEFAULT_CONSENSUS_RPC, rootApis = [], genesisSeconds = NETWORKS.mainnet.genesis) {
  const distinct = [...new Set(apis)]
  const roots = [...new Set(rootApis)]
  if (distinct.length === 0 || distinct.length + roots.length < 2) throw new Error('need at least two independent beacon APIs')
  const answers = await Promise.all(distinct.map(async (api) => {
    const body = /** @type {any} */ (await fetchJson(`${api}/eth/v1/beacon/headers/finalized`))
    const root = body?.data?.root
    const rawSlot = body?.data?.header?.message?.slot
    const slot = typeof rawSlot === 'string' && /^\d{1,12}$/.test(rawSlot) ? Number(rawSlot) : NaN
    if (typeof root !== 'string' || !BLOCK_ROOT.test(root) || !Number.isSafeInteger(slot) || slot <= 0) throw new Error(`${api} returned no finalized checkpoint`)
    if (body.execution_optimistic === true || body.data.canonical === false) throw new Error(`${api} returned a header that is not finalized`)
    return { api, root, slot, finalized: typeof body.finalized === 'boolean' ? body.finalized : undefined }
  }))
  const [first] = answers
  // Finality moves every few minutes, so two honest APIs can briefly differ. Never pick one.
  if (answers.some((a) => a.root !== first.root || a.slot !== first.slot)) {
    throw new Error(`beacon APIs disagree: ${answers.map((a) => `${a.api} slot ${a.slot} ${a.root}`).join('; ')}. Run again in a minute.`)
  }
  // Lodestar sets `finalized` false on the block it names as finalized: that flag counts against an answer only when no other API sets it true.
  const flags = answers.map((a) => a.finalized)
  if (flags.includes(false) && !flags.includes(true)) throw new Error(`${distinct.join(' and ')} returned a header that is not finalized`)
  const ordered = [consensusRpc, ...distinct.filter((api) => api !== consensusRpc), ...roots]
  const newestEpochStart = first.slot - first.slot % SLOTS_PER_EPOCH
  for (let back = 0; back < MAX_EPOCHS_BACK; back++) {
    const slot = newestEpochStart - back * SLOTS_PER_EPOCH
    if (slot <= 0) break
    const root = await rootAt(fetchJson, consensusRpc, slot, false)
    if (root === undefined) continue
    let served
    try {
      const bootstrap = /** @type {any} */ (await fetchJson(`${consensusRpc}/eth/v1/beacon/light_client/bootstrap/${root}`))
      const rawSlot = bootstrap?.data?.header?.beacon?.slot
      if (typeof rawSlot !== 'string' || !/^\d{1,12}$/.test(rawSlot)) throw new Error(`${consensusRpc} returned a bootstrap with no slot`)
      served = Number(rawSlot)
    } catch (error) {
      if (error instanceof NotFoundAnswer) continue
      throw error
    }
    if (served !== slot) continue
    const others = await Promise.all(ordered.slice(1).map(async (api) => ({ api, root: await rootAt(fetchJson, api, slot, roots.includes(api)) })))
    if (others.some((o) => o.root !== root)) {
      throw new Error(`beacon APIs disagree on the block at slot ${String(slot)}: ${[`${consensusRpc} ${root}`, ...others.map((o) => `${o.api} ${o.root ?? 'no block'}`)].join('; ')}. Run again in a minute.`)
    }
    return { root, slot, timestamp: genesisSeconds + slot * SECONDS_PER_SLOT, agreedBy: ordered }
  }
  throw new Error(`${consensusRpc} serves a bootstrap for none of the ${String(MAX_EPOCHS_BACK)} newest finalized epochs' first blocks`)
}

/** @param {string} url */
async function fetchJson (url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { accept: 'application/json' } })
  if (response.status === 404) throw new NotFoundAnswer(`${url} answered 404`)
  if (response.status === 500 && url.endsWith('/root') && (await response.text()).includes('block not found')) throw new NotFoundAnswer(`${url} has no block there`)
  if (!response.ok) throw new Error(`${url} answered ${String(response.status)}`)
  return await response.json()
}

if (isInvokedDirectly(import.meta.url)) {
  const args = process.argv.slice(2)
  const write = args.includes('--write')
  /** The value of a flag that takes one, or undefined when it is not given; ends the run when the value is missing. */
  const valueOf = (flag, what) => {
    const at = args.indexOf(flag)
    if (at < 0) return { at, value: undefined }
    const value = args[at + 1]
    if (value === undefined || value.startsWith('--')) {
      console.error(`${flag} needs ${what}`)
      process.exit(1)
    }
    return { at, value }
  }
  const network = valueOf('--network', 'a network: mainnet, sepolia or hoodi')
  const chosen = network.value ?? 'mainnet'
  if (!Object.hasOwn(NETWORKS, chosen)) {
    console.error(`--network ${chosen} is not one of mainnet, sepolia and hoodi`)
    process.exit(1)
  }
  const settings = NETWORKS[/** @type {keyof typeof NETWORKS} */ (chosen)]
  const consensus = valueOf('--consensus', 'the URL of the beacon API the light client bootstraps from')
  const flagged = new Set([network, consensus].filter(({ at }) => at >= 0).flatMap(({ at }) => [at, at + 1]))
  const rootApis = []
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== '--root-api') continue
    const url = args[i + 1]
    if (url === undefined || url.startsWith('--')) {
      console.error('--root-api needs the URL of a checkpoint server')
      process.exit(1)
    }
    flagged.add(i).add(i + 1)
    rootApis.push(url)
  }
  const apis = args.filter((a, i) => a !== '--write' && !flagged.has(i))
  try {
    const named = apis.length > 0 || rootApis.length > 0
    const checkpoint = await agreedCheckpoint(fetchJson, named ? apis : settings.apis, consensus.value ?? settings.consensus, named ? rootApis : settings.rootApis, settings.genesis)
    const json = JSON.stringify({ root: checkpoint.root, slot: checkpoint.slot, timestamp: checkpoint.timestamp }, null, 2) + '\n'
    process.stdout.write(json)
    console.error(`Agreed by ${checkpoint.agreedBy.join(', ')}; slot time ${new Date(checkpoint.timestamp * 1000).toISOString()}.`)
    if (write) {
      const output = fileURLToPath(new URL(`../../src/packages/helios/integration/${settings.file}`, import.meta.url))
      writeFileSync(output, json)
      console.error(`Wrote ${output}. Review and commit it.`)
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
