// The EIP-1193 mapping of `window.ethereum`: one request in, a plan out. Pure: no I/O, no clock, no key. The plan names the
// work in the wallet's own terms (an address check, a signature, a send) and `src/main/wallet/compat-ethereum.ts` carries it
// out as the origin's own code calls. Everything the page controls is checked here, before any of that runs.

/** The error a dApp is thrown (EIP-1193's `ProviderRpcError`): a number the libraries branch on, and words. */
export class ProviderRpcError extends Error {
  readonly code: number
  constructor (code: number, message: string) {
    super(message)
    this.name = 'ProviderRpcError'
    this.code = code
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
export const requestLimit = (): ProviderRpcError => new ProviderRpcError(-32005, 'Too many requests.')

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

/** The chain this shim answers for: Ethereum mainnet. The codes name no other network, so nothing here pretends to serve one. */
export const MAINNET = 1

/** `eth_chainId` and `net_version` answer before any connection, so they are plans of their own. */
export const chainIdHex = (chain: number): string => `0x${chain.toString(16)}`

/** The work a request asks for. A `value` plan is answered with no grant and no call. */
export type EthereumPlan =
  | { readonly kind: 'value', readonly value: unknown }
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

export interface EthereumRequest {
  readonly method: string
  readonly params?: unknown
}

/** Methods the shim names and refuses, so a dApp reads that it is not supported rather than that it does not exist. */
const REFUSED_4200: ReadonlySet<string> = new Set(['eth_sign', 'eth_signTransaction', 'wallet_addEthereumChain', 'wallet_watchAsset', 'eth_subscribe'])

export const MAX_MESSAGE_BYTES = 65_536
export const MAX_TYPED_DATA_CHARS = 65_536
const MAX_DATA_BYTES = 65_536

const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const HEX_BYTES = /^0x(?:[0-9a-fA-F]{2})*$/
const QUANTITY = /^0x[0-9a-fA-F]{1,64}$/

export const isAddress = (value: unknown): value is string => typeof value === 'string' && ADDRESS.test(value)

/** Addresses are compared without case: a dApp may hold the checksummed form or the lower-case one. */
export const sameAddress = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase()

function bytesOfHex (text: string): Uint8Array {
  const bytes = new Uint8Array((text.length - 2) / 2)
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = parseInt(text.slice(2 + index * 2, 4 + index * 2), 16)
  return bytes
}

export const hexOfBytes = (bytes: Uint8Array): string => `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`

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

const TRANSACTION_TYPES: ReadonlySet<string> = new Set(['0x0', '0x00', '0x2', '0x02'])
const NO_VALUE = (value: unknown): boolean => value === undefined || value === null

/** The argument of `signTransaction` from a dApp's transaction object. The Crypto fills nonce, gas and fees it was not given, and checks the chain. */
function transactionParam (value: unknown): { transaction: Record<string, unknown>, from: string | undefined } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalidParams('The transaction must be an object.')
  const given = value as Record<string, unknown>
  const known = ['from', 'to', 'gas', 'gasLimit', 'gasPrice', 'maxFeePerGas', 'maxPriorityFeePerGas', 'value', 'data', 'input', 'nonce', 'chainId', 'type', 'accessList']
  for (const key of Object.keys(given)) if (!known.includes(key)) throw invalidParams(`The transaction field ${key.slice(0, 40)} is not supported.`)
  const out: Record<string, unknown> = {}
  const from = NO_VALUE(given['from']) ? undefined : addressParam(given['from'], 'from')
  if (!NO_VALUE(given['to'])) out['to'] = addressParam(given['to'], 'to')
  if (!NO_VALUE(given['gas']) && !NO_VALUE(given['gasLimit'])) throw invalidParams('Name the gas once.')
  const gas = NO_VALUE(given['gas']) ? given['gasLimit'] : given['gas']
  if (!NO_VALUE(gas)) out['gas'] = whole(gas, 'gas')
  for (const key of ['gasPrice', 'maxFeePerGas', 'maxPriorityFeePerGas', 'value']) if (!NO_VALUE(given[key])) out[key] = quantity(given[key], key)
  if (!NO_VALUE(given['nonce'])) out['nonce'] = whole(given['nonce'], 'nonce')
  if (!NO_VALUE(given['chainId'])) out['chainId'] = whole(given['chainId'], 'chainId')
  if (!NO_VALUE(given['type']) && !(typeof given['type'] === 'string' && TRANSACTION_TYPES.has(given['type']))) throw invalidParams('Only legacy and fee-market transactions are supported.')
  if (!NO_VALUE(given['accessList']) && !(Array.isArray(given['accessList']) && given['accessList'].length === 0)) throw invalidParams('An access list is not supported.')
  const data = NO_VALUE(given['data']) ? given['input'] : given['data']
  if (!NO_VALUE(given['data']) && !NO_VALUE(given['input']) && given['data'] !== given['input']) throw invalidParams('data and input differ.')
  if (!NO_VALUE(data)) {
    if (typeof data !== 'string' || !HEX_BYTES.test(data)) throw invalidParams('The data must be hexadecimal bytes.')
    const bytes = bytesOfHex(data)
    if (bytes.length > MAX_DATA_BYTES) throw invalidParams('The data is too long.')
    if (bytes.length > 0) out['data'] = bytes
  }
  return { transaction: out, from }
}

/** `[{ eth_accounts: {} }]`, the one permission this shim has. Another permission is a well-formed request it does not serve. */
function permissionParam (params: unknown): void {
  const [entry] = paramList(params, 1)
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw invalidParams('Expected a permission request object.')
  const names = Object.keys(entry)
  if (names.length === 0) throw invalidParams('Name a permission.')
  if (names.some((name) => name !== 'eth_accounts')) throw unsupportedMethod()
}

/** `[{ chainId: '0x1' }]` (EIP-3326): the chain asked for, as a number. */
function chainParam (params: unknown): number {
  const [entry] = paramList(params, 1)
  const chainId = typeof entry === 'object' && entry !== null ? (entry as { chainId?: unknown }).chainId : undefined
  if (typeof chainId !== 'string' || !/^0x[1-9a-fA-F][0-9a-fA-F]{0,15}$/.test(chainId)) throw invalidParams('chainId must be a hexadecimal string without leading zeros.')
  return Number(BigInt(chainId))
}

/**
 * The plan for a request, or a thrown `ProviderRpcError`. `chains` are the networks this browser can serve; `MAINNET` is the one
 * the codes name. A method the shim does not know is `-32601`, one it knows and will not serve is `4200`.
 */
export function planRequest (request: EthereumRequest, chains: readonly number[] = [MAINNET]): EthereumPlan {
  const { method, params } = request
  switch (method) {
    case 'eth_chainId': return { kind: 'value', value: chainIdHex(MAINNET) }
    case 'net_version': return { kind: 'value', value: String(MAINNET) }
    case 'eth_accounts': return { kind: 'accounts' }
    case 'eth_requestAccounts': return { kind: 'connect', answer: 'accounts' }
    case 'wallet_getPermissions': return { kind: 'permissions' }
    case 'wallet_requestPermissions': permissionParam(params); return { kind: 'connect', answer: 'permissions' }
    case 'wallet_revokePermissions': permissionParam(params); return { kind: 'revoke' }
    case 'wallet_switchEthereumChain': {
      const chain = chainParam(params)
      if (!chains.includes(chain)) throw unrecognizedChain()
      return { kind: 'value', value: null }
    }
    case 'personal_sign': {
      const [message, address] = paramList(params, 2)
      return { kind: 'sign-message', address: addressParam(address, 'The account'), message: messageParam(message) }
    }
    case 'eth_signTypedData_v4': {
      const [address, typedData] = paramList(params, 2)
      return { kind: 'sign-typed', address: addressParam(address, 'The account'), typedData: typedDataParam(typedData) }
    }
    case 'eth_sendTransaction': {
      const [transaction] = paramList(params, 1)
      return { kind: 'send', ...transactionParam(transaction) }
    }
    default:
      throw REFUSED_4200.has(method) ? unsupportedMethod() : methodNotFound()
  }
}

/** The result of `wallet_getPermissions` and `wallet_requestPermissions` (EIP-2255) for the addresses an origin holds. */
export function permissionsOf (origin: string, addresses: readonly string[]): readonly unknown[] {
  if (addresses.length === 0) return []
  return [{ invoker: origin, parentCapability: 'eth_accounts', caveats: [{ type: 'restrictReturnedAccounts', value: [...addresses] }] }]
}
