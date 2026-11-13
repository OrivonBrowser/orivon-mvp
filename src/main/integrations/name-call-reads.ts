// What the person's node says about each contract a name resolver declares, read the way an install can use it: only an answer the light
// client proved counts, and every read that did not come back in time is left out, which `checkCode` reads as unread and never as a match.
import type { NameCallContract } from '../../contracts/index.js'
import { ERC1967_BEACON_SLOT, ERC1967_IMPLEMENTATION_SLOT } from '../../wallet/eth/code-walk.js'
import type { ChainReads } from '../../wallet/eth/code-walk.js'
import { CHAIN_PARAMS } from '../../protocols/verifier-host/chain-params.js'
import { ETH_NETWORKS } from '../../protocols/verifier-host/protocol.js'
import type { EthNetwork } from '../../protocols/verifier-host/protocol.js'
import type { ProvenRead, ProvenReadOptions } from '../standards/builtin-providers/eth-net.js'

/** The chains the browser runs an Ethereum node for. */
export const SUPPORTED_CHAINS: readonly number[] = ETH_NETWORKS.map((network) => CHAIN_PARAMS[network].chainId)

/** All the reads of one declaration together; past it an install goes on with the contracts unchecked. */
export const NAME_CALL_READ_MS = 12_000

const CALLER = 'internal:browser'
const WORD_BYTES = 32

/** How the person's node is asked: the same proven read the names caller and the signing sheet make. */
export interface NameChain {
  readonly provenRead: (fn: string, args: readonly unknown[], options: ProvenReadOptions) => Promise<ProvenRead>
  /** Overrides `NAME_CALL_READ_MS`; a test supplies its own. */
  readonly deadlineMs?: number
}

const networkOf = (chainId: number): EthNetwork | undefined => ETH_NETWORKS.find((network) => CHAIN_PARAMS[network].chainId === chainId)

/** The 32-byte word as `0x` and 64 digits: a node may leave a word's leading zeros out. A longer answer is no word. */
function wordOf (value: Uint8Array): string | undefined {
  return value.length > WORD_BYTES ? undefined : `0x${Buffer.from(value).toString('hex').padStart(WORD_BYTES * 2, '0')}`
}

interface Reading {
  readonly chain: NameChain
  readonly origin: string
  readonly signal: AbortSignal
  readonly began: number
  readonly deadlineMs: number
  readonly expired: Promise<unknown>
}

async function readOne (entry: NameCallContract, reading: Reading): Promise<ChainReads> {
  const network = networkOf(entry.chainId)
  const found: { -readonly [K in keyof ChainReads]: ChainReads[K] } = {}
  if (network === undefined) return found
  const ask = async (fn: string, args: readonly unknown[]): Promise<ProvenRead | undefined> => {
    const options: ProvenReadOptions = {
      caller: CALLER,
      onBehalfOf: reading.origin,
      signal: reading.signal,
      deadlineMs: Math.max(1, reading.deadlineMs - (Date.now() - reading.began)),
      ...(network === 'mainnet' ? {} : { network })
    }
    const answer = await reading.chain.provenRead(fn, args, options).catch(() => undefined)
    return answer?.proven === true ? answer : undefined
  }
  const codeAt = async (address: string, block: string): Promise<Uint8Array | undefined> => {
    const answer = await ask('getCode', [address, block])
    return answer?.value instanceof Uint8Array ? answer.value : undefined
  }
  const slotAt = async (slot: string, block: string, pinned: number | undefined): Promise<string | undefined> => {
    const answer = await ask('getStorageAt', [entry.address, slot, block])
    if (!(answer?.value instanceof Uint8Array) || (pinned !== undefined && answer.block !== pinned)) return undefined
    return wordOf(answer.value)
  }
  const run = (async () => {
    const first = await ask('getCode', [entry.address, 'latest'])
    if (first?.value instanceof Uint8Array) found.code = first.value
    const pinned = first?.block !== undefined && Number.isSafeInteger(first.block) && first.block >= 0 ? first.block : undefined
    const block = pinned === undefined ? 'latest' : `0x${pinned.toString(16)}`
    await Promise.all([
      slotAt(ERC1967_IMPLEMENTATION_SLOT, block, pinned).then((word) => { found.implementationSlot = word }),
      slotAt(ERC1967_BEACON_SLOT, block, pinned).then((word) => { found.beaconSlot = word }),
      entry.implementation === undefined ? undefined : codeAt(entry.implementation.address, block).then((code) => { found.implementationCode = code })
    ])
  })()
  await Promise.race([run.catch(() => undefined), reading.expired])
  return { ...found }
}

/**
 * What the node answered for each contract, in order: its code, the two ERC-1967 words at the block the code was read at, and the code of
 * the declared implementation. A read that was not proven, or did not finish within the deadline, is left out. Never throws.
 */
export async function readDeclared (contracts: readonly NameCallContract[], chain: NameChain, origin: string): Promise<readonly ChainReads[]> {
  const controller = new AbortController()
  const deadlineMs = chain.deadlineMs ?? NAME_CALL_READ_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<'expired'>((resolve) => { timer = setTimeout(() => { controller.abort(); resolve('expired') }, deadlineMs) })
  const reading: Reading = { chain, origin, signal: controller.signal, began: Date.now(), deadlineMs, expired }
  try {
    return await Promise.all(contracts.map(async (entry) => await readOne(entry, reading).catch((): ChainReads => ({}))))
  } finally {
    clearTimeout(timer)
  }
}
