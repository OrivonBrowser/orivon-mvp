// The account a .eth name is paid to (`NAMES_PAY_0_1`): ENSIP-9's `addr(node, coinType)` read through the Universal Resolver at the one block the
// light client has verified, from the Ethereum nodes the person chose in their order. README.md's Design notes say how it differs from the name's records.

import { decodeFunctionResult, encodeFunctionData, hexToBytes, parseAbi } from 'viem'
import type { Address, Hex } from 'viem'
import { namehash } from 'viem/ens'
import { mostSpecificFailure, ResolutionError } from '../../../protocols/resolution/records.js'
import type { AnsweredBy } from '../../../protocols/resolution/records.js'
import { deadlineSignal, unlessAborted } from '../../../protocols/resolution/timing.js'
import { subDeadlineMs } from '../../../protocols/resolution/walk.js'
import { isPayableCoinType, recipientFromBytes } from '../../../protocols/resolution/coin-types.js'
import { answeredBy } from '../../../protocols/resolution/eth-net-selection.js'
import type { EthNetEntry, EthNetSelection } from '../../../protocols/resolution/eth-net-selection.js'
import { ensNameFromHost } from './name.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../../../protocols/resolution/offchain-words.js'
import { RECORD_NOT_AN_ACCOUNT } from '../../../protocols/resolution/pay-to-words.js'
import { PASSES_TO_NEXT, failureOf, isOffchainLookup, provenBlock, revertOf, UNIVERSAL_RESOLVER, universalResolverCall } from './resolver.js'

const addrAbi = parseAbi([
  'function addr(bytes32 node) view returns (address)',
  'function addr(bytes32 node, uint256 coinType) view returns (bytes)'
])

/** ENSIP-9: the coin type of Ethereum, whose account `addr(bytes32)` holds as well. */
const ETHEREUM = 60

/** The offchain queries one read may make: the two a single record can need. */
export const MAX_PAY_TO_CCIP_QUERIES = 2

export { RECORD_NOT_AN_ACCOUNT }

/** How long a read may take when its caller names no budget. */
const READ_BUDGET_MS = 45_000

/** A failure every node would meet the same way: the read ends there, and no other node is asked. */
class Final extends ResolutionError {}

export interface NamePayTo {
  /** The account in its canonical text; null when the name holds none for the coin. */
  readonly recipient: string | null
  /** The block the read was made at, and the node that answered it. */
  readonly block: number
  readonly answeredBy: AnsweredBy
  /** An offchain lookup took part in the read. */
  readonly offchain: boolean
}

export interface PayToOptions {
  /** How long one read may take in all, read at each read: each node but the last gets a share of what is left. Default: 45 s. */
  readonly budgetMs?: () => number
  /** False: no offchain lookup is followed, and a name that needs one ends the read as unavailable in the words of `OFFCHAIN_NOT_FOLLOWED`. */
  readonly ccipRead?: false
  readonly signal?: AbortSignal
  readonly universalResolver?: Address
  /** Told when a node did not answer and the next is asked. */
  readonly log?: (message: string) => void
}

/** What `data` came to: the resolver's answer; or `unsupported`, when the Universal Resolver refused the profile or the call returned nothing at all. */
async function tryRead (ask: (data: Hex) => Promise<Hex>, data: Hex): Promise<Hex | 'unsupported'> {
  try {
    const result = await ask(data)
    return result === '0x' ? 'unsupported' : result
  } catch (error) {
    if (revertOf(error)?.name === 'UnsupportedResolverProfile') return 'unsupported'
    throw error
  }
}

/** The bytes of a record as its interface decodes them; `Final` for an answer that is not what the interface returns. */
function recordBytes (decode: () => Hex): Uint8Array {
  try {
    return hexToBytes(decode())
  } catch {
    throw new Final('unavailable', RECORD_NOT_AN_ACCOUNT)
  }
}

/**
 * The account `name` holds on `coinType`, as the bytes ENSIP-9 stores. For coin type 60 a resolver without the multi-coin interface is read through `addr(bytes32)`, which
 * ENSIP-9 makes the same record; no other coin is read from anywhere else. undefined: the name holds none.
 */
async function readRecord (ask: (data: Hex) => Promise<Hex>, name: string, coinType: number): Promise<Uint8Array | undefined> {
  const node = namehash(name)
  const byCoin = [node, BigInt(coinType)] as const
  const first = await tryRead(ask, encodeFunctionData({ abi: addrAbi, functionName: 'addr', args: byCoin }))
  if (first !== 'unsupported') return recordBytes(() => decodeFunctionResult({ abi: addrAbi, functionName: 'addr', args: byCoin, data: first }))
  if (coinType !== ETHEREUM) return undefined
  const legacy = await tryRead(ask, encodeFunctionData({ abi: addrAbi, functionName: 'addr', args: [node] }))
  return legacy === 'unsupported' ? undefined : recordBytes(() => decodeFunctionResult({ abi: addrAbi, functionName: 'addr', args: [node], data: legacy }))
}

/**
 * One read through one node. An offchain lookup is followed by the node and never by this code: the light client in this process in one call told to follow, counted
 * against `budget`; a node main reaches in two steps, first told not to follow and, when that needed a lookup, told to. With `follows` false no node is ever told to.
 */
async function payToVia (entry: EthNetEntry, name: string, coinType: number, signal: AbortSignal, budget: { queries: number }, deadlineAt: number, follows: boolean, universalResolver: Address): Promise<NamePayTo> {
  const mode = entry.followsOffchain
  let offchain = false
  signal.throwIfAborted()
  const block = await provenBlock(entry.provider, { signal, deadlineAt })
  const onLookup = (): (() => void) => {
    offchain = true
    signal.throwIfAborted()
    if (++budget.queries > MAX_PAY_TO_CCIP_QUERIES) throw new Error(`more than ${String(MAX_PAY_TO_CCIP_QUERIES)} offchain queries for one name`)
    return () => {}
  }
  const through = (follow: boolean) => universalResolverCall(entry.provider, block, signal, { deadlineAt, ...(mode !== undefined && { ccipRead: follow, ...(mode === 'whole-call' && { onLookup }) }) }, universalResolver, name)
  const together = through(mode === 'whole-call' && follows)
  const ask = async (data: Hex): Promise<Hex> => {
    try {
      return await together(data)
    } catch (error) {
      if (!isOffchainLookup(error)) throw error
      if (!follows) throw new Final('unavailable', OFFCHAIN_NOT_FOLLOWED)
      if (mode === undefined) throw new ResolutionError('unavailable', `${entry.name} follows no offchain lookup`)
      if (mode !== 'each-record') throw error
      offchain = true
      return await through(true)(data)
    }
  }
  const read = (recipient: string | null): NamePayTo => ({ recipient, block: Number(block), answeredBy: answeredBy(entry), offchain })
  let bytes: Uint8Array | undefined
  try {
    bytes = await readRecord(ask, name, coinType)
  } catch (error) {
    // A name with no resolver, or that has expired, holds no account.
    if (failureOf(error).failure === 'not-found') return read(null)
    throw error
  }
  if (bytes === undefined) return read(null)
  const recipient = recipientFromBytes(coinType, bytes)
  if (recipient === undefined) throw new Final('unavailable', RECORD_NOT_AN_ACCOUNT)
  return read(recipient)
}

/**
 * The account `host` is paid to on `coinType`, asked of the person's Ethereum nodes in their order. A node that did not answer passes the read to the next; an answer about the
 * name, a failed proof and an answer no node would read differently are final. Throws a `ResolutionError`: `unsupported` for a coin type this build cannot check an account of.
 */
export async function readNamePayTo (host: string, coinType: number, ethNet: EthNetSelection, options: PayToOptions = {}): Promise<NamePayTo> {
  const name = ensNameFromHost(host)
  if (!isPayableCoinType(coinType)) throw new ResolutionError('unsupported', 'that is not a coin this build can check an account of')
  const signal = options.signal ?? new AbortController().signal
  const nodes = ethNet({ host: name })
  if (nodes.length === 0) throw new ResolutionError('unavailable', 'no Ethereum node is set to answer')
  const deadlineAt = Date.now() + (options.budgetMs?.() ?? READ_BUDGET_MS)
  const budget = { queries: 0 }
  const failures: ResolutionError[] = []
  for (const [index, entry] of nodes.entries()) {
    // The last node has what is left of the time; one before it has a share, so a node that never answers leaves the next some.
    const left = nodes.length - index
    const share = left <= 1 ? undefined : subDeadlineMs(deadlineAt - Date.now(), left)
    const limited = share === undefined ? undefined : deadlineSignal(signal, share)
    try {
      const work = payToVia(entry, name, coinType, limited?.signal ?? signal, budget, share === undefined ? deadlineAt : Date.now() + share, options.ccipRead !== false, options.universalResolver ?? UNIVERSAL_RESOLVER)
      return await (limited === undefined ? work : unlessAborted(work, limited.timeout))
    } catch (error) {
      const timedOut = limited?.timeout.aborted === true && !signal.aborted
      const failure = timedOut ? new ResolutionError('unavailable', `${entry.name} did not answer within ${String(Math.round((share ?? 0) / 100) / 10)} s`) : failureOf(error)
      if (signal.aborted || !PASSES_TO_NEXT.has(failure.failure) || failure instanceof Final) throw failure
      // The line lands in the report's log, which names no name a person is paid to.
      options.log?.(`${entry.name} could not answer a read of an account (${failure.message}); asking the next Ethereum node`)
      failures.push(failure)
    } finally {
      limited?.dispose()
    }
  }
  const kind = mostSpecificFailure(failures.map((failure) => failure.failure))
  throw failures.find((failure) => failure.failure === kind) ?? failures[0]!
}
