// The EIP-1193 mapping of `window.ethereum`: one request in, a plan out. Pure: no I/O, no clock, no key. The plan names the
// work in the wallet's own terms (an address check, a signature, a send) and `./ethereum.ts` carries it out as steps the browser
// does as the page's own calls. Everything the page controls is checked here, before any of that runs.

/** The error a dApp is thrown (EIP-1193's `ProviderRpcError`): a number the libraries branch on, and words. */
export class ProviderRpcError extends Error {
  readonly code: number
  /** What a library decodes the failure from (an execution revert's return data, as hexadecimal); absent for every other error. */
  readonly data?: string
  constructor (code: number, message: string, data?: string) {
    super(message)
    this.name = 'ProviderRpcError'
    this.code = code
    if (data !== undefined) this.data = data
  }
}

export const userRejected = (): ProviderRpcError => new ProviderRpcError(4001, 'User rejected the request.')
export const unauthorized = (): ProviderRpcError => new ProviderRpcError(4100, 'The requested method and/or account has not been authorized by the user.')
export const unsupportedMethod = (): ProviderRpcError => new ProviderRpcError(4200, 'The Provider does not support the requested method.')
export const disconnected = (): ProviderRpcError => new ProviderRpcError(4900, 'The provider is disconnected.')
export const unrecognizedChain = (): ProviderRpcError => new ProviderRpcError(4902, 'Unrecognized chain ID. Try adding the chain using wallet_addEthereumChain first.')
export const methodNotFound = (): ProviderRpcError => new ProviderRpcError(-32601, 'The method does not exist or is not available.')
export const invalidParams = (words: string): ProviderRpcError => new ProviderRpcError(-32602, words)
export const internalError = (): ProviderRpcError => new ProviderRpcError(-32603, 'Internal error')
/** EIP-1474's "Transaction rejected": the network refused a transaction that was signed. `words` say what was wrong, and are a closed sentence the browser wrote, never a server's text. */
export const transactionRejected = (words?: string): ProviderRpcError => new ProviderRpcError(-32003, words === undefined ? 'Transaction rejected.' : `Transaction rejected: ${words}.`)
export const requestLimit = (): ProviderRpcError => new ProviderRpcError(-32005, 'Too many requests.')

// The errors EIP-5792 adds for a batch of calls. Their words never carry what the page wrote.
export const unsupportedCapability = (): ProviderRpcError => new ProviderRpcError(5700, 'The request needs a capability this browser does not have.')
export const unsupportedChainId = (): ProviderRpcError => new ProviderRpcError(5710, 'The request is for a chain other than the one this browser is on.')
export const duplicateCallsId = (): ProviderRpcError => new ProviderRpcError(5720, 'A batch with this id was already sent.')
export const unknownCallsId = (): ProviderRpcError => new ProviderRpcError(5730, 'This batch id is not known.')
export const callsTooLarge = (): ProviderRpcError => new ProviderRpcError(5740, 'A batch holds at most eight calls.')
export const atomicityNotSupported = (): ProviderRpcError => new ProviderRpcError(5760, 'This browser sends the calls one after another and cannot send them atomically.')

/** What a refusal of the browser's own call is to a dApp. `denied` is the person's Reject, or a grant taken away under the call. */
export function errorOfOrivon (code: string): ProviderRpcError {
  switch (code) {
    case 'denied': case 'closed': case 'revoked': return userRejected()
    case 'invalid': return invalidParams('The request was refused: check its parameters.')
    case 'unavailable': return disconnected()
    case 'limit': return requestLimit()
    default: return internalError()
  }
}

/**
 * The chain `planRequest` holds a request against when its caller names none: Ethereum mainnet. The browser names the chain the wallet sends on (what its Ethereum
 * reads answer to `chainId`) for every page, connected or not, and reads it only for the requests `asksChain` lists, so nothing here guesses one.
 */
export const MAINNET = 1

export const chainIdHex = (chain: number): string => `0x${chain.toString(16)}`

/**
 * The requests that are held against the chain the page is told, so a caller that has to read it reads it for these and for no other. A read of the chain
 * (`eth_call`, `eth_estimateGas`) is held against it by the handler, once the origin is connected, from the `chainId` the plan carries: a page that holds
 * no connection makes no read.
 */
const CHAIN_METHODS: ReadonlySet<string> = new Set(['eth_chainId', 'net_version', 'wallet_switchEthereumChain', 'wallet_addEthereumChain', 'wallet_getCapabilities', 'wallet_sendCalls'])

export const asksChain = (method: string): boolean => CHAIN_METHODS.has(method)

/** The work a request asks for. A `value` plan is answered with no grant and no call. */
export type EthereumPlan =
  | { readonly kind: 'value', readonly value: unknown }
  /** `eth_chainId` and `net_version`: the chain the page is told and how it is written (hexadecimal, or decimal text). They need no grant; the handler notes what the page was told, so a later change of chain is measured against it. */
  | { readonly kind: 'chain', readonly chain: number, readonly value: string }
  /** `eth_accounts`: the addresses already given to this origin, or none. It never starts a connect, not even a silent one. */
  | { readonly kind: 'accounts' }
  /** `eth_requestAccounts` and `wallet_requestPermissions`: connect, then answer in the form asked. */
  | { readonly kind: 'connect', readonly answer: 'accounts' | 'permissions' }
  | { readonly kind: 'permissions' }
  | { readonly kind: 'revoke' }
  | { readonly kind: 'sign-message', readonly address: string, readonly message: Uint8Array }
  | { readonly kind: 'sign-typed', readonly address: string, readonly typedData: string }
  /** `transaction` is the argument of `ETH_0_1.signTransaction`; `from` is what the page named, to be held against the address this origin was given. */
  | { readonly kind: 'send', readonly transaction: Readonly<Record<string, unknown>>, readonly from: string | undefined }
  /** A read of the chain, made through `ETH_NET_0_1_READONLY` once the origin is connected: `fn` and `args` are the module's, `shape` says how its answer is turned back into JSON-RPC (`readResult`). */
  | { readonly kind: 'read', readonly fn: string, readonly args: readonly unknown[], readonly shape: ReadShape, readonly chainId?: number }
  /** `wallet_getCapabilities` (EIP-5792): what this browser does for each chain it serves, to be told once `address` is held against the address this origin was given. */
  | { readonly kind: 'capabilities', readonly address: string, readonly result: Readonly<Record<string, unknown>> }
  /** `wallet_sendCalls`: the batch as the argument of `ETH_0_1.sendSeries`; `id` is the one the site chose, and `from` is to be held as a send's is. */
  | { readonly kind: 'send-calls', readonly id: string | undefined, readonly from: string | undefined, readonly series: SeriesAsk }
  /** `wallet_getCallsStatus` and `wallet_showCallsStatus`: a batch by the id the page holds. */
  | { readonly kind: 'calls-status', readonly id: string }
  | { readonly kind: 'show-calls', readonly id: string }

/** The calls of a batch as the steps of a series: no gas, label or condition, since EIP-5792 has none. */
export interface SeriesAsk {
  readonly chainId: number
  readonly steps: readonly { readonly to: string, readonly data?: Uint8Array, readonly value?: string }[]
}

export interface EthereumRequest {
  readonly method: string
  readonly params?: unknown
}

/** Methods the door names and refuses, so a dApp reads that it is not supported rather than that it does not exist. */
const REFUSED_4200: ReadonlySet<string> = new Set(['eth_sign', 'eth_signTransaction', 'eth_getEncryptionPublicKey', 'eth_decrypt', 'wallet_watchAsset', 'eth_subscribe'])

export const MAX_MESSAGE_BYTES = 65_536
export const MAX_TYPED_DATA_CHARS = 65_536
const MAX_DATA_BYTES = 65_536

const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const HEX_BYTES = /^0x(?:[0-9a-fA-F]{2})*$/
const QUANTITY = /^0x[0-9a-fA-F]{1,64}$/

export const isAddress = (value: unknown): value is string => typeof value === 'string' && ADDRESS.test(value)

/** Addresses are compared without case: a dApp may hold the checksummed form or the lower-case one. */
export const sameAddress = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase()

export function bytesOfHex (text: string): Uint8Array {
  const bytes = new Uint8Array((text.length - 2) / 2)
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = parseInt(text.slice(2 + index * 2, 4 + index * 2), 16)
  return bytes
}

export const hexOfBytes = (bytes: Uint8Array): string => `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`

export const hexOfNumber = (value: number): string => `0x${value.toString(16)}`

function paramList (params: unknown, length: number): readonly unknown[] {
  if (!Array.isArray(params) || params.length !== length) throw invalidParams(`Expected ${String(length)} parameter${length === 1 ? '' : 's'}.`)
  return params as readonly unknown[]
}

function addressParam (value: unknown, name: string): string {
  if (!isAddress(value)) throw invalidParams(`${name} must be an address.`)
  return value
}

/** `personal_sign`: a 0x-prefixed hex string is bytes, anything else is the text, as the wallets that came before this one read it. */
function messageParam (value: unknown): Uint8Array {
  if (typeof value !== 'string') throw invalidParams('The message must be a string.')
  const bytes = value.startsWith('0x') && HEX_BYTES.test(value) ? bytesOfHex(value) : new TextEncoder().encode(value)
  if (bytes.length > MAX_MESSAGE_BYTES) throw invalidParams('The message is too long.')
  return bytes
}

function typedDataParam (value: unknown): string {
  let text: string
  if (typeof value === 'string') text = value
  else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    try { text = JSON.stringify(value) } catch { throw invalidParams('The typed data could not be read.') }
  } else throw invalidParams('The typed data must be an object or its JSON.')
  if (text.length === 0 || text.length > MAX_TYPED_DATA_CHARS) throw invalidParams('The typed data is empty or too long.')
  return text
}

/**
 * Whether the typed data hashes the same as version 3 and as version 4: no list in any type or value, and every field each struct declares given. Only then is data
 * asked for as version 3, or in the older two-parameter form, signed by the one signer there is.
 */
function sameInBothVersions (typedData: string): boolean {
  let data: unknown
  try { data = JSON.parse(typedData) } catch { return false }
  if (!isRecord(data) || !isRecord(data['types']) || typeof data['primaryType'] !== 'string') return false
  const types = data['types']
  if (!Object.values(types).every((fields) => Array.isArray(fields) && fields.every((field) => isRecord(field) && typeof field['type'] === 'string' && !field['type'].includes('[')))) return false
  const whole = (type: string, value: unknown, depth: number): boolean => {
    if (value === undefined || value === null || Array.isArray(value) || depth > 16) return false
    if (!Object.hasOwn(types, type)) return true
    return isRecord(value) && (types[type] as ReadonlyArray<{ name?: unknown, type: string }>).every((field) => typeof field.name === 'string' && whole(field.type, value[field.name], depth + 1))
  }
  return whole('EIP712Domain', data['domain'] ?? {}, 0) && (data['primaryType'] === 'EIP712Domain' || whole(data['primaryType'], data['message'], 0))
}

/** `eth_signTypedData_v3` and `eth_signTypedData` as `[address, data]`. The first form of all, a list of named values, is another hash. */
function olderTypedPlan (params: unknown): EthereumPlan {
  const [address, typedData] = paramList(params, 2)
  if (Array.isArray(address) || Array.isArray(typedData)) throw unsupportedMethod()
  const text = typedDataParam(typedData)
  const signer = addressParam(address, 'The account')
  if (!sameInBothVersions(text)) throw unsupportedMethod()
  return { kind: 'sign-typed', address: signer, typedData: text }
}

function whole (value: unknown, name: string): number {
  if (typeof value !== 'string' || !QUANTITY.test(value)) throw invalidParams(`${name} must be a hexadecimal quantity.`)
  const number = BigInt(value)
  if (number > BigInt(Number.MAX_SAFE_INTEGER)) throw invalidParams(`${name} is too large.`)
  return Number(number)
}

function quantity (value: unknown, name: string): string {
  if (typeof value !== 'string' || !QUANTITY.test(value)) throw invalidParams(`${name} must be a hexadecimal quantity.`)
  return value
}

const TRANSACTION_TYPES: ReadonlySet<string> = new Set(['0x0', '0x00', '0x1', '0x01', '0x2', '0x02'])
/** The fields of the kinds of transaction no wallet key of this browser signs. */
const UNSIGNED_KINDS: Readonly<Record<string, string>> = {
  blobs: 'A blob transaction is not supported.',
  blobVersionedHashes: 'A blob transaction is not supported.',
  maxFeePerBlobGas: 'A blob transaction is not supported.',
  authorizationList: 'A set-code transaction is not supported.'
}
const NO_VALUE = (value: unknown): boolean => value === undefined || value === null

/** Whether an access list names anything, refusing what is not one. */
function listsReads (value: unknown): boolean {
  const entries: unknown[] | undefined = Array.isArray(value) ? value : undefined
  if (entries === undefined || !entries.every((entry) => isRecord(entry) && isAddress(entry['address']) && Array.isArray(entry['storageKeys']) && entry['storageKeys'].every((key) => typeof key === 'string' && BLOCK_HASH.test(key)))) throw invalidParams('The access list must name addresses and their storage keys.')
  return entries.length > 0
}

/** The argument of `signTransaction` from a dApp's transaction object. The Crypto fills nonce, gas and fees it was not given, and checks the chain. */
function transactionParam (value: unknown): { transaction: Record<string, unknown>, from: string | undefined } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalidParams('The transaction must be an object.')
  const given = value as Record<string, unknown>
  const known = ['from', 'to', 'gas', 'gasLimit', 'gasPrice', 'maxFeePerGas', 'maxPriorityFeePerGas', 'value', 'data', 'input', 'nonce', 'chainId', 'type', 'accessList']
  for (const key of Object.keys(given)) if (!known.includes(key) && !NO_VALUE(given[key])) throw invalidParams(Object.hasOwn(UNSIGNED_KINDS, key) ? UNSIGNED_KINDS[key] as string : `The transaction field ${key.slice(0, 40)} is not supported.`)
  const out: Record<string, unknown> = {}
  const from = NO_VALUE(given['from']) ? undefined : addressParam(given['from'], 'from')
  if (!NO_VALUE(given['to'])) out['to'] = addressParam(given['to'], 'to')
  if (!NO_VALUE(given['gas']) && !NO_VALUE(given['gasLimit'])) throw invalidParams('Name the gas once.')
  const gas = NO_VALUE(given['gas']) ? given['gasLimit'] : given['gas']
  if (!NO_VALUE(gas)) out['gas'] = whole(gas, 'gas')
  for (const key of ['gasPrice', 'maxFeePerGas', 'maxPriorityFeePerGas', 'value']) if (!NO_VALUE(given[key])) out[key] = quantity(given[key], key)
  if (!NO_VALUE(given['nonce'])) out['nonce'] = whole(given['nonce'], 'nonce')
  if (!NO_VALUE(given['chainId'])) out['chainId'] = whole(given['chainId'], 'chainId')
  if (!NO_VALUE(given['type']) && !(typeof given['type'] === 'string' && TRANSACTION_TYPES.has(given['type']))) throw invalidParams('Only legacy, access list and fee-market transactions are supported.')
  // An access list only pays ahead for reads, so the transaction is signed without it. The gas the page counted was for it, and is estimated again.
  if (!NO_VALUE(given['accessList']) && listsReads(given['accessList'])) delete out['gas']
  const data = NO_VALUE(given['data']) ? given['input'] : given['data']
  if (!NO_VALUE(given['data']) && !NO_VALUE(given['input']) && String(given['data']).toLowerCase() !== String(given['input']).toLowerCase()) throw invalidParams('data and input differ.')
  if (!NO_VALUE(data)) {
    if (typeof data !== 'string' || !HEX_BYTES.test(data)) throw invalidParams('The data must be hexadecimal bytes.')
    const bytes = bytesOfHex(data)
    if (bytes.length > MAX_DATA_BYTES) throw invalidParams('The data is too long.')
    if (bytes.length > 0) out['data'] = bytes
  }
  return { transaction: out, from }
}

/** `[{ eth_accounts: {} }]`, the one permission this door has. A request for it beside others is granted it; one for others alone, or a revoke naming another, is not served. */
function permissionParam (params: unknown, others: 'left-out' | 'refused'): void {
  const [entry] = paramList(params, 1)
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw invalidParams('Expected a permission request object.')
  const names = Object.keys(entry)
  if (names.length === 0) throw invalidParams('Name a permission.')
  if (others === 'left-out' ? !names.includes('eth_accounts') : names.some((name) => name !== 'eth_accounts')) throw unsupportedMethod()
}

/** A chain id as EIP-3326 and EIP-5792 write it: hexadecimal with no leading zeros. */
function chainQuantity (chainId: unknown): number {
  if (typeof chainId !== 'string' || !/^0x[1-9a-fA-F][0-9a-fA-F]{0,15}$/.test(chainId)) throw invalidParams('chainId must be a hexadecimal string without leading zeros.')
  return Number(BigInt(chainId))
}

/** `[{ chainId: '0x1' }]` (EIP-3326): the chain asked for, as a number. */
function chainParam (params: unknown): number {
  const [entry] = paramList(params, 1)
  return chainQuantity(typeof entry === 'object' && entry !== null ? (entry as { chainId?: unknown }).chainId : undefined)
}

/** How a read's answer is turned back into what a JSON-RPC node answers. */
export type ReadShape = 'quantity' | 'text' | 'bytes' | 'call' | 'block' | 'transaction' | 'receipt' | 'logs' | 'fee-history'

const BLOCK_TAGS: ReadonlySet<string> = new Set(['latest', 'safe', 'finalized'])
const BLOCK_HASH = /^0x[0-9a-fA-F]{64}$/

/** A parameter list of `min` to `max` entries; a missing list is an empty one. */
function paramRange (params: unknown, min: number, max: number): readonly unknown[] {
  const list = params === undefined ? [] : params
  if (!Array.isArray(list) || list.length < min || list.length > max) {
    throw invalidParams(min === max ? `Expected ${String(min)} parameter${min === 1 ? '' : 's'}.` : `Expected ${String(min)} to ${String(max)} parameters.`)
  }
  return list as readonly unknown[]
}

/**
 * A block, as the module reads one: a tag, a number or a hash. A light client sees no mempool, so `pending` reads as `latest`; `earliest`
 * is block 0; EIP-1898's object names a number or a hash. Left out, the module reads `latest`.
 */
function blockParam (value: unknown): string {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const keys = Object.keys(value)
    const named = (value as { blockNumber?: unknown, blockHash?: unknown })
    if (keys.length === 1 && keys[0] === 'blockNumber') return blockParam(named.blockNumber)
    if (keys.length === 1 && keys[0] === 'blockHash') return blockParam(named.blockHash)
    throw invalidParams('A block object names a blockNumber or a blockHash.')
  }
  if (typeof value === 'string') {
    if (BLOCK_TAGS.has(value)) return value
    if (value === 'pending') return 'latest'
    if (value === 'earliest') return '0x0'
    if (BLOCK_HASH.test(value)) return value
    if (QUANTITY.test(value)) return hexOfNumber(whole(value, 'The block'))
  }
  throw invalidParams('The block must be a tag, a hexadecimal number or a block hash.')
}

const optionalBlock = (value: unknown): readonly string[] => value === undefined ? [] : [blockParam(value)]

/** `[transaction, block, overrides]`: an empty object in the third place changes nothing, and state overrides are not served. */
function callParams (params: unknown): readonly unknown[] {
  const list = paramRange(params, 1, 3)
  const overrides = list[2]
  if (!NO_VALUE(overrides) && !(isRecord(overrides) && Object.keys(overrides).length === 0)) throw invalidParams('State overrides are not supported.')
  return list
}

/** The transaction object of `eth_call` and `eth_estimateGas`: the fields the module reads, from the one a dApp builds. */
function callParam (value: unknown): { readonly call: Record<string, unknown>, readonly chainId: number | undefined } {
  const { transaction, from } = transactionParam(value)
  const { chainId, ...rest } = transaction
  return { call: from === undefined ? rest : { ...rest, from }, chainId: chainId as number | undefined }
}

const read = (fn: string, args: readonly unknown[], shape: ReadShape, chainId?: number): EthereumPlan => ({ kind: 'read', fn, args, shape, ...(chainId === undefined ? {} : { chainId }) })

function hashParam (value: unknown, name: string): string {
  if (typeof value !== 'string' || !BLOCK_HASH.test(value)) throw invalidParams(`${name} must be a 32-byte hash.`)
  return value
}

const MAX_TOPIC_CHOICES = 32

/** One position of `topics`: a topic, null for any, or a choice of topics. A choice of one is that topic, and an empty one is any. */
function topicParam (value: unknown): string | null | readonly string[] {
  if (value === null) return null
  if (Array.isArray(value)) {
    if (value.length > MAX_TOPIC_CHOICES) throw invalidParams(`A position of topics takes at most ${String(MAX_TOPIC_CHOICES)} topics.`)
    const choices = value.map((topic: unknown) => hashParam(topic, 'A topic'))
    return choices.length > 1 ? choices : choices[0] ?? null
  }
  return hashParam(value, 'A topic')
}

/**
 * `eth_getLogs` and a filter of logs: one filter object, over a range or one block named by its hash. An address may be one or a list. The module keeps a position's
 * single topic in `topics` and a choice of several in `topicChoices`.
 */
export function logFilterParam (value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalidParams('The filter must be an object.')
  const given = value as Record<string, unknown>
  for (const key of Object.keys(given)) if (!['fromBlock', 'toBlock', 'blockHash', 'address', 'topics'].includes(key)) throw invalidParams(`The filter field ${key.slice(0, 40)} is not supported.`)
  const out: Record<string, unknown> = {}
  if (NO_VALUE(given['blockHash'])) {
    for (const end of ['fromBlock', 'toBlock']) out[end] = NO_VALUE(given[end]) ? 'latest' : blockParam(given[end])
  } else {
    if (!NO_VALUE(given['fromBlock']) || !NO_VALUE(given['toBlock'])) throw invalidParams('A filter names a blockHash or a range of blocks, not both.')
    out['blockHash'] = hashParam(given['blockHash'], 'The blockHash')
  }
  if (!NO_VALUE(given['address'])) {
    const addresses = Array.isArray(given['address']) ? given['address'] as unknown[] : [given['address']]
    if (addresses.length > 32) throw invalidParams('A filter names at most 32 addresses.')
    out['address'] = addresses.map((address) => addressParam(address, 'An address'))
  }
  if (!NO_VALUE(given['topics'])) {
    const topics = given['topics']
    if (!Array.isArray(topics) || topics.length > 4) throw invalidParams('A filter names at most 4 topics.')
    const positions = topics.map(topicParam)
    out['topics'] = positions.map((position) => typeof position === 'string' ? position : null)
    if (positions.some((position) => Array.isArray(position))) out['topicChoices'] = positions.map((position) => Array.isArray(position) ? position : [])
  }
  return out
}

/** The version of EIP-5792's request and answer this browser reads and writes. */
export const CALLS_VERSION = '2.0.0'
/** A batch is a series, and a series holds at most this many transactions. */
export const MAX_CALLS = 8
const MAX_CALLS_ID_CHARS = 8194

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function fieldsOf (value: unknown, what: string, allowed: readonly string[]): Record<string, unknown> {
  if (!isRecord(value)) throw invalidParams(`${what} must be an object.`)
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw invalidParams(`${what} field ${key.slice(0, 40)} is not supported.`)
  return value
}

/** Whether a `capabilities` object names one this browser must serve. It serves none, so every capability not marked `optional` is one. */
function needsCapability (value: unknown): boolean {
  if (NO_VALUE(value)) return false
  if (!isRecord(value)) throw invalidParams('capabilities must be an object.')
  let needed = false
  for (const entry of Object.values(value)) {
    if (!isRecord(entry)) throw invalidParams('A capability must be an object.')
    if (entry['optional'] !== undefined && typeof entry['optional'] !== 'boolean') throw invalidParams('optional must be true or false.')
    if (entry['optional'] !== true) needed = true
  }
  return needed
}

export function callsIdParam (value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_CALLS_ID_CHARS) throw invalidParams(`An id is a string of 1 to ${String(MAX_CALLS_ID_CHARS)} characters.`)
  return value
}

function stepParam (call: Record<string, unknown>): SeriesAsk['steps'][number] {
  if (NO_VALUE(call['to'])) throw invalidParams('A call needs a to address: creating a contract is not supported.')
  const to = addressParam(call['to'], 'to')
  let data: Uint8Array | undefined
  if (!NO_VALUE(call['data'])) {
    if (typeof call['data'] !== 'string' || !HEX_BYTES.test(call['data'])) throw invalidParams('The data must be hexadecimal bytes.')
    const bytes = bytesOfHex(call['data'])
    if (bytes.length > MAX_DATA_BYTES) throw invalidParams('The data is too long.')
    if (bytes.length > 0) data = bytes
  }
  const value = NO_VALUE(call['value']) ? undefined : quantity(call['value'], 'value')
  return { to, ...(data === undefined ? {} : { data }), ...(value === undefined ? {} : { value }) }
}

/**
 * `wallet_sendCalls`: what the request means as a series. What is wrong in its shape is -32602 whatever else it asks; then the chain, atomicity, a capability it needs and
 * its size are refused with the codes EIP-5792 gives. The calls are not read when there are too many.
 */
function sendCallsPlan (params: unknown, chain: number): EthereumPlan {
  const [ask] = paramList(params, 1)
  const given = fieldsOf(ask, 'The request', ['version', 'id', 'from', 'chainId', 'atomicRequired', 'calls', 'capabilities'])
  if (given['version'] !== CALLS_VERSION) throw invalidParams(`version must be ${CALLS_VERSION}.`)
  const chainId = chainQuantity(given['chainId'])
  const atomic = given['atomicRequired']
  if (typeof atomic !== 'boolean') throw invalidParams('atomicRequired must be true or false.')
  const id = NO_VALUE(given['id']) ? undefined : callsIdParam(given['id'])
  const from = NO_VALUE(given['from']) ? undefined : addressParam(given['from'], 'from')
  const list = given['calls']
  if (!Array.isArray(list) || list.length === 0) throw invalidParams('calls must be a list of at least one call.')
  let needed = needsCapability(given['capabilities'])
  const steps = list.length > MAX_CALLS ? [] : list.map((entry: unknown) => {
    const call = fieldsOf(entry, 'A call', ['to', 'data', 'value', 'capabilities'])
    needed = needsCapability(call['capabilities']) || needed
    return stepParam(call)
  })
  if (chainId !== chain) throw unsupportedChainId()
  if (atomic) throw atomicityNotSupported()
  if (needed) throw unsupportedCapability()
  if (list.length > MAX_CALLS) throw callsTooLarge()
  return { kind: 'send-calls', id, from, series: { chainId, steps } }
}

/** `wallet_getCapabilities`: the browser does not send a batch atomically on the chain it is on; a chain it is not on is left out of the answer. */
function capabilitiesPlan (params: unknown, chain: number): EthereumPlan {
  const [address, queried] = paramRange(params, 1, 2)
  if (queried !== undefined && !(Array.isArray(queried) && queried.length <= 64)) throw invalidParams('The chains must be a list of at most 64 hexadecimal quantities.')
  const asked = queried === undefined ? undefined : (queried as readonly unknown[]).map((entry) => chainQuantity(entry))
  const served = asked === undefined || asked.includes(chain) ? [chain] : []
  return { kind: 'capabilities', address: addressParam(address, 'The address'), result: Object.fromEntries(served.map((one) => [chainIdHex(one), { atomic: { status: 'unsupported' } }])) }
}

/**
 * The plan for a request, or a thrown `ProviderRpcError`. `chain` is the one network the page is told it is on and every request naming a chain is held against
 * (`asksChain` says which do): the network the wallet sends on, whether the origin is connected or not. A method the door does not know
 * is `-32601`, one it knows and will not serve is `4200`.
 */
export function planRequest (request: EthereumRequest, chain: number = MAINNET): EthereumPlan {
  const { method, params } = request
  switch (method) {
    case 'eth_chainId': return { kind: 'chain', chain, value: chainIdHex(chain) }
    case 'net_version': return { kind: 'chain', chain, value: String(chain) }
    case 'eth_blockNumber': paramRange(params, 0, 0); return read('blockNumber', [], 'quantity')
    case 'eth_gasPrice': paramRange(params, 0, 0); return read('gasPrice', [], 'text')
    case 'eth_maxPriorityFeePerGas': paramRange(params, 0, 0); return read('maxPriorityFeePerGas', [], 'text')
    case 'eth_getBalance': {
      const [address, block] = paramRange(params, 1, 2)
      return read('getBalance', [addressParam(address, 'The address'), ...optionalBlock(block)], 'text')
    }
    case 'eth_getTransactionCount': {
      const [address, block] = paramRange(params, 1, 2)
      return read('getTransactionCount', [addressParam(address, 'The address'), ...optionalBlock(block)], 'quantity')
    }
    case 'eth_getCode': {
      const [address, block] = paramRange(params, 1, 2)
      return read('getCode', [addressParam(address, 'The address'), ...optionalBlock(block)], 'bytes')
    }
    case 'eth_call': {
      const [transaction, block] = callParams(params)
      const { call, chainId } = callParam(transaction)
      return read('call', [call, ...optionalBlock(block)], 'call', chainId)
    }
    case 'eth_estimateGas': {
      const [transaction, block] = callParams(params)
      const { call, chainId } = callParam(transaction)
      return read('estimateGas', [call, ...optionalBlock(block)], 'quantity', chainId)
    }
    case 'eth_getTransactionReceipt': return read('getTransactionReceipt', [hashParam(paramRange(params, 1, 1)[0], 'The hash')], 'receipt')
    case 'eth_getTransactionByHash': return read('getTransaction', [hashParam(paramRange(params, 1, 1)[0], 'The hash')], 'transaction')
    case 'eth_getLogs': return read('getLogs', [logFilterParam(paramRange(params, 1, 1)[0])], 'logs')
    case 'eth_getBlockByNumber': {
      const [block, full] = paramRange(params, 1, 2)
      if (full !== undefined && typeof full !== 'boolean') throw invalidParams('Whether to return the transactions in full must be true or false.')
      return read('getBlock', [blockParam(block), ...(full === true ? [{ full: true }] : [])], 'block')
    }
    case 'eth_feeHistory': {
      const [count, newest, percentiles] = paramRange(params, 2, 3)
      const blockCount = typeof count === 'number' ? count : whole(count, 'The block count')
      if (!Number.isInteger(blockCount) || blockCount < 1 || blockCount > 1024) throw invalidParams('The block count is 1 to 1024.')
      if (percentiles !== undefined && !(Array.isArray(percentiles) && percentiles.length <= 16 && percentiles.every((entry) => typeof entry === 'number' && entry >= 0 && entry <= 100))) throw invalidParams('The percentiles are at most 16 numbers from 0 to 100.')
      return read('feeHistory', [blockCount, blockParam(newest), ...(percentiles === undefined ? [] : [percentiles])], 'fee-history')
    }
    case 'eth_accounts': return { kind: 'accounts' }
    case 'eth_requestAccounts': return { kind: 'connect', answer: 'accounts' }
    case 'wallet_getPermissions': return { kind: 'permissions' }
    case 'wallet_requestPermissions': permissionParam(params, 'left-out'); return { kind: 'connect', answer: 'permissions' }
    case 'wallet_revokePermissions': permissionParam(params, 'refused'); return { kind: 'revoke' }
    case 'wallet_switchEthereumChain': {
      if (chainParam(params) !== chain) throw unrecognizedChain()
      return { kind: 'value', value: null }
    }
    case 'wallet_addEthereumChain': {
      // The network the wallet is on is one it has already. It takes no other.
      if (chainParam(params) !== chain) throw unsupportedMethod()
      return { kind: 'value', value: null }
    }
    case 'personal_sign': {
      // A password as a third parameter is not asked for and not read. The first two are swapped by some libraries: an address first, and a second that is none, is that.
      const [first, second] = paramRange(params, 2, 3)
      const [message, address] = isAddress(first) && !isAddress(second) ? [second, first] : [first, second]
      return { kind: 'sign-message', address: addressParam(address, 'The account'), message: messageParam(message) }
    }
    case 'eth_signTypedData_v4': {
      const [address, typedData] = paramList(params, 2)
      return { kind: 'sign-typed', address: addressParam(address, 'The account'), typedData: typedDataParam(typedData) }
    }
    case 'eth_signTypedData':
    case 'eth_signTypedData_v3': return olderTypedPlan(params)
    case 'eth_sendTransaction': {
      const [transaction] = paramList(params, 1)
      return { kind: 'send', ...transactionParam(transaction) }
    }
    case 'wallet_getCapabilities': return capabilitiesPlan(params, chain)
    case 'wallet_sendCalls': return sendCallsPlan(params, chain)
    case 'wallet_getCallsStatus': return { kind: 'calls-status', id: callsIdParam(paramList(params, 1)[0]) }
    case 'wallet_showCallsStatus': return { kind: 'show-calls', id: callsIdParam(paramList(params, 1)[0]) }
    default:
      throw REFUSED_4200.has(method) ? unsupportedMethod() : methodNotFound()
  }
}

/** The result of `wallet_getPermissions` and `wallet_requestPermissions` (EIP-2255) for the addresses an origin holds. */
export function permissionsOf (origin: string, addresses: readonly string[]): readonly unknown[] {
  if (addresses.length === 0) return []
  return [{ invoker: origin, parentCapability: 'eth_accounts', caveats: [{ type: 'restrictReturnedAccounts', value: [...addresses] }] }]
}

/** What `window.ethereum`'s listeners are called with, by event name (EIP-1193). */
export type EthereumEvent =
  | { readonly name: 'accountsChanged', readonly value: readonly string[] }
  | { readonly name: 'chainChanged', readonly value: string }
  | { readonly name: 'connect', readonly value: { readonly chainId: string } }
  | { readonly name: 'disconnect', readonly value: { readonly code: number, readonly message: string } }

export type EthereumEventName = EthereumEvent['name']

/** Whether two account lists are the same, in the same order: a reordering is a change the page is told of. */
export const sameAccounts = (left: readonly string[], right: readonly string[]): boolean => left.length === right.length && left.every((address, at) => address === right[at])
