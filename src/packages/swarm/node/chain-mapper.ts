// The Swarm node reaches the chain with JSON-RPC, and the browser answers it as the standard code of the chain: a request in, a call of one function
// of GNOSIS_NET_0_1 (src/standards/official/gnosis-net-0-1.json), and what the code returns put back as the response. Only what the node asks is served, and
// each method becomes the function of the same name; any other method, a malformed request or a batch is refused with a JSON-RPC error. An
// error is never -32000: the node reads that code as "I cannot cover this range", and replays the request against its own URL, which for
// a transaction is a second broadcast.
//
// Values convert as the standard's provider does, in reverse: a quantity of a request that the standard types as an integer (gas, nonce)
// becomes a number and data becomes bytes, and an answer's integers and bytes become quantities and hexadecimal.

import { MAX_CHAIN_BODY_CHARS, MAX_CHAIN_DATA_BYTES, MAX_CHAIN_FILTER_ADDRESSES, MAX_CHAIN_FILTER_TOPICS } from '../../../protocols/local-node/chain-limits.js'
import { CHAIN_FAILURES } from '../../../protocols/local-node/protocol.js'
import type { ChainFailure, ChainResult } from '../../../protocols/local-node/protocol.js'

/** The code the answers come from, a standard of the browser. Until a provider answers it, every call is `unavailable`. */
export const GNOSIS_NET_CODE = 'GNOSIS_NET_0_1'

/** The JSON-RPC methods served, each to the function of the same name of the code. */
const FUNCTION_OF: Readonly<Record<string, string>> = {
  eth_chainId: 'chainId',
  eth_blockNumber: 'blockNumber',
  eth_getBalance: 'getBalance',
  eth_getTransactionCount: 'getTransactionCount',
  eth_getCode: 'getCode',
  eth_call: 'call',
  eth_getLogs: 'getLogs',
  eth_getTransactionReceipt: 'getTransactionReceipt',
  eth_sendRawTransaction: 'sendRawTransaction'
}

/** The functions main answers for a node: nothing else is asked of the code. */
export const CHAIN_FUNCTIONS: ReadonlySet<string> = new Set(Object.values(FUNCTION_OF))

/** The widest `eth_getLogs` range the code answers; a wider one is refused here, as the code refuses it, so the node narrows its window. */
export const MAX_LOG_RANGE = 1024

/** What answers a function of the code: the router's own call in the browser, a stand-in in a test. */
export type ChainCall = (fn: string, args: readonly unknown[]) => Promise<ChainResult>

const PARSE_ERROR = -32700
const INVALID_REQUEST = -32600
const METHOD_NOT_FOUND = -32601
const INVALID_PARAMS = -32602
const INTERNAL_ERROR = -32603
/** EIP-1474's codes for a source that cannot answer, a call over a limit and a call refused: none is -32000. */
const FAILURE_CODES: Readonly<Record<ChainFailure, number>> = { unavailable: -32002, timeout: -32002, closed: -32002, denied: -32003, limit: -32005, invalid: INVALID_PARAMS }
/** geth's code for a call that reverted, which a caller reads the revert's data from. */
const REVERTED = 3

/** One wording per failure, naming the code in words. None says "range" or "limit" unless a range or a limit is the matter: the node narrows its window on those words. */
const FAILURE_WORDS: Readonly<Record<ChainFailure, string>> = {
  unavailable: 'unavailable: the chain source is not configured, or none answered',
  timeout: 'timeout: the chain source took too long',
  denied: 'denied: the chain source refused the call',
  limit: 'limit: too many calls, or an answer too large',
  invalid: 'invalid: the call is not one the chain source accepts',
  closed: 'closed: the call is no longer wanted'
}

type Id = number | string | null

/** A request the mapper could not make a call of: the code and words of the JSON-RPC error that answers it. */
class Refusal extends Error {
  constructor (readonly code: number, message: string) { super(message) }
}

interface Planned {
  readonly fn: string
  readonly args: readonly unknown[]
  /** Turns what the code answered into the JSON-RPC result, or into the error it is. */
  readonly answer: (value: unknown) => Answer
}
type Answer = { readonly result: unknown } | { readonly error: { readonly code: number, readonly message: string, readonly data?: string } }

const QUANTITY = /^0x(?:0|[1-9a-f][0-9a-f]*)$/i
const HEX = /^0x(?:[0-9a-f]{2})*$/i

const bad = (words: string): never => { throw new Refusal(INVALID_PARAMS, `invalid params: ${words}`) }
const wrong = (): never => { throw new Refusal(FAILURE_CODES.invalid, FAILURE_WORDS.invalid) }

const quantity = (value: number): string => `0x${value.toString(16)}`

function isRecord (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function paramsOf (raw: unknown, min: number, max: number): readonly unknown[] {
  const params = raw === undefined ? [] : raw
  if (!Array.isArray(params) || params.length < min || params.length > max) return bad(`expected ${min === max ? String(min) : `${String(min)} to ${String(max)}`} parameters`)
  return params
}

function text (value: unknown, what: string): string {
  return typeof value === 'string' ? value : bad(`${what} must be a string`)
}

/** A quantity of a request the standard types as an integer: a hexadecimal number that fits one a page can hold. */
function integerOf (value: unknown, what: string): number {
  if (typeof value !== 'string' || !QUANTITY.test(value)) return bad(`${what} must be a hexadecimal quantity`)
  const parsed = BigInt(value)
  return parsed <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(parsed) : bad(`${what} is too large`)
}

function bytesOf (value: unknown, what: string): Uint8Array {
  if (typeof value !== 'string' || !HEX.test(value)) return bad(`${what} must be hexadecimal data`)
  if (value.length > 2 + 2 * MAX_CHAIN_DATA_BYTES) return bad(`${what} must be at most ${String(MAX_CHAIN_DATA_BYTES)} bytes`)
  return Uint8Array.from(Buffer.from(value.slice(2), 'hex'))
}

/** A transaction of `eth_call`, in the standard's spelling: gas and the nonce as integers, the data as bytes. A field the standard has no place for is refused. */
function transactionOf (value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return bad('the transaction must be an object')
  const out: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(value)) {
    if (field === undefined || field === null) continue
    switch (key) {
      case 'from': case 'to': case 'gasPrice': case 'maxFeePerGas': case 'maxPriorityFeePerGas': case 'value': out[key] = text(field, key); break
      case 'gas': case 'nonce': out[key] = integerOf(field, key); break
      case 'data': case 'input': out['data'] = bytesOf(field, key); break
      default: return bad(`the transaction has no field ${JSON.stringify(key.slice(0, 40))}`)
    }
  }
  return out
}

/** The block a request names, left out when it names none: the standard reads that as the latest. */
function blockOf (params: readonly unknown[], at: number): string[] {
  const block = params[at]
  return block === undefined ? [] : [text(block, 'the block')]
}

function filterOf (value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return bad('the filter must be an object')
  for (const key of Object.keys(value)) if (!['address', 'fromBlock', 'toBlock', 'topics'].includes(key)) return bad(`the filter has no field ${JSON.stringify(key.slice(0, 40))}`)
  const filter: Record<string, unknown> = {
    fromBlock: value['fromBlock'] === undefined ? 'latest' : text(value['fromBlock'], 'fromBlock'),
    toBlock: value['toBlock'] === undefined ? 'latest' : text(value['toBlock'], 'toBlock')
  }
  const { address, topics } = value
  if (Array.isArray(address) && address.length > MAX_CHAIN_FILTER_ADDRESSES) return bad(`the filter must name at most ${String(MAX_CHAIN_FILTER_ADDRESSES)} addresses`)
  if (address !== undefined && address !== null) filter['address'] = typeof address === 'string' ? [address] : Array.isArray(address) ? address.map((one) => text(one, 'an address')) : bad('the address must be a string or a list')
  if (topics !== undefined && topics !== null) {
    if (!Array.isArray(topics)) return bad('the topics must be a list')
    if (topics.length > MAX_CHAIN_FILTER_TOPICS) return bad(`the filter must have at most ${String(MAX_CHAIN_FILTER_TOPICS)} topics`)
    filter['topics'] = topics.map((topic) => topic === null ? null : typeof topic === 'string' ? topic : bad('a topic that is a list is not served'))
  }
  return filter
}

/** Whether both ends of a range are block numbers and the range is wider than the standard answers. */
function tooWide (filter: Record<string, unknown>): boolean {
  const { fromBlock, toBlock } = filter as { fromBlock: string, toBlock: string }
  if (!QUANTITY.test(fromBlock) || !QUANTITY.test(toBlock)) return false
  return BigInt(toBlock) - BigInt(fromBlock) >= BigInt(MAX_LOG_RANGE)
}

const asQuantity = (value: unknown): Answer => ({ result: typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? quantity(value) : wrong() })
const asText = (value: unknown): Answer => ({ result: typeof value === 'string' ? value : wrong() })
const asHex = (value: unknown): string => value instanceof Uint8Array ? `0x${Buffer.from(value).toString('hex')}` : wrong()

function logOf (value: unknown): Record<string, unknown> {
  if (!isRecord(value) || !Array.isArray(value['topics'])) return wrong()
  const blockNumber = value['blockNumber']
  const logIndex = value['logIndex']
  if (typeof blockNumber !== 'number' || typeof logIndex !== 'number') return wrong()
  return {
    address: typeof value['address'] === 'string' ? value['address'] : wrong(),
    topics: value['topics'].map((topic: unknown) => typeof topic === 'string' ? topic : wrong()),
    data: asHex(value['data']),
    blockNumber: quantity(blockNumber),
    transactionHash: typeof value['transactionHash'] === 'string' ? value['transactionHash'] : wrong(),
    logIndex: quantity(logIndex),
    removed: value['removed'] === true
  }
}

/** The reason an ordinary revert carries (`Error(string)`), or undefined when the data is not that. */
function revertReason (data: string): string | undefined {
  if (!data.startsWith('0x08c379a0') || data.length < 10 + 128) return undefined
  const word = (at: number): number => Number(BigInt(`0x${data.slice(10 + at * 64, 10 + (at + 1) * 64)}`) & 0xffffn)
  const start = 10 + word(0) * 2 + 64
  const length = word(0) === 0x20 ? word(1) : 0
  const body = data.slice(start, start + length * 2)
  if (length === 0 || body.length !== length * 2) return undefined
  return Buffer.from(body, 'hex').toString('utf8').replace(/[^\x20-\x7e]/g, '?').slice(0, 200)
}

function answerOfCall (value: unknown): Answer {
  if (!isRecord(value)) return wrong()
  const { data, revert } = value
  const given = [data, revert].filter((one) => one !== null && one !== undefined)
  if (given.length !== 1) return wrong()
  if (data !== null && data !== undefined) return { result: asHex(data) }
  const raw = asHex(revert)
  const reason = revertReason(raw)
  return { error: { code: REVERTED, message: reason === undefined ? 'execution reverted' : `execution reverted: ${reason}`, data: raw } }
}

function receiptOf (value: unknown): Answer {
  if (value === null || value === undefined) return { result: null }
  if (!isRecord(value) || !Array.isArray(value['logs'])) return wrong()
  const { blockNumber, gasUsed, status } = value
  if (typeof blockNumber !== 'number' || typeof gasUsed !== 'number') return wrong()
  return {
    result: {
      transactionHash: typeof value['transactionHash'] === 'string' ? value['transactionHash'] : wrong(),
      blockHash: typeof value['blockHash'] === 'string' ? value['blockHash'] : wrong(),
      blockNumber: quantity(blockNumber),
      ...(typeof status === 'number' ? { status: quantity(status) } : {}),
      gasUsed: quantity(gasUsed),
      effectiveGasPrice: typeof value['effectiveGasPrice'] === 'string' ? value['effectiveGasPrice'] : wrong(),
      contractAddress: typeof value['contractAddress'] === 'string' ? value['contractAddress'] : null,
      logs: value['logs'].map(logOf)
    }
  }
}

/** The call a request makes and how its answer is read, or why it is refused. */
function plan (method: string, raw: unknown): Planned {
  switch (method) {
    case 'eth_chainId': paramsOf(raw, 0, 0); return { fn: 'chainId', args: [], answer: asQuantity }
    case 'eth_blockNumber': paramsOf(raw, 0, 0); return { fn: 'blockNumber', args: [], answer: asQuantity }
    case 'eth_getBalance': {
      const params = paramsOf(raw, 1, 2)
      return { fn: 'getBalance', args: [text(params[0], 'the address'), ...blockOf(params, 1)], answer: asText }
    }
    case 'eth_getTransactionCount': {
      const params = paramsOf(raw, 1, 2)
      return { fn: 'getTransactionCount', args: [text(params[0], 'the address'), ...blockOf(params, 1)], answer: asQuantity }
    }
    case 'eth_getCode': {
      const params = paramsOf(raw, 1, 2)
      return { fn: 'getCode', args: [text(params[0], 'the address'), ...blockOf(params, 1)], answer: (value) => ({ result: asHex(value) }) }
    }
    case 'eth_call': {
      const params = paramsOf(raw, 1, 2)
      return { fn: 'call', args: [transactionOf(params[0]), ...blockOf(params, 1)], answer: answerOfCall }
    }
    case 'eth_getLogs': {
      const filter = filterOf(paramsOf(raw, 1, 1)[0])
      if (tooWide(filter)) throw new Refusal(FAILURE_CODES.limit, `limit: a log range over ${String(MAX_LOG_RANGE)} blocks`)
      return { fn: 'getLogs', args: [filter], answer: (value) => ({ result: Array.isArray(value) ? value.map(logOf) : wrong() }) }
    }
    case 'eth_getTransactionReceipt': return { fn: 'getTransactionReceipt', args: [text(paramsOf(raw, 1, 1)[0], 'the hash')], answer: receiptOf }
    case 'eth_sendRawTransaction': return { fn: 'sendRawTransaction', args: [bytesOf(paramsOf(raw, 1, 1)[0], 'the transaction')], answer: asText }
    default: throw new Refusal(METHOD_NOT_FOUND, `the method ${JSON.stringify(method.slice(0, 60))} is not served`)
  }
}

const respond = (id: Id, body: { readonly result: unknown } | { readonly error: { readonly code: number, readonly message: string, readonly data?: string } }): string => JSON.stringify({ jsonrpc: '2.0', id, ...body })
const refuse = (id: Id, code: number, message: string): string => respond(id, { error: { code, message } })

/** The method a request names, or undefined when it is not one request that names one. */
export function requestedMethod (body: string): string | undefined {
  try {
    const request: unknown = JSON.parse(body)
    return isRecord(request) && typeof request['method'] === 'string' ? request['method'] : undefined
  } catch {
    return undefined
  }
}

/**
 * The response to one JSON-RPC request. It never throws: a request it cannot serve, and a call that fails, are errors in the response.
 * `call` is asked once per request, and `eth_sendRawTransaction` is never asked twice.
 */
export async function answerRpc (body: string, call: ChainCall): Promise<string> {
  // Before it is read: a request this long holds a datum the standard would refuse, and the call made of it would be as large.
  if (body.length > MAX_CHAIN_BODY_CHARS) return refuse(null, FAILURE_CODES.invalid, FAILURE_WORDS.invalid)
  let request: unknown
  try {
    request = JSON.parse(body)
  } catch {
    return refuse(null, PARSE_ERROR, 'parse error: the request is not JSON')
  }
  if (Array.isArray(request)) return refuse(null, INVALID_REQUEST, 'invalid request: a batch is not served')
  if (!isRecord(request) || typeof request['method'] !== 'string') return refuse(null, INVALID_REQUEST, 'invalid request: not a JSON-RPC request object')
  const rawId = request['id']
  const id: Id = typeof rawId === 'number' || typeof rawId === 'string' ? rawId : null
  let planned: Planned
  try {
    planned = plan(request['method'], request['params'])
  } catch (error) {
    if (error instanceof Refusal) return refuse(id, error.code, error.message)
    return refuse(id, INTERNAL_ERROR, 'internal error: the request could not be read')
  }
  let outcome: ChainResult
  try {
    outcome = await call(planned.fn, planned.args)
  } catch {
    outcome = { ok: false, failure: 'unavailable' }
  }
  if (!outcome.ok) {
    const failure: ChainFailure = CHAIN_FAILURES.includes(outcome.failure) ? outcome.failure : 'unavailable'
    return refuse(id, FAILURE_CODES[failure], FAILURE_WORDS[failure])
  }
  try {
    return respond(id, planned.answer(outcome.value))
  } catch (error) {
    return error instanceof Refusal ? refuse(id, error.code, error.message) : refuse(id, INTERNAL_ERROR, 'internal error: the answer could not be read')
  }
}
