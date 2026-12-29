// The Ethereum reads the package's client answers for a page, the one write it sends for it, and the shape each one's parameters
// must have. `answerEthRpc` refuses anything else before it asks the light client: another method that writes, one that names
// a block the client cannot prove, or a parameter large enough to be a request in its own right.

import { HEX_BLOCK_NUMBER } from './lookup-following.js'
import { MAX_ETH_METHOD, MAX_ETH_PARAMS } from './eth-vocabulary.js'
import { ASK_SMALLER_RANGE, LOG_RANGE_TOO_LARGE, LOG_RANGE_TOO_SLOW, LOG_RANGE_TOO_WIDE, MAX_LOG_BLOCKS } from '../../../main/standards/page-words.js'

export { ASK_SMALLER_RANGE, HEX_BLOCK_NUMBER, LOG_RANGE_TOO_LARGE, LOG_RANGE_TOO_SLOW, LOG_RANGE_TOO_WIDE, MAX_LOG_BLOCKS }

const ADDRESS = /^0x[0-9a-f]{40}$/i
const HASH = /^0x[0-9a-f]{64}$/i
const HEX_DATA = /^0x(?:[0-9a-f]{2})*$/i
/** A quantity of at most 256 bits (64 hex digits), without leading zeros. The standard modules hold an amount to the same form (`QUANTITY`, src/standards/type-spec.ts); a test keeps the two together. */
export const HEX_QUANTITY = /^0x(?:0|[1-9a-f][0-9a-f]{0,63})$/i
const NAMED_BLOCKS: ReadonlySet<unknown> = new Set(['latest', 'finalized', 'safe', 'earliest'])

/** The most bytes of call data or input a call may carry. */
export const MAX_CALL_DATA_BYTES = 128 * 1024
/** The most addresses, topic positions and alternatives per position a log query may name (its widest span of blocks is `MAX_LOG_BLOCKS`). */
export const MAX_LOG_ADDRESSES = 32
export const MAX_LOG_TOPICS = 4
export const MAX_TOPIC_ALTERNATIVES = 32
const MAX_FEE_HISTORY_BLOCKS = 1024
const MAX_PROOF_KEYS = 32
const MAX_PERCENTILES = 16

type Check = (value: unknown) => boolean

function isRecord (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const isAddress: Check = (value) => typeof value === 'string' && ADDRESS.test(value)
const isHash: Check = (value) => typeof value === 'string' && HASH.test(value)
const isQuantity: Check = (value) => typeof value === 'string' && HEX_QUANTITY.test(value)
/** A block by number or by name; `pending` is a block no light client has proved. */
export const isBlockTag: Check = (value) => NAMED_BLOCKS.has(value) || (typeof value === 'string' && HEX_BLOCK_NUMBER.test(value))
const isCallData: Check = (value) => typeof value === 'string' && value.length <= 2 + 2 * MAX_CALL_DATA_BYTES && HEX_DATA.test(value)
const isFlag: Check = (value) => typeof value === 'boolean'
/** A signed transaction: at least a byte, at most as many as call data may carry. */
const isRawTransaction: Check = (value) => isCallData(value) && (value as string).length > 2

const TX_FIELDS: Readonly<Record<string, Check>> = {
  from: isAddress, to: isAddress, gas: isQuantity, gasPrice: isQuantity, maxFeePerGas: isQuantity, maxPriorityFeePerGas: isQuantity, value: isQuantity, nonce: isQuantity, data: isCallData, input: isCallData
}

/** A transaction to simulate: only the fields below, each well formed. */
const isTransaction: Check = (value) => isRecord(value) && Object.entries(value).every(([key, field]) => Object.hasOwn(TX_FIELDS, key) && TX_FIELDS[key]?.(field) === true)

const isFeeHistoryCount: Check = (value) => isQuantity(value) && BigInt(value as string) >= 1n && BigInt(value as string) <= BigInt(MAX_FEE_HISTORY_BLOCKS)
const isPercentiles: Check = (value) => Array.isArray(value) && value.length <= MAX_PERCENTILES && value.every((p, i) => typeof p === 'number' && p >= 0 && p <= 100 && (i === 0 || p >= (value[i - 1] as number)))
const isProofKeys: Check = (value) => Array.isArray(value) && value.length <= MAX_PROOF_KEYS && value.every(isHash)

function isTopicPosition (value: unknown): boolean {
  return value === null || isHash(value) || (Array.isArray(value) && value.length <= MAX_TOPIC_ALTERNATIVES && value.every(isHash))
}

const LOG_FIELDS: ReadonlySet<string> = new Set(['fromBlock', 'toBlock', 'blockHash', 'address', 'topics'])

/** A log query's shape. How wide its block range is cannot be told from the shape when an end is a name, so `eth-rpc.ts` checks that. */
const isLogFilter: Check = (value) => {
  if (!isRecord(value) || !Object.keys(value).every((key) => LOG_FIELDS.has(key))) return false
  const { fromBlock, toBlock, blockHash, address, topics } = value
  if (blockHash !== undefined && (!isHash(blockHash) || fromBlock !== undefined || toBlock !== undefined)) return false
  if (fromBlock !== undefined && !isBlockTag(fromBlock)) return false
  if (toBlock !== undefined && !isBlockTag(toBlock)) return false
  if (address !== undefined && !isAddress(address) && !(Array.isArray(address) && address.length <= MAX_LOG_ADDRESSES && address.every(isAddress))) return false
  return topics === undefined || (Array.isArray(topics) && topics.length <= MAX_LOG_TOPICS && topics.every(isTopicPosition))
}

interface ParamSpec {
  readonly required: readonly (readonly [string, Check])[]
  readonly optional?: readonly (readonly [string, Check])[]
}

const NONE: ParamSpec = { required: [] }
const ADDRESS_AT_BLOCK: ParamSpec = { required: [['address', isAddress]], optional: [['block', isBlockTag]] }

const READ_SPECS: Readonly<Record<string, ParamSpec>> = {
  eth_chainId: NONE,
  eth_blockNumber: NONE,
  eth_gasPrice: NONE,
  eth_maxPriorityFeePerGas: NONE,
  eth_getBlockByNumber: { required: [['block', isBlockTag], ['full transactions', isFlag]] },
  eth_getBlockByHash: { required: [['hash', isHash], ['full transactions', isFlag]] },
  eth_getBalance: ADDRESS_AT_BLOCK,
  eth_getTransactionCount: ADDRESS_AT_BLOCK,
  eth_getCode: ADDRESS_AT_BLOCK,
  eth_getStorageAt: { required: [['address', isAddress], ['slot', (v) => isHash(v) || isQuantity(v)]], optional: [['block', isBlockTag]] },
  eth_call: { required: [['transaction', isTransaction]], optional: [['block', isBlockTag]] },
  eth_estimateGas: { required: [['transaction', isTransaction]], optional: [['block', isBlockTag]] },
  eth_createAccessList: { required: [['transaction', isTransaction]], optional: [['block', isBlockTag]] },
  eth_feeHistory: { required: [['block count', isFeeHistoryCount], ['newest block', isBlockTag]], optional: [['percentiles', isPercentiles]] },
  eth_getTransactionByHash: { required: [['hash', isHash]] },
  eth_getTransactionReceipt: { required: [['hash', isHash]] },
  eth_getLogs: { required: [['filter', isLogFilter]] },
  eth_getProof: { required: [['address', isAddress], ['storage keys', isProofKeys]], optional: [['block', isBlockTag]] }
}

/** The methods a page may send through: a signed transaction, put on the network by `light-client/single-send.ts` and by nothing else. */
const WRITE_SPECS: Readonly<Record<string, ParamSpec>> = {
  eth_sendRawTransaction: { required: [['raw transaction', isRawTransaction]] }
}

/** The methods a page may read through. Nothing here changes any state, and a broadcast is not among them. */
export const ETH_READ_METHODS: readonly string[] = Object.keys(READ_SPECS)

/** The methods a page may write through, apart from the reads. */
export const ETH_WRITE_METHODS: readonly string[] = Object.keys(WRITE_SPECS)

/**
 * The methods whose answer the light client checks against the consensus it follows. Any other is reported unproven, whether or
 * not the client checks it: the safe direction when a page decides what to trust by this flag. A fee estimate is derived from the execution server asked.
 * A log query is proven present, never complete: the client checks each log it is given against the receipts of its block, and cannot know of a log a server left out
 * (the same trust `.og` gives it). The answer of the execution servers for history the client cannot reach is marked unproven apart from this (`serverAsk`).
 */
const PROVEN_METHODS: ReadonlySet<string> = new Set([
  'eth_chainId', 'eth_blockNumber', 'eth_getBlockByNumber', 'eth_getBlockByHash', 'eth_getBalance', 'eth_getTransactionCount', 'eth_getCode',
  'eth_getStorageAt', 'eth_call', 'eth_estimateGas', 'eth_getTransactionByHash', 'eth_getTransactionReceipt', 'eth_getLogs'
])

/** The lookups whose answer of nothing is a server's word: a light client can check what it is shown, never that a transaction or a block does not exist. */
const LOOKUP_METHODS: ReadonlySet<string> = new Set(['eth_getBlockByNumber', 'eth_getBlockByHash', 'eth_getTransactionByHash', 'eth_getTransactionReceipt'])

export function isUnprovenAbsence (method: string, result: unknown): boolean {
  return (result === null || result === undefined) && LOOKUP_METHODS.has(method)
}

export function isProvenMethod (method: string): boolean {
  return PROVEN_METHODS.has(method)
}

/** Why the host will not answer `method` with `params`, or undefined when it will. */
export function ethRpcRefusal (method: string, params: readonly unknown[]): string | undefined {
  if (method.length > MAX_ETH_METHOD) return `a method name is at most ${String(MAX_ETH_METHOD)} characters`
  if (params.length > MAX_ETH_PARAMS) return `${method} takes at most ${String(MAX_ETH_PARAMS)} parameters, not ${String(params.length)}`
  const spec = Object.hasOwn(READ_SPECS, method) ? READ_SPECS[method] : Object.hasOwn(WRITE_SPECS, method) ? WRITE_SPECS[method] : undefined
  if (spec === undefined) return `${method} is not an Ethereum read this browser answers`
  const optional = spec.optional ?? []
  if (params.length < spec.required.length || params.length > spec.required.length + optional.length) return `${method} takes ${String(spec.required.length)} to ${String(spec.required.length + optional.length)} parameters, not ${String(params.length)}`
  const named = [...spec.required, ...optional]
  for (const [index, value] of params.entries()) {
    const [name, check] = named[index] as readonly [string, Check]
    if (!check(value)) return `${method}: the ${name} is not valid`
  }
  return undefined
}
