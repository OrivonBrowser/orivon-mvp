// A page's read of Ethereum, answered by a light client: the one this host proves `.eth` names with, or the one of a tunnel's
// websites. A call that reverts with an EIP-3668 OffchainLookup is followed here, through the same fence as a name's lookup
// (`egress.ts`), and the page never reaches a gateway itself. A signed transaction is the one write, sent once by the source.

import type { Hex } from 'viem'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { causes } from '../../../protocols/resolution/eth-call.js'
import type { CcipRequest } from '../../../protocols/resolution/eth-call.js'
import type { Eip1193Provider } from '../../../protocols/resolution/eth-net-selection.js'
import { EgressRefused, allowlisted } from '../../../protocols/gateways/allowlisted-fetch.js'
import type { WebFetch } from '../../../protocols/gateways/allowlisted-fetch.js'
import { CALL_DEADLINE_MS, MAX_CALL_LOOKUPS, OFFCHAIN_LOOKUP, callFollowingLookups, revertData } from './lookup-following.js'
import { ASK_SMALLER_RANGE, HEX_BLOCK_NUMBER, LOG_RANGE_TOO_WIDE, MAX_LOG_BLOCKS, ethRpcRefusal, isProvenMethod, isUnprovenAbsence } from './eth-rpc-params.js'
import { leastGas } from './least-gas.js'
import { AnswerTooLarge, FIRST_PIECE_BLOCKS, REPLY_MARGIN_MS, TOO_SLOW, WHOLE_RETRY_MS, namedBlocks, readLogs, rangeTooLarge } from './log-reads.js'
import type { LogReadDeps } from './log-reads.js'
import { clipMessage } from '../../../protocols/verifier-host/protocol.js'
import { ETH_NETWORKS, MAX_ETH_RESULT_DEPTH, MAX_ETH_RESULT_NODES } from './eth-vocabulary.js'
import { displayEndpoint } from '../../../protocols/servers/endpoint-mask.js'
import { ASK_FEE_HISTORY_METHOD, ASK_LOGS_METHOD } from './light-client/server-ask.js'
import { SERVER_READ_METHODS } from './light-client/server-reads.js'
import { SERVER_LOG_BLOCKS } from '../../../protocols/servers/log-window.js'
import { serverTroublesOf } from './light-client/server-troubles.js'
import { tooOldToProve } from './light-client/helios-errors.js'
import { SEND_METHOD, SendFailure, createSingleSend } from './light-client/single-send.js'
import type { TunnelRoute } from '../../../protocols/verifier-host/protocol.js'
import type { EthTestNetwork } from './eth-vocabulary.js'
import type { LightClientState } from './light-client/protocol.js'
import type { LightClientNetwork } from './chain-params.js'

/**
 * Why an Ethereum request got no answer: `refused` for a method or parameters the host never serves, `unavailable` for a client that is off, unsynced or unreachable (a send has then reached no server),
 * `unverifiable` for an answer that failed its proof, `reverted` for a call the chain refused, `failed` for the rest. Of a send alone: `rejected` for a server that answered it will not take the transaction,
 * and `undetermined` for one that was sent and gave no usable answer, so the network may hold it.
 */
export type EthRpcFailure = 'refused' | 'unavailable' | 'unverifiable' | 'reverted' | 'failed' | 'rejected' | 'undetermined'

/** Who answered an Ethereum read. `proven`: the answer was checked against the consensus the light client follows, which not every method can be; `block` is the block it was read at, when that is known. */
export interface EthAnsweredBy {
  readonly provider: 'helios' | 'fixture'
  readonly proven: boolean
  readonly block?: number
  /** The network the answer is of (a test network, or Gnosis Chain); left out for mainnet. */
  readonly network?: EthTestNetwork | 'gnosis'
  /** How many pieces a log query was checked in, when it was more than one (`log-reads.ts`). */
  readonly pieces?: number
}

export type EthRpcReply =
  /** `offchainLookup`: the revert data of an EIP-3668 lookup that a call was told not to follow (`ccipRead` false); `result` is then null. */
  | { readonly ok: true, readonly result: unknown, readonly answeredBy: EthAnsweredBy, readonly offchainLookup?: string }
  /** `data`: the revert data of a `reverted` call. */
  | { readonly ok: false, readonly failure: EthRpcFailure, readonly reason: string, readonly data?: string }

/**
 * A read of Ethereum a page asked for, or `eth_sendRawTransaction`, sent once to one execution server and never retried (`light-client/single-send.ts`). `ccipRead` false: an `eth_call` that needs an offchain lookup
 * answers its revert data instead of following it. `network`: absent is mainnet; a test network is answered by its own light client, and `gnosis` by Gnosis Chain's. `unprovenHistory`: the caller asked for the answer with its
 * proof when there is one, so `eth_getLogs`, `eth_getTransactionByHash` and `eth_getTransactionReceipt`, which the light client cannot prove for blocks older than it follows, may be answered by the execution servers instead, marked unproven
 * (`EthAnsweredBy.proven` false); absent, only the light client answers.
 */
export interface EthRpcRequest {
  readonly kind: 'eth-rpc'
  readonly method: string
  readonly params: readonly unknown[]
  readonly route?: TunnelRoute
  readonly ccipRead?: boolean
  readonly network?: LightClientNetwork
  readonly deadlineMs?: number
  readonly unprovenHistory?: true
}

/** What answers a page's read: a light client's provider, the state it is in, and where a call's offchain lookups go. */
export interface EthSource {
  readonly provider: Eip1193Provider
  readonly status: () => LightClientState
  readonly ccipRequest: CcipRequest
  readonly by: EthAnsweredBy['provider']
  /** The same execution servers the light client uses, asked for the history it cannot prove (`serverReads`): their word, which proves nothing. Absent, nothing is asked of them. */
  readonly servers?: Eip1193Provider
}

export { CALL_DEADLINE_MS, MAX_CALL_LOOKUPS }

/** Where each method that names a block carries it; a method not listed names none. */
const BLOCK_PARAMETER: Readonly<Record<string, number>> = {
  eth_getBlockByNumber: 0, eth_getBalance: 1, eth_getTransactionCount: 1, eth_getCode: 1, eth_getStorageAt: 2, eth_call: 1, eth_estimateGas: 1, eth_createAccessList: 1, eth_getProof: 2
}

/**
 * The methods a page may ask for that the light client has no case for (checked in Helios's `lib.ts`), and the provider method the light client answers in their place: the
 * execution servers' own answer, which nothing checks. A fee estimate is no more than that already, as `eth_maxPriorityFeePerGas` is.
 */
const ASKED_OF_SERVERS: Readonly<Record<string, string>> = { eth_feeHistory: ASK_FEE_HISTORY_METHOD }

/** The method to give a light client for a page's `method`. */
const providerMethod = (method: string, source: EthSource): string => source.by === 'helios' && Object.hasOwn(ASKED_OF_SERVERS, method) ? ASKED_OF_SERVERS[method] as string : method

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
      if (value instanceof Uint8Array) return `0x${Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
      if (Array.isArray(value)) return value.map((item) => toJson(item, budget, depth + 1))
      return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => [key, toJson(item, budget, depth + 1)]))
    }
    default: return null
  }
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

const LOGGED_REASON_CHARS = 300
/** An address inside a sentence: it runs to a space, a quote or a closing bracket, less the mark that ends the sentence. */
const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)\]]*[^\s"'<>)\].,;:]/gi
/** An account, a hash or the data of a call: forty hex digits or more, which an error may quote from the person's read. */
const LONG_HEX = /\b(?:0x)?[0-9a-f]{40,}\b/gi

/**
 * A failure's reason as a log line may carry it. The light client has cleaned its own errors; what is left to hide is what a gateway or a server may quote: an address with
 * a key in it, shown as a server is everywhere else, and the accounts and data of the read. One line, cut at `LOGGED_REASON_CHARS`.
 */
function loggedReason (reason: string): string {
  const masked = reason.replace(URL_IN_TEXT, (address) => displayEndpoint(address)).replace(LONG_HEX, '0x…').replace(/[\s\p{Cc}]+/gu, ' ').trim()
  return masked.length > LOGGED_REASON_CHARS ? `${masked.slice(0, LOGGED_REASON_CHARS - 1)}…` : masked
}

/**
 * The one line a read that failed leaves in the log, which main's reworded reason for the page does not keep. A revert is the contract's answer, and a read the shell cancelled ended
 * as it asked. `servers` is what each execution server answered while the read was tried (a status or a code, rate limits first, each server masked), which Helios's own words,
 * the last server's refusal, would hide.
 */
function noteFailure (method: string, reply: EthRpcReply, cancelled: AbortSignal | undefined, servers: string | undefined): void {
  if (reply.ok || reply.failure === 'reverted' || cancelled?.aborted === true) return
  const words = loggedReason(reply.reason)
  console.error(`[verifier] an Ethereum read (${method}) failed: ${reply.failure}: ${servers === undefined ? words : `${servers} (${words})`}`)
}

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
  return { provider: 'helios', proven, ...network }
}

/** The methods whose `latest` is named by number before the read, so the block said is the block read. The estimate does so itself, and a block read answers its own number. */
const PINNED_AT_LATEST: ReadonlySet<string> = new Set(['eth_getBalance', 'eth_getTransactionCount', 'eth_getCode', 'eth_getStorageAt', 'eth_call', 'eth_getProof'])

/** `params` with a `latest` of a light client's read named by number. The head its status holds is up to a refresh old, and the client answers `latest` from a newer one. */
async function atNumber (method: string, params: readonly unknown[], source: EthSource): Promise<readonly unknown[]> {
  const index = BLOCK_PARAMETER[method]
  if (source.by !== 'helios' || index === undefined || !PINNED_AT_LATEST.has(method) || params[index] !== 'latest') return params
  const block = `0x${(await blockNumber('latest', source.provider)).toString(16)}`
  return params.map((param, at) => at === index ? block : param)
}

/** `eth_call`, following an offchain lookup (`lookup-following.ts`), every call of it pinned to one block. */
async function followedCall (params: readonly unknown[], source: EthSource, cancelled: AbortSignal | undefined): Promise<unknown> {
  const signal = cancelled === undefined ? AbortSignal.timeout(CALL_DEADLINE_MS) : AbortSignal.any([cancelled, AbortSignal.timeout(CALL_DEADLINE_MS)])
  const block = await blockNumber(params[1], source.provider)
  return await callFollowingLookups(source.provider, source.ccipRequest, { tx: params[0] as Record<string, string>, block, signal })
}

/** A gas quantity the light client gave, as a number: a hex string, a bigint or a safe integer; undefined for anything else. */
function gasOf (value: unknown): bigint | undefined {
  if (typeof value === 'bigint') return value
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : undefined
  return typeof value === 'string' && /^0x[0-9a-f]+$/i.test(value) ? BigInt(value) : undefined
}

/**
 * `eth_estimateGas`: the least gas limit the call succeeds at, which the light client's own estimate, the gas of a run with no limit, is not (`least-gas.ts`). The run and every try after it
 * are the light client's proven reads at one block. A call that fails at every limit is the page's `reverted`; a search that cannot end is logged, and the client's own estimate is given.
 */
async function estimatedGas (params: readonly unknown[], source: EthSource, cancelled: AbortSignal | undefined, budgetMs: number): Promise<{ readonly reply: EthRpcReply } | { readonly result: unknown, readonly block: bigint }> {
  const stop = AbortSignal.timeout(Math.max(0, budgetMs))
  const signal = cancelled === undefined ? stop : AbortSignal.any([cancelled, stop])
  const block = await blockNumber(params[1], source.provider)
  const at = `0x${block.toString(16)}`
  const tx = params[0] as Record<string, string>
  const bare = await source.provider.request({ method: 'eth_estimateGas', params: [tx, at], signal })
  const used = gasOf(bare)
  if (used === undefined) return { result: bare, block }
  const found = await leastGas({
    used,
    ...(tx['gas'] !== undefined && { named: BigInt(tx['gas']) }),
    tryAt: async (gas) => { await source.provider.request({ method: 'eth_call', params: [{ ...tx, gas: `0x${gas.toString(16)}` }, at], signal }) },
    mayTry: () => !signal.aborted
  })
  if (found.kind === 'fails') {
    const data = revertData(found.error)
    return { reply: { ok: false, failure: 'reverted', reason: 'the call reverted', ...(data !== undefined && { data }) } }
  }
  if (found.kind === 'unproven') {
    if (cancelled?.aborted !== true) console.error(`[verifier] no limit was shown to succeed for an Ethereum gas estimate, the light client's own is given (${loggedReason(found.why instanceof Error ? found.why.message : String(found.why))})`)
    return { result: bare, block }
  }
  return { result: `0x${found.gas.toString(16)}`, block }
}

/** The pieces of a log query are made from timings of this clock; a test stands its own in. */
const monotonicNow = (): number => performance.now()

/** When each source may be asked for a whole range again, on the clock of the pieces, after a request for one failed. Kept by the source's servers when it has them, so a source made again for each call (one that carries the call's own progress) shares what the first learned. */
const askedAgainAt = new WeakMap<object, number>()
const memoryOf = (source: EthSource): object => source.servers ?? source

/**
 * What asks the execution servers once for a whole range, for `readLogs`, or nothing while the last such request of this source was one they cannot answer: a server that caps ranges
 * would fail it for each range a page asks. The request is the light client's, through its own failover, and is waited on until `waitMs` or the call is cancelled. A wait that
 * ran out is `TOO_SLOW`: it says nothing of what the servers can answer, so it is not remembered and the pieces, six requests to the same paced server, are not asked in its place.
 */
function wholeRange (source: EthSource, cancelled: AbortSignal | undefined, now: () => number): LogReadDeps['whole'] {
  if ((askedAgainAt.get(memoryOf(source)) ?? Number.NEGATIVE_INFINITY) > now()) return undefined
  return async (filter, from, to, waitMs) => {
    const timeout = AbortSignal.timeout(waitMs)
    let why: string
    try {
      const signal = cancelled === undefined ? timeout : AbortSignal.any([cancelled, timeout])
      const blocks = namedBlocks(await source.provider.request({ method: ASK_LOGS_METHOD, params: [filter], signal }), from, to)
      if (blocks !== undefined) return blocks
      why = 'the list is not one of logs of the range'
    } catch (error) {
      if (cancelled?.aborted === true) return undefined
      if (timeout.aborted) {
        console.error('[verifier] no list of logs for a whole range came from the execution servers before the call\'s time ended')
        return TOO_SLOW
      }
      why = error instanceof Error ? error.message : String(error)
    }
    askedAgainAt.set(memoryOf(source), now() + WHOLE_RETRY_MS)
    console.error(`[verifier] the execution servers gave no usable list of logs for a whole range (${loggedReason(why)}); its pieces are asked of the light client alone for ${String(WHOLE_RETRY_MS / 1000)} s`)
    return undefined
  }
}

/**
 * The logs of a range wide enough to be asked in pieces (`log-reads.ts`), or the reply that says why they cannot be. Only a light client's answers are checked, so a
 * test endpoint's is a single request as ever. Block numbers past what a number holds are asked whole: no chain has them.
 */
async function pieceWiseLogs (filter: Record<string, unknown>, span: { readonly from: bigint, readonly to: bigint }, source: EthSource, by: EthAnsweredBy, startedAt: number, deadlineMs: number, cancelled: AbortSignal | undefined, now: () => number): Promise<EthRpcReply | undefined> {
  if (source.by !== 'helios' || span.to - span.from + 1n <= BigInt(FIRST_PIECE_BLOCKS) || span.to > BigInt(Number.MAX_SAFE_INTEGER)) return undefined
  const budget = { nodes: 1 }
  const whole = wholeRange(source, cancelled, now)
  const read = await readLogs(filter, Number(span.from), Number(span.to), startedAt, Math.max(0, deadlineMs - REPLY_MARGIN_MS), {
    request: async (piece) => await source.provider.request({ method: 'eth_getLogs', params: [piece] }),
    ready: async () => { await source.provider.request({ method: 'eth_getBlockByNumber', params: ['latest', false] }) },
    convert: (log) => toJson(log, budget, 1),
    now,
    ...(cancelled !== undefined && { cancelled }),
    ...(whole !== undefined && { whole })
  })
  return read.ok ? { ok: true, result: read.logs, answeredBy: { ...by, ...(read.pieces > 1 && { pieces: read.pieces }) } } : refused(read.reason)
}

/**
 * Whether the execution servers may be asked in place of the light client for `request`, and whether only they can answer it: a caller that asked for the answer with its proof, a read of
 * history the client cannot prove (`SERVER_READ_METHODS`) of mainnet through a client that has servers, within what a server answers at once. `alone`: a log range wider than the client is
 * asked at once, which it would refuse.
 */
function serverAsk (request: EthRpcRequest, source: EthSource): { readonly alone: boolean } | undefined {
  if (request.unprovenHistory !== true || source.servers === undefined || source.by !== 'helios') return undefined
  if ((request.network !== undefined && request.network !== 'mainnet') || !SERVER_READ_METHODS.has(request.method) || ethRpcRefusal(request.method, request.params) !== undefined) return undefined
  if (request.method !== 'eth_getLogs') return { alone: false }
  const { fromBlock, toBlock, blockHash } = (request.params[0] ?? {}) as { fromBlock?: unknown, toBlock?: unknown, blockHash?: unknown }
  if (blockHash !== undefined) return { alone: false }
  if (typeof fromBlock !== 'string' || typeof toBlock !== 'string' || !HEX_BLOCK_NUMBER.test(fromBlock) || !HEX_BLOCK_NUMBER.test(toBlock)) return { alone: false }
  const span = BigInt(toBlock) - BigInt(fromBlock) + 1n
  if (span > BigInt(SERVER_LOG_BLOCKS)) return undefined
  return { alone: span > BigInt(MAX_LOG_BLOCKS) }
}

/** `request` answered by the execution servers: their word, marked unproven, whatever the client could or could not check. */
async function fromServers (request: EthRpcRequest, source: EthSource, cancelled: AbortSignal | undefined): Promise<EthRpcReply> {
  try {
    cancelled?.throwIfAborted()
    const result = await (source.servers as Eip1193Provider).request({ method: request.method, params: request.params })
    return { ok: true, result: toJson(result, { nodes: 0 }), answeredBy: { provider: 'helios', proven: false } }
  } catch (error) {
    if (error instanceof AnswerTooLarge && request.method === 'eth_getLogs') return refused(rangeTooLarge())
    const reply = failed(error)
    noteFailure(request.method, reply, cancelled, serverTroublesOf(error))
    return reply
  }
}

/**
 * Answers a page's read of Ethereum from `source`; never throws, a refusal and a failure being replies. A caller that asked for proof (`unprovenHistory`) is answered by the light client where it
 * can prove the answer, and by the execution servers, marked unproven, for the history it cannot; any other caller is answered by the light client alone.
 */
export async function answerEthRpc (request: EthRpcRequest, source: EthSource, cancelled?: AbortSignal, now: () => number = monotonicNow): Promise<EthRpcReply> {
  const asks = serverAsk(request, source)
  if (asks?.alone === true) return await fromServers(request, source, cancelled)
  const reply = await answerProven(request, source, cancelled, now)
  // A light client that cannot answer says `unavailable`; a refusal of the request itself, or a revert, is not for the servers.
  if (reply.ok || asks === undefined || reply.failure !== 'unavailable') return reply
  if (request.method !== 'eth_getTransactionReceipt') return await fromServers(request, source, cancelled)
  // A receipt says a payment was made, so it is taken unproven only when the client was given it and its block is too old to prove: any other failure a later read of the client's may still answer.
  if (!tooOldToProve(reply.reason)) return reply
  const old = await fromServers(request, source, cancelled)
  // The client found the block of this transaction, so a server that has no receipt of it keeps none that old: that is no answer, never "not in a block".
  return old.ok && old.result === null ? reply : old
}

/**
 * The light client's answer to a page's read of Ethereum from `source`. The offchain lookups of a call end when `cancelled` fires; the light client's own
 * request cannot be taken back. `now` is the clock a log query paces its pieces by; the request's `deadlineMs` bounds what it starts.
 */
async function answerProven (request: EthRpcRequest, source: EthSource, cancelled: AbortSignal | undefined, now: () => number): Promise<EthRpcReply> {
  const startedAt = now()
  let result: unknown
  let by: EthAnsweredBy
  try {
    if (request.network !== undefined && request.network !== 'gnosis' && !ETH_NETWORKS.includes(request.network)) return refused(`${String(request.network)} is not a network this browser reads`)
    const refusal = ethRpcRefusal(request.method, request.params)
    if (refusal !== undefined) return refused(refusal)
    const { method } = request
    const params = await atNumber(method, withBlock(method, request.params), source)
    by = answeredBy({ ...request, params }, source)
    if (method === 'eth_getLogs') {
      const filter = params[0] as Record<string, unknown>
      const span = await logSpan(filter, source.provider)
      if (span !== undefined && 'refusal' in span) return refused(span.refusal)
      const pieces = span === undefined ? undefined : await pieceWiseLogs(filter, span, source, by, startedAt, request.deadlineMs ?? CALL_DEADLINE_MS, cancelled, now)
      if (pieces !== undefined) return pieces
    }
    if (method === 'eth_estimateGas') {
      const estimate = await estimatedGas(params, source, cancelled, (request.deadlineMs ?? CALL_DEADLINE_MS) - REPLY_MARGIN_MS)
      if ('reply' in estimate) return estimate.reply
      result = estimate.result
      by = answeredBy({ ...request, params: [params[0], `0x${estimate.block.toString(16)}`] }, source)
    } else if (method !== 'eth_call') {
      result = await source.provider.request({ method: providerMethod(method, source), params })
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
    const reply = failed(error)
    noteFailure(request.method, reply, cancelled, serverTroublesOf(error))
    return reply
  }
  if (isUnprovenAbsence(request.method, result)) by = { ...by, proven: false }
  const read = request.method === 'eth_getBlockByNumber' ? (result as { number?: unknown } | null)?.number : undefined
  if (source.by === 'helios' && by.block === undefined && typeof read === 'string' && HEX_BLOCK_NUMBER.test(read)) by = { ...by, block: Number(BigInt(read)) }
  try {
    return { ok: true, result: toJson(result, { nodes: 0 }), answeredBy: by }
  } catch (error) {
    if (error instanceof AnswerTooLarge && request.method === 'eth_getLogs') return refused(rangeTooLarge())
    return { ok: false, failure: 'failed', reason: clipMessage(error instanceof Error ? error.message : String(error)) }
  }
}
