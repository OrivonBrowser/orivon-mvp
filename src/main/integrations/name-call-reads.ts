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

/** The deadline, the route and the stop signal the reads of one declaration share. */
export interface Reading {
  readonly chain: NameChain
  readonly origin: string | undefined
  readonly caller: string
  readonly signal: AbortSignal
  readonly began: number
  readonly deadlineMs: number
  readonly expired: Promise<unknown>
}

/** What the node answered about one contract, and whether it proved every answer it gave. */
export interface ContractReads {
  readonly reads: ChainReads
  readonly proven: boolean
}

function askerOf (entry: NameCallContract, reading: Reading): ((fn: string, args: readonly unknown[]) => Promise<ProvenRead | undefined>) | undefined {
  const network = networkOf(entry.chainId)
  if (network === undefined) return undefined
  return async (fn, args) => {
    const options: ProvenReadOptions = {
      caller: reading.caller,
      ...(reading.origin === undefined ? {} : { onBehalfOf: reading.origin }),
      signal: reading.signal,
      deadlineMs: Math.max(1, reading.deadlineMs - (Date.now() - reading.began)),
      ...(network === 'mainnet' ? {} : { network })
    }
    return await reading.chain.provenRead(fn, args, options).catch(() => undefined)
  }
}

/** What the node answers about one contract: its code, the two ERC-1967 words at the block the code was read at and the declared implementation's code. `unproven` keeps an answer the light client did not prove, and says so. */
export async function readContract (entry: NameCallContract, reading: Reading, unproven = false): Promise<ContractReads> {
  const found: { -readonly [K in keyof ChainReads]: ChainReads[K] } = {}
  const asked = askerOf(entry, reading)
  if (asked === undefined) return { reads: found, proven: false }
  let proven = true
  const ask = async (fn: string, args: readonly unknown[]): Promise<ProvenRead | undefined> => {
    const answer = await asked(fn, args)
    if (answer === undefined || (answer.proven !== true && !unproven)) return undefined
    if (answer.proven !== true) proven = false
    return answer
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
  return { reads: { ...found }, proven }
}

/** What the contract answers to a view call at the newest block, with the offchain lookup left unfollowed; undefined for a revert, a lookup, a read that was not made in time. */
export async function callContract (entry: NameCallContract, data: Uint8Array, reading: Reading): Promise<{ readonly data: Uint8Array, readonly proven: boolean } | undefined> {
  const asked = askerOf(entry, reading)
  if (asked === undefined) return undefined
  const run = (async () => {
    const answer = await asked('call', [{ to: entry.address, data }, 'latest', { ccipRead: false }])
    const value = answer?.value as { readonly data?: unknown } | undefined
    return answer !== undefined && value?.data instanceof Uint8Array ? { data: value.data, proven: answer.proven === true } : undefined
  })()
  const settled = await Promise.race([run.catch(() => undefined), reading.expired.then(() => undefined)])
  return settled
}

/**
 * Opens the reads of one declaration's contracts: one deadline for all of them (`chain.deadlineMs`, `NAME_CALL_READ_MS` when left out), ended early by
 * `signal`. The caller closes it once its reads are done, which stops the reads still waiting.
 */
export function openReading (chain: NameChain, origin: string | undefined, options: { readonly caller?: string, readonly signal?: AbortSignal } = {}): { readonly reading: Reading, readonly close: () => void } {
  const controller = new AbortController()
  const deadlineMs = chain.deadlineMs ?? NAME_CALL_READ_MS
  let finish: (value: 'expired') => void = () => {}
  const expired = new Promise<'expired'>((resolve) => { finish = resolve })
  const stop = (): void => { controller.abort(); finish('expired') }
  const timer = setTimeout(stop, deadlineMs)
  const { signal } = options
  if (signal?.aborted === true) stop()
  else signal?.addEventListener('abort', stop, { once: true })
  const close = (): void => {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
    if (!controller.signal.aborted) controller.abort()
  }
  return { reading: { chain, origin, caller: options.caller ?? CALLER, signal: controller.signal, began: Date.now(), deadlineMs, expired }, close }
}

/**
 * What the node answered for each contract, in order: its code, the two ERC-1967 words at the block the code was read at, and the code of
 * the declared implementation. A read that was not proven, or did not finish within the deadline, is left out. Never throws.
 */
export async function readDeclared (contracts: readonly NameCallContract[], chain: NameChain, origin: string): Promise<readonly ChainReads[]> {
  const { reading, close } = openReading(chain, origin)
  try {
    return await Promise.all(contracts.map(async (entry) => (await readContract(entry, reading).catch((): ContractReads => ({ reads: {}, proven: false }))).reads))
  } finally {
    close()
  }
}
