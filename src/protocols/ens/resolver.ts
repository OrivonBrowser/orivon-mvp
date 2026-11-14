// The ENS resolver for `.eth`: a name's contenthash and text records through the
// Universal Resolver, over the Ethereum nodes the person chose (eth-net-selection.ts),
// asked in order; a record says which node answered and whether it proves its answers.
// The verifier host hands it the selection; a node follows an offchain (CCIP-Read)
// lookup itself, so the resolver fetches no gateway.

import { BaseError, ContractFunctionRevertedError, createPublicClient, custom, decodeErrorResult, decodeFunctionResult, encodeFunctionData, hexToBytes, parseAbi, toFunctionSelector, toHex } from 'viem'
import type { Address, Hex } from 'viem'
import { namehash, packetToBytes } from 'viem/ens'
import { RESOLVER_TITLES, mostSpecificFailure, ResolutionError } from '../resolution/records.js'
import type { NameRecord, ResolutionFailure } from '../resolution/records.js'
import type { NameResolver, ResolveOptions } from '../resolution/providers.js'
import type { StepReport } from '../resolution/progress.js'
import { hostOf } from '../resolution/piece-tally.js'
import { deadlineSignal, unlessAborted } from '../resolution/timing.js'
import { subDeadlineMs } from '../resolution/walk.js'
import { decodeContenthash } from './contenthash.js'
import { answeredBy } from './eth-net-selection.js'
import type { Eip1193Provider, Eip1193Request, EthNetEntry, EthNetSelection } from './eth-net-selection.js'
import { ensNameFromHost } from './name.js'
import { OFFCHAIN_NOT_FOLLOWED } from './offchain-words.js'
import { RECORD_KEYS, TEXT_RECORD_TYPES } from './record-keys.js'
import type { TextRecordType } from './record-keys.js'
import { parseTextRecord } from './text-records.js'

/** ENS's Universal Resolver on mainnet, the address viem's chain definition ships. */
export const UNIVERSAL_RESOLVER: Address = '0xeeeeeeee14d718c2b47d9923deab1335e144eeee'

/** Tells the Universal Resolver that this client runs CCIP-Read batches itself. */
const LOCAL_BATCH_GATEWAY = 'x-batch-gateway:true'

const universalResolverAbi = parseAbi([
  'function resolveWithGateways(bytes name, bytes data, string[] gateways) view returns (bytes result, address resolver)',
  'error DNSDecodingFailed(bytes dns)',
  'error DNSEncodingFailed(string ens)',
  'error EmptyAddress()',
  'error HttpError(uint16 status, string message)',
  'error InvalidBatchGatewayResponse()',
  'error ResolverError(bytes errorData)',
  'error ResolverNotContract(bytes name, address resolver)',
  'error ResolverNotFound(bytes name)',
  'error ReverseAddressMismatch(string primary, bytes primaryAddress)',
  'error UnreachableName(bytes name)',
  'error UnsupportedResolverProfile(bytes4 selector)'
])

const contenthashAbi = parseAbi(['function contenthash(bytes32 node) view returns (bytes)'])
const textAbi = parseAbi(['function text(bytes32 node, string key) view returns (string)'])
const multicallAbi = parseAbi(['function multicall(bytes[] data) view returns (bytes[] results)'])

/** Reverts that say something about the whole name, not about one record of it. */
const WHOLE_NAME_REVERTS: ReadonlySet<string | undefined> = new Set(['ResolverNotFound', 'ResolverNotContract', 'DNSEncodingFailed', 'UnreachableName'])

/** What the Universal Resolver's reverts mean for a contenthash lookup. */
const REVERT_FAILURES: Readonly<Record<string, ResolutionFailure>> = {
  ResolverNotFound: 'not-found',
  ResolverNotContract: 'not-found',
  UnreachableName: 'not-found',
  UnsupportedResolverProfile: 'not-found',
  DNSEncodingFailed: 'invalid-name',
  // An offchain gateway that failed, or the name's resolver reverting, is
  // not a proven absence: another try may answer. The one resolver revert
  // that is one is read by isUnreachableName.
  HttpError: 'unavailable',
  InvalidBatchGatewayResponse: 'unavailable',
  ResolverError: 'unavailable'
}

const UNREACHABLE_NAME = toFunctionSelector('UnreachableName(bytes)')

/**
 * A resolver's own revert that proves the name has no resolver. ENSv2's
 * mirror of the v1 registry answers this way for a v1 name with none, and
 * the Universal Resolver passes it on wrapped in ResolverError.
 */
function isUnreachableName (errorData: unknown): boolean {
  return typeof errorData === 'string' && errorData.slice(0, 10).toLowerCase() === UNREACHABLE_NAME
}

export type { Eip1193Provider }

export interface CcipRequestParameters {
  readonly data: Hex
  readonly sender: Address
  readonly urls: readonly string[]
}

/** Fetches one CCIP-Read answer, which a node follows for its caller; the resolver contract then checks it inside a proven call. */
export type CcipRequest = (parameters: CcipRequestParameters, signal: AbortSignal) => Promise<Hex>

/**
 * Offchain queries one resolution may make, for every record it reads together: two for the contenthash and for each text
 * key. A batch gateway answer can name any number, and each would otherwise be a request to a host the resolver
 * contract chose, sent from every browser that loads the name.
 */
export const MAX_CCIP_QUERIES = 2 * (1 + TEXT_RECORD_TYPES.length)

export interface EnsResolverOptions {
  /** The Ethereum nodes that may answer, in the person's order: the first that can is used. */
  readonly ethNet: EthNetSelection
  /** How long one resolution may take in all, read at each resolution: each node but the last gets a share of what is left, so one that never answers still leaves the next time. Default: 45 s. */
  readonly budgetMs?: () => number
  readonly universalResolver?: Address
  /** Told when the records are read one call each because the resolver did not answer them as one. */
  readonly log?: (message: string) => void
}

type Item = 'contenthash' | TextRecordType

const ITEMS: readonly Item[] = ['contenthash', ...TEXT_RECORD_TYPES]

/** What one item came to: its value; nothing there; or a failure that says nothing about whether it is there. */
type Outcome = { readonly value: Hex | string } | 'absent' | 'failed'

export function causes (error: unknown): unknown[] {
  const chain: unknown[] = []
  for (let e: unknown = error; e !== undefined && e !== null && chain.length < 16; e = (e as { cause?: unknown }).cause) chain.push(e)
  return chain
}

/** A ResolutionError the provider threw (the verifier host reports "not synced" and failed proofs that way) survives viem's wrapping. */
export function failureOf (error: unknown): ResolutionError {
  const own = causes(error).find((e): e is ResolutionError => e instanceof ResolutionError)
  if (own !== undefined) return own
  if (error instanceof BaseError) {
    const revert = error.walk((e) => e instanceof ContractFunctionRevertedError)
    if (revert instanceof ContractFunctionRevertedError) {
      const errorName = revert.data?.errorName ?? 'an unknown revert'
      if (errorName === 'ResolverError' && isUnreachableName(revert.data?.args?.[0])) return new ResolutionError('not-found', "the name's resolver reverted with UnreachableName")
      return new ResolutionError(REVERT_FAILURES[errorName] ?? 'unavailable', `the Universal Resolver reverted with ${errorName}`)
    }
    // viem's own message ("An unknown RPC error occurred") names nothing; the deepest cause says what failed.
    const cause = error.walk()
    return new ResolutionError('unavailable', cause instanceof Error && cause !== error ? cause.message : error.shortMessage)
  }
  return new ResolutionError('unavailable', error instanceof Error ? error.message : String(error))
}

/**
 * The newest block the light client has verified. Not `finalized`: that
 * lags the head by about 80 blocks, and public RPCs serve proofs only for
 * recent blocks, so a call there fails whenever finality lags past the
 * RPC's proof window. README.md's Design notes say what that trades away.
 */
export async function provenBlock (provider: Eip1193Provider, call: CallOptions & Pick<Eip1193Request, 'report'>): Promise<bigint> {
  const block = await provider.request({ method: 'eth_getBlockByNumber', params: ['latest', false], ...call })
  const number = (block as { number?: unknown } | null)?.number
  if (typeof number !== 'string' || !/^0x[0-9a-f]+$/i.test(number)) throw new ResolutionError('unavailable', 'the provider returned no verified block')
  return BigInt(number)
}

/**
 * Every `eth_call` of one resolution runs at `block`. viem sends a CCIP-Read
 * callback at `latest` whatever block the first call named, so without this
 * a gateway's answer would be checked against different state from the
 * block the record claims.
 */
export function pinnedTo (provider: Eip1193Provider, block: bigint, signal: AbortSignal, call: Omit<CallOptions, 'signal'> = {}): Eip1193Provider {
  const tag = toHex(block)
  return {
    request: async ({ method, params }) => {
      signal.throwIfAborted()
      if (method !== 'eth_call' || !Array.isArray(params)) return await provider.request({ method, params, signal, ...call })
      return await provider.request({ method, params: [params[0], tag, ...params.slice(2)], signal, ...call })
    }
  }
}

/** What every request of one resolution through one node carries: when to stop waiting, and when it ends. */
type CallOptions = Pick<Eip1193Request, 'signal' | 'deadlineAt' | 'ccipRead' | 'onLookup'>

/**
 * What the Universal Resolver answers for `data`, a call on the resolver of `name`, with every request pinned to `block` (`pinnedTo`). The client follows no
 * offchain lookup itself: the node does, when `call` tells it to.
 */
export function universalResolverCall (provider: Eip1193Provider, block: bigint, signal: AbortSignal, call: Omit<CallOptions, 'signal'>, universalResolver: Address, name: string): (data: Hex) => Promise<Hex> {
  const client = createPublicClient({
    // The provider is local; it retries its own upstream requests, and a
    // retry here would only delay a revert viem cannot tell from a fault.
    transport: custom(pinnedTo(provider, block, signal, call), { retryCount: 0 }),
    ccipRead: false
  })
  return async (data) => {
    const [result] = await client.readContract({
      address: universalResolver,
      abi: universalResolverAbi,
      functionName: 'resolveWithGateways',
      args: [toHex(packetToBytes(name)), data, [LOCAL_BATCH_GATEWAY]]
    })
    return result
  }
}

/** The selector of `OffchainLookup(address,string[],bytes,bytes4,bytes)`. */
const OFFCHAIN_LOOKUP = '0x556f1830'

/** Whether a node's call reverted with an EIP-3668 lookup, which a node told not to follow one answers with the revert data. */
export function isOffchainLookup (error: unknown): boolean {
  return causes(error).some((e) => {
    const data = (e as { data?: unknown } | null)?.data
    return typeof data === 'string' && data.toLowerCase().startsWith(OFFCHAIN_LOOKUP)
  })
}

/** A resolution told to follow no offchain lookup (`ResolveOptions.ccipRead` false) came to a name that needs one. It is final: every node reads the name the same way. */
class OffchainNotFollowed extends ResolutionError {
  constructor () {
    super('unavailable', OFFCHAIN_NOT_FOLLOWED)
  }
}

/** The name and arguments of the contract error behind `error`; undefined for anything that was not one (a provider fault, a cancelled call, a failed offchain query). */
export function revertOf (error: unknown): { readonly name: string | undefined, readonly args: readonly unknown[] | undefined } | undefined {
  if (causes(error).some((e) => e instanceof ResolutionError) || !(error instanceof BaseError)) return undefined
  const revert = error.walk((e) => e instanceof ContractFunctionRevertedError)
  return revert instanceof ContractFunctionRevertedError ? { name: revert.data?.errorName, args: revert.data?.args } : undefined
}

/** Whether a revert says something about the whole name: the Universal Resolver's own, or the name's resolver proving the name unreachable. A record that cannot be answered is not this. */
function aboutWholeName (revert: NonNullable<ReturnType<typeof revertOf>>): boolean {
  return WHOLE_NAME_REVERTS.has(revert.name) || (revert.name === 'ResolverError' && isUnreachableName(revert.args?.[0]))
}

function callFor (item: Item, node: Hex): Hex {
  return item === 'contenthash'
    ? encodeFunctionData({ abi: contenthashAbi, functionName: 'contenthash', args: [node] })
    : encodeFunctionData({ abi: textAbi, functionName: 'text', args: [node, RECORD_KEYS[item]] })
}

/** What a multicall item or a single call answered: an ABI-encoded value, or the encoded error the resolver reverted with. */
function outcomeOf (item: Item, data: Hex): Outcome {
  if (data === '0x') return 'absent'
  // An encoded bytes or string starts with the offset 0x20 as a 32-byte word; an error starts with its 4-byte selector.
  if (!data.startsWith('0x0000000000000000')) {
    try {
      return decodeErrorResult({ abi: universalResolverAbi, data }).errorName === 'UnsupportedResolverProfile' ? 'absent' : 'failed'
    } catch {
      return 'failed'
    }
  }
  try {
    if (item === 'contenthash') {
      const bytes = decodeFunctionResult({ abi: contenthashAbi, functionName: 'contenthash', data })
      return bytes === '0x' ? 'absent' : { value: bytes }
    }
    const text = decodeFunctionResult({ abi: textAbi, functionName: 'text', data })
    return text === '' ? 'absent' : { value: text }
  } catch {
    return 'failed'
  }
}

/** The multicall's answer was not one entry per item. */
class MulticallUnreadable extends Error {}

/** Every item in one `multicall`. A revert is thrown as it came, for the caller to read each item on its own unless it is about the whole name. */
async function readTogether (resolveAll: (data: Hex) => Promise<Hex>, node: Hex): Promise<Outcome[]> {
  const result = await resolveAll(encodeFunctionData({ abi: multicallAbi, functionName: 'multicall', args: [ITEMS.map((item) => callFor(item, node))] }))
  let answers: readonly Hex[]
  try {
    answers = decodeFunctionResult({ abi: multicallAbi, functionName: 'multicall', data: result })
  } catch {
    throw new MulticallUnreadable('its answer is not a list of records')
  }
  if (answers.length !== ITEMS.length) throw new MulticallUnreadable(`it answered ${String(answers.length)} of ${String(ITEMS.length)} records`)
  return ITEMS.map((item, i) => outcomeOf(item, answers[i]!))
}

/** How many records a node is asked for at once: a name's records are not all sent together, since one node serves every name being resolved. */
const NODE_READS_AT_ONCE = 4

async function readEach (resolveAll: (data: Hex) => Promise<Hex>, node: Hex, atOnce: number): Promise<Outcome[]> {
  const outcomes: Outcome[] = new Array<Outcome>(ITEMS.length)
  let next = 0
  let failed = false
  const worker = async (): Promise<void> => {
    while (next < ITEMS.length && !failed) {
      const index = next++
      const item = ITEMS[index]!
      try {
        outcomes[index] = outcomeOf(item, await resolveAll(callFor(item, node)))
      } catch (error) {
        const revert = revertOf(error)
        if (revert === undefined || aboutWholeName(revert)) {
          failed = true
          throw error
        }
        outcomes[index] = revert.name === 'UnsupportedResolverProfile' ? 'absent' : 'failed'
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(atOnce, ITEMS.length) }, worker))
  return outcomes
}

/**
 * The records of a name, all read at the block `resolveAll`'s client is pinned to.
 * One multicall when the resolver answers it; otherwise one call per record. A record that is
 * missing, or that the resolver could not answer, leaves the others; a name none of whose
 * records could be read, because some failed to answer, is unavailable, never absent.
 */
async function readOutcomes (resolveAll: (data: Hex) => Promise<Hex>, name: string, log: (message: string) => void, resolveEach: (data: Hex) => Promise<Hex> = resolveAll, eachAtOnce = ITEMS.length): Promise<Outcome[]> {
  const node = namehash(name)
  try {
    return await readTogether(resolveAll, node)
  } catch (error) {
    const revert = revertOf(error)
    if (!(error instanceof MulticallUnreadable) && (revert === undefined || aboutWholeName(revert))) throw error
    const why = error instanceof MulticallUnreadable ? error.message : `it reverted with ${revert?.name ?? 'an unknown error'}`
    log(`the Universal Resolver did not answer ${name} as one multicall (${why}); reading each record on its own`)
    return await readEach(resolveEach, node, eachAtOnce)
  }
}

/** A node that did not answer (`unavailable`, `not-synced`) passes the name to the next of the person's order. Every other failure is final: an answer about the name itself (`not-found`, `invalid-name`, `unsupported`), and a failed proof (`unverifiable`), which is a detected lie that answering from the next node would hide. */
export const PASSES_TO_NEXT: ReadonlySet<ResolutionFailure> = new Set<ResolutionFailure>(['unavailable', 'not-synced'])

/** How long a resolution may take when its caller names no budget: the wait for one mount on a direct connection. */
const RESOLUTION_BUDGET_MS = 45_000

export function createEnsResolver (options: EnsResolverOptions): NameResolver {
  const universalResolver = options.universalResolver ?? UNIVERSAL_RESOLVER
  const log = options.log ?? (() => {})
  /** The node, which proves nothing, whose word an empty list or a `not-found` this resolver gave is. */
  const unprovenWord = new WeakMap<object, string>()
  const unprovenFrom = <T extends object>(entry: EthNetEntry, outcome: T): T => {
    if (!entry.proven) unprovenWord.set(outcome, entry.name)
    return outcome
  }

  /**
   * One resolution through one node: every read at the block it proves or reports. `budget` counts the offchain queries of the whole
   * resolution, whichever node asks. A node follows an offchain lookup itself, never the resolver. One in this process (`whole-call`)
   * is asked for all the records in one call told to follow. One main reaches (`each-record`) follows a few lookups for one call: it is
   * first asked not to, for all the records in one call; when that call needs a lookup it is asked for each record in a call of its own and
   * told to follow, so that no call of it needs more lookups than a node follows for one call. With `follows` false no lookup is followed by
   * anyone: the call that needs one ends the resolution, and no node is ever told to follow.
   */
  async function resolveVia (entry: EthNetEntry, name: string, signal: AbortSignal, budget: { queries: number }, deadlineAt: number, report: StepReport | undefined, follows: boolean): Promise<NameRecord[]> {
    const mode = entry.followsOffchain
    let offchain = false
    signal.throwIfAborted()
    // A node that was given up on may still answer, and a line of its is no longer the load's: only this attempt's own signal lets it speak.
    const say = (line: string): void => { if (!signal.aborted) report?.(line) }
    say(`Asking ${entry.name} for the latest Ethereum block`)
    const block = await provenBlock(entry.provider, { signal, deadlineAt, ...(report !== undefined && { report: say }) })
    const reading = `Reading the records at block ${block.toLocaleString('en-US')} (${entry.proven ? `proven by ${entry.name}` : `${entry.name} does not prove it`})`
    say(reading)
    /** A node in this process asks before each lookup it follows: the whole resolution's budget is spent here, and the gateway is a host the resolver contract named, its address, which may carry a key or the request itself, never shown. */
    const onLookup = (urls: readonly string[]): (() => void) => {
      offchain = true
      signal.throwIfAborted()
      if (++budget.queries > MAX_CCIP_QUERIES) throw new Error(`more than ${String(MAX_CCIP_QUERIES)} offchain queries for one name`)
      const gateway = urls[0] === undefined ? undefined : hostOf(urls[0])
      say(gateway === undefined ? 'Following an offchain lookup' : `Following an offchain lookup at ${gateway}`)
      return () => { say(reading) }
    }
    const resolverCall = (follow: boolean) => universalResolverCall(entry.provider, block, signal, { deadlineAt, ...(mode !== undefined && { ccipRead: follow, ...(mode === 'whole-call' && { onLookup }) }) }, universalResolver, name)
    /** A call told to follow nothing that came to a lookup: the resolution ends there when no lookup is followed, passes to the next node when this one follows none, and a node's lookup is noted otherwise. */
    const lookups = (call: (data: Hex) => Promise<Hex>) => async (data: Hex): Promise<Hex> => {
      try {
        return await call(data)
      } catch (error) {
        if (isOffchainLookup(error)) {
          if (!follows) throw new OffchainNotFollowed()
          if (mode === undefined) throw new ResolutionError('unavailable', `${entry.name} follows no offchain lookup`)
          if (mode === 'each-record') offchain = true
        }
        throw error
      }
    }
    const together = lookups(resolverCall(mode === 'whole-call' && follows))
    const outcomes = mode === 'each-record'
      ? await readOutcomes(together, name, log, follows ? resolverCall(true) : together, NODE_READS_AT_ONCE)
      : await readOutcomes(together, name, log)
    const provenance = { via: 'chain', block: Number(block), offchain, answeredBy: answeredBy(entry) } as const
    const records: NameRecord[] = []
    ITEMS.forEach((item, i) => {
      const outcome = outcomes[i]!
      if (typeof outcome === 'string') return
      if (item === 'contenthash') {
        const pointer = decodeContenthash(hexToBytes(outcome.value as Hex))
        if (pointer !== undefined) records.push({ type: 'contenthash', pointer, provenance })
        return
      }
      const pointer = parseTextRecord(item, outcome.value)
      if (pointer !== undefined) records.push({ type: item, key: RECORD_KEYS[item], pointer, provenance })
    })
    if (records.every((r) => r.type === 'link') && outcomes.includes('failed')) throw new ResolutionError('unavailable', `the resolver could not answer for ${name}`)
    return records
  }

  return {
    id: 'ens',
    title: RESOLVER_TITLES.ens,
    namespaces: ['.eth'],
    unprovenAnswerBy: (outcome) => unprovenWord.get(outcome),
    async resolve (host, signal = new AbortController().signal, report, asked?: ResolveOptions) {
      const name = ensNameFromHost(host)
      const follows = asked?.ccipRead !== false
      const nodes = options.ethNet({ host })
      if (nodes.length === 0) throw new ResolutionError('unavailable', 'no Ethereum node is set to answer')
      const deadlineAt = Date.now() + (options.budgetMs?.() ?? RESOLUTION_BUDGET_MS)
      const budget = { queries: 0 }
      const failures: ResolutionError[] = []
      for (const [index, entry] of nodes.entries()) {
        // The last node has what is left of the time; one before it has a share, so a node that never answers leaves the next some.
        const left = nodes.length - index
        const share = left <= 1 ? undefined : subDeadlineMs(deadlineAt - Date.now(), left)
        const limited = share === undefined ? undefined : deadlineSignal(signal, share)
        try {
          const work = resolveVia(entry, name, limited?.signal ?? signal, budget, share === undefined ? deadlineAt : Date.now() + share, report, follows)
          const records = await (limited === undefined ? work : unlessAborted(work, limited.timeout))
          return records.length === 0 ? unprovenFrom(entry, records) : records
        } catch (error) {
          const timedOut = limited?.timeout.aborted === true && !signal.aborted
          const failure = timedOut ? new ResolutionError('unavailable', `${entry.name} did not answer within ${String(Math.round((share ?? 0) / 100) / 10)} s`) : failureOf(error)
          // Nobody is waiting for another node's answer once the load was cancelled, and the answer about the name itself is final.
          if (signal.aborted || !PASSES_TO_NEXT.has(failure.failure) || failure instanceof OffchainNotFollowed) throw unprovenFrom(entry, failure)
          log(`${entry.name} could not answer for ${name} (${failure.message}); asking the next Ethereum node`)
          if (index < nodes.length - 1) report?.(`${entry.name} did not answer; asking the next Ethereum node`)
          failures.push(failure)
        } finally {
          limited?.dispose()
        }
      }
      const kind = mostSpecificFailure(failures.map((failure) => failure.failure))
      throw failures.find((failure) => failure.failure === kind) ?? failures[0]!
    }
  }
}
