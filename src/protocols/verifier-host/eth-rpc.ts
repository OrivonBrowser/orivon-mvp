// A page's read of Ethereum, answered by a light client: the one this host proves `.eth` names with, or the one of a tunnel's
// websites. A call that reverts with an EIP-3668 OffchainLookup is followed here, through the same fence as a name's lookup
// (`egress.ts`), and the page never reaches a gateway itself. A signed transaction is the one write, sent once by the source.

import { createPublicClient, custom } from 'viem'
import type { CallParameters, Hex } from 'viem'
import { ResolutionError } from '../resolution/records.js'
import { causes, pinnedTo } from '../ens/resolver.js'
import type { CcipRequest, Eip1193Provider } from '../ens/resolver.js'
import { EgressRefused, allowlisted } from './egress.js'
import type { WebFetch } from './egress.js'
import { ASK_SMALLER_RANGE, HEX_BLOCK_NUMBER, LIGHT_CLIENT_CANNOT_ANSWER, LOG_RANGE_TOO_WIDE, MAX_LOG_BLOCKS, ethRpcRefusal, isProvenMethod } from './eth-rpc-params.js'
import { AnswerTooLarge, FIRST_PIECE_BLOCKS, REPLY_MARGIN_MS, readLogs, rangeTooLarge } from './log-reads.js'
import { ETH_NETWORKS, MAX_ETH_RESULT_DEPTH, MAX_ETH_RESULT_NODES, clipMessage } from './protocol.js'
import { SEND_METHOD, SendFailure, createSingleSend } from './light-client/single-send.js'
import type { EthAnsweredBy, EthRpcReply, HostRequest, LightClientState } from './protocol.js'

type EthRpcRequest = Extract<HostRequest, { kind: 'eth-rpc' }>

/** What answers a page's read: a light client's provider, the state it is in, and where a call's offchain lookups go. */
export interface EthSource {
  readonly provider: Eip1193Provider
  readonly status: () => LightClientState
  readonly ccipRequest: CcipRequest
  readonly by: EthAnsweredBy['provider']
}

/** How many offchain lookups one call may follow, and how long the call may take in all. */
export const MAX_CALL_LOOKUPS = 4
export const CALL_DEADLINE_MS = 30_000

/** The selector of `OffchainLookup(address,string[],bytes,bytes4,bytes)`. */
const OFFCHAIN_LOOKUP = '0x556f1830'

/** Where each method that names a block carries it; a method not listed names none. */
const BLOCK_PARAMETER: Readonly<Record<string, number>> = {
  eth_getBlockByNumber: 0, eth_getBalance: 1, eth_getTransactionCount: 1, eth_getCode: 1, eth_getStorageAt: 2, eth_call: 1, eth_estimateGas: 1, eth_getProof: 2
}

/** The methods a page may ask for that the light client has no case for (checked in Helios's `lib.ts`): refused before it is asked, because it would answer 'unavailable', which a router reads as worth retrying. */
const UNSUPPORTED_BY_LIGHT_CLIENT: ReadonlySet<string> = new Set(['eth_feeHistory'])

/** A source that answers nothing, for a light client that is off. */
export function offEthSource (reason: string): EthSource {
  return {
    provider: { request: async () => { throw new ResolutionError('unavailable', reason) } },
    status: () => ({ state: 'off' }),
    ccipRequest: async () => { throw new ResolutionError('unavailable', reason) },
    by: 'helios'
  }
}

function isLoopback (url: string): boolean {
  try {
    const { hostname } = new URL(url)
    return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]'
  } catch {
    return false
  }
}

/** The JSON-RPC endpoint a test build names: answers in place of the light client, proves nothing, and follows an offchain lookup to a loopback gateway the way no ordinary build may. */
export function fixtureEthSource (endpoint: string, fetch: WebFetch): EthSource {
  const send = allowlisted([endpoint], fetch, 'the Ethereum test node')
  const sender = createSingleSend(() => [endpoint], send)
  let id = 0
  return {
    provider: {
      request: async ({ method, params }) => {
        if (method === SEND_METHOD) return await sender.send((params as readonly [Hex])[0])
        const response = await send(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params: params ?? [] }) })
        const body = await response.json() as { result?: unknown, error?: { code?: number, message?: string, data?: unknown } }
        if (body.error !== undefined) throw Object.assign(new Error(body.error.message ?? 'the test node refused'), { code: body.error.code, data: body.error.data })
        return body.result
      }
    },
    status: () => ({ state: 'synced', block: 0, at: Date.now() }),
    ccipRequest: async ({ data, sender, urls }, signal) => {
      for (const template of urls) {
        const url = template.replace('{sender}', sender.toLowerCase()).replace('{data}', data)
        if (!isLoopback(url)) throw new EgressRefused(`the Ethereum test node follows an offchain lookup only to a loopback gateway, not ${url}`)
        const init: RequestInit = template.includes('{data}') ? { method: 'GET', signal } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data, sender }), signal }
        const response = await fetch(url, init)
        if (response.ok) return (await response.json() as { data: Hex }).data
      }
      throw new Error('no offchain gateway answered')
    },
    by: 'fixture'
  }
}

/** A value the light client returned, as plain JSON: numbers it hands over as bigints become hex quantities, and an answer past the bounds a reply may have is refused here rather than by main. */
function toJson (value: unknown, budget: { nodes: number }, depth = 0): unknown {
  if (++budget.nodes > MAX_ETH_RESULT_NODES || depth > MAX_ETH_RESULT_DEPTH) throw new AnswerTooLarge('the answer is larger than a page may be given')
  switch (typeof value) {
    case 'string': case 'boolean': return value
    case 'number': return Number.isFinite(value) ? value : null
    case 'bigint': return `0x${value.toString(16)}`
    case 'object': {
      if (value === null) return null
      if (value instanceof Uint8Array) return `0x${Buffer.from(value).toString('hex')}`
      if (Array.isArray(value)) return value.map((item) => toJson(item, budget, depth + 1))
      return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => [key, toJson(item, budget, depth + 1)]))
    }
    default: return null
  }
}

/** The revert data in an error the light client or viem threw, if it is one. */
function revertData (error: unknown): Hex | undefined {
  for (const cause of causes(error)) {
    const data = (cause as { data?: unknown } | null)?.data
    if (typeof data === 'string' && /^0x(?:[0-9a-f]{2})*$/i.test(data)) return data.toLowerCase() as Hex
  }
  return undefined
}

function failed (error: unknown): EthRpcReply {
  const send = causes(error).find((e): e is SendFailure => e instanceof SendFailure)
  if (send !== undefined) return { ok: false, failure: send.outcome, reason: clipMessage(send.message) }
  const own = causes(error).find((e): e is ResolutionError => e instanceof ResolutionError)
  if (own !== undefined) return { ok: false, failure: own.failure === 'unverifiable' ? 'unverifiable' : 'unavailable', reason: clipMessage(own.message) }
  const data = revertData(error)
  if (data !== undefined) return { ok: false, failure: 'reverted', reason: 'the call reverted', data }
  // viem wraps a plain failure in a message that names no cause; the deepest cause says what failed.
  const deepest = error instanceof Error && 'walk' in error && typeof error.walk === 'function' ? (error.walk as () => unknown)() : error
  const reason = deepest instanceof Error ? deepest.message : String(deepest)
  // viem wraps a refused lookup in an OffchainLookupError, so the refusal is looked for along the whole chain.
  return { ok: false, failure: causes(error).some((e) => e instanceof EgressRefused) ? 'refused' : 'unavailable', reason: clipMessage(reason) }
}

const refused = (reason: string): EthRpcReply => ({ ok: false, failure: 'refused', reason: clipMessage(reason) })

/** The parameters with the block a page left out filled in as `latest`, so what the client is asked is what `answeredBy` reports. */
function withBlock (method: string, params: readonly unknown[]): readonly unknown[] {
  const index = BLOCK_PARAMETER[method]
  return index !== undefined && params.length === index ? [...params, 'latest'] : params
}

/** The number a block parameter stands for, asking the client for the newest block of a name. */
async function blockNumber (tag: unknown, provider: Eip1193Provider): Promise<bigint> {
  if (typeof tag === 'string' && HEX_BLOCK_NUMBER.test(tag)) return BigInt(tag)
  if (tag === 'earliest') return 0n
  const block = await provider.request({ method: 'eth_getBlockByNumber', params: [tag ?? 'latest', false] }) as { number?: unknown } | null
  if (typeof block?.number !== 'string' || !HEX_BLOCK_NUMBER.test(block.number)) throw new ResolutionError('unavailable', 'the light client returned no verified block')
  return BigInt(block.number)
}

/** The blocks a log query covers, or why a page may not ask them; undefined for a query by block hash, which covers one. */
async function logSpan (filter: { fromBlock?: unknown, toBlock?: unknown, blockHash?: unknown }, provider: Eip1193Provider): Promise<{ readonly from: bigint, readonly to: bigint } | { readonly refusal: string } | undefined> {
  if (filter.blockHash !== undefined) return undefined
  const from = await blockNumber(filter.fromBlock, provider)
  const to = await blockNumber(filter.toBlock, provider)
  if (to < from) return { refusal: 'eth_getLogs: the range ends before it starts' }
  return to - from + 1n > BigInt(MAX_LOG_BLOCKS) ? { refusal: `eth_getLogs: ${LOG_RANGE_TOO_WIDE} ${String(MAX_LOG_BLOCKS)} blocks; ${ASK_SMALLER_RANGE}` } : { from, to }
}

function answeredBy (request: EthRpcRequest, source: EthSource): EthAnsweredBy {
  const network = request.network === undefined || request.network === 'mainnet' ? {} : { network: request.network }
  if (source.by === 'fixture') return { provider: 'fixture', proven: false, ...network }
  const proven = isProvenMethod(request.method)
  const index = BLOCK_PARAMETER[request.method]
  const tag = index === undefined ? undefined : request.params[index]
  if (typeof tag === 'string' && HEX_BLOCK_NUMBER.test(tag)) return { provider: 'helios', proven, block: Number(BigInt(tag)), ...network }
  const state = source.status()
  return { provider: 'helios', proven, ...(index !== undefined && (tag === undefined || tag === 'latest') && state.state === 'synced' && { block: state.block }), ...network }
}

/** `eth_call`, following an offchain lookup the way viem does, every call of it pinned to one block (`pinnedTo`). */
async function followedCall (params: readonly unknown[], source: EthSource, cancelled: AbortSignal | undefined): Promise<unknown> {
  const signal = cancelled === undefined ? AbortSignal.timeout(CALL_DEADLINE_MS) : AbortSignal.any([cancelled, AbortSignal.timeout(CALL_DEADLINE_MS)])
  const block = await blockNumber(params[1], source.provider)
  let lookups = 0
  const client = createPublicClient({
    transport: custom(pinnedTo(source.provider, block, signal), { retryCount: 0 }),
    ccipRead: {
      request: async (parameters) => {
        signal.throwIfAborted()
        if (++lookups > MAX_CALL_LOOKUPS) throw new EgressRefused(`more than ${String(MAX_CALL_LOOKUPS)} offchain lookups for one call`)
        return await source.ccipRequest(parameters, signal)
      }
    }
  })
  const tx = params[0] as Record<string, string>
  const calldata = tx['data'] ?? tx['input']
  // The transaction is already shape-checked (`eth-rpc-params.ts`); viem's own type would have it choose a fee scheme here.
  const parameters: Record<string, unknown> = {
    ...(tx['from'] !== undefined && { account: tx['from'] }),
    ...(tx['to'] !== undefined && { to: tx['to'] }),
    ...(calldata !== undefined && { data: calldata }),
    ...(tx['value'] !== undefined && { value: BigInt(tx['value']) }),
    ...(tx['gas'] !== undefined && { gas: BigInt(tx['gas']) }),
    ...(tx['gasPrice'] !== undefined && { gasPrice: BigInt(tx['gasPrice']) }),
    ...(tx['maxFeePerGas'] !== undefined && { maxFeePerGas: BigInt(tx['maxFeePerGas']) }),
    ...(tx['maxPriorityFeePerGas'] !== undefined && { maxPriorityFeePerGas: BigInt(tx['maxPriorityFeePerGas']) }),
    ...(tx['nonce'] !== undefined && { nonce: Number(BigInt(tx['nonce'])) }),
    blockNumber: block
  }
  const { data } = await client.call(parameters as unknown as CallParameters)
  return data ?? '0x'
}

/** The pieces of a log query are made from timings of this clock; a test stands its own in. */
const monotonicNow = (): number => performance.now()

/**
 * The logs of a range wide enough to be asked in pieces (`log-reads.ts`), or the reply that says why they cannot be. Only a light client's answers are checked, so a
 * test endpoint's is a single request as ever. Block numbers past what a number holds are asked whole: no chain has them.
 */
async function pieceWiseLogs (filter: Record<string, unknown>, span: { readonly from: bigint, readonly to: bigint }, source: EthSource, by: EthAnsweredBy, startedAt: number, deadlineMs: number, cancelled: AbortSignal | undefined, now: () => number): Promise<EthRpcReply | undefined> {
  if (source.by !== 'helios' || span.to - span.from + 1n <= BigInt(FIRST_PIECE_BLOCKS) || span.to > BigInt(Number.MAX_SAFE_INTEGER)) return undefined
  const budget = { nodes: 1 }
  const read = await readLogs(filter, Number(span.from), Number(span.to), startedAt, Math.max(0, deadlineMs - REPLY_MARGIN_MS), {
    request: async (piece) => await source.provider.request({ method: 'eth_getLogs', params: [piece] }),
    ready: async () => { await source.provider.request({ method: 'eth_getBlockByNumber', params: ['latest', false] }) },
    convert: (log) => toJson(log, budget, 1),
    now,
    ...(cancelled !== undefined && { cancelled })
  })
  return read.ok ? { ok: true, result: read.logs, answeredBy: { ...by, pieces: read.pieces } } : refused(read.reason)
}

/**
 * Answers a page's read of Ethereum from `source`; never throws, a refusal and a failure being replies. The offchain lookups of a call end when `cancelled` fires; the light client's own
 * request cannot be taken back. `now` is the clock a log query paces its pieces by; the request's `deadlineMs` bounds what it starts.
 */
export async function answerEthRpc (request: EthRpcRequest, source: EthSource, cancelled?: AbortSignal, now: () => number = monotonicNow): Promise<EthRpcReply> {
  const startedAt = now()
  let result: unknown
  let by: EthAnsweredBy
  try {
    if (request.network !== undefined && request.network !== 'gnosis' && !ETH_NETWORKS.includes(request.network)) return refused(`${String(request.network)} is not a network this browser reads`)
    const refusal = ethRpcRefusal(request.method, request.params)
    if (refusal !== undefined) return refused(refusal)
    const { method } = request
    if (source.by === 'helios' && UNSUPPORTED_BY_LIGHT_CLIENT.has(method)) return refused(`${LIGHT_CLIENT_CANNOT_ANSWER} ${method}`)
    const params = withBlock(method, request.params)
    by = answeredBy(request, source)
    if (method === 'eth_getLogs') {
      const filter = params[0] as Record<string, unknown>
      const span = await logSpan(filter, source.provider)
      if (span !== undefined && 'refusal' in span) return refused(span.refusal)
      const pieces = span === undefined ? undefined : await pieceWiseLogs(filter, span, source, by, startedAt, request.deadlineMs ?? CALL_DEADLINE_MS, cancelled, now)
      if (pieces !== undefined) return pieces
    }
    if (method !== 'eth_call') {
      result = await source.provider.request({ method, params })
    } else if (request.ccipRead === false) {
      try {
        result = await source.provider.request({ method, params })
      } catch (error) {
        const data = revertData(error)
        if (data === undefined || !data.startsWith(OFFCHAIN_LOOKUP)) throw error
        return { ok: true, result: null, offchainLookup: data, answeredBy: by }
      }
    } else {
      result = await followedCall(params, source, cancelled)
    }
  } catch (error) {
    return failed(error)
  }
  try {
    return { ok: true, result: toJson(result, { nodes: 0 }), answeredBy: by }
  } catch (error) {
    if (error instanceof AnswerTooLarge && request.method === 'eth_getLogs') return refused(rangeTooLarge())
    return { ok: false, failure: 'failed', reason: clipMessage(error instanceof Error ? error.message : String(error)) }
  }
}
