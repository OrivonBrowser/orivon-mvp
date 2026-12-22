// The sats-connect mapping of `OrivonProviders.BitcoinProvider` (WBIP-004): one JSON-RPC request in, a plan out. Pure: no I/O, no
// clock, no key. The plan names the work in the wallet's own terms (a connect, a balance, a BIP-322 signature, a PSBT to sign, a
// transfer) and `./bitcoin.ts` carries it out as steps the browser does as the page's own calls. Everything the page controls is
// checked here, before any of that runs; which input of a PSBT is the person's is checked in the wallet's `psbt-screen.ts`.

/** The error a dApp reads: a JSON-RPC code its library branches on, and words. */
export class SatsRpcError extends Error {
  readonly code: number
  constructor (code: number, message: string) {
    super(message)
    this.name = 'SatsRpcError'
    this.code = code
  }
}

export const userRejected = (): SatsRpcError => new SatsRpcError(-32000, 'User rejected the request.')
/** The origin holds no connection for this request. A request that only reads or signs never starts a connect. */
export const accessDenied = (words = 'The site is not connected to this wallet.'): SatsRpcError => new SatsRpcError(-32002, words)
/** A method this door serves, asked for something it does not do. */
export const notSupported = (words: string): SatsRpcError => new SatsRpcError(-32001, words)
export const methodNotFound = (): SatsRpcError => new SatsRpcError(-32601, 'Method not supported')
export const invalidParams = (words: string): SatsRpcError => new SatsRpcError(-32602, words)
export const internalError = (words = 'Internal error'): SatsRpcError => new SatsRpcError(-32603, words)

/** What a refusal of the browser's own call is to a dApp. `denied` is the person's Reject, or a grant taken away under the call. */
export function errorOfOrivon (code: string): SatsRpcError {
  switch (code) {
    case 'denied': case 'closed': case 'revoked': return userRejected()
    case 'invalid': return invalidParams('The request was refused: check its parameters.')
    case 'unavailable': return internalError('The wallet cannot answer now.')
    case 'limit': return internalError('Too many requests.')
    default: return internalError()
  }
}

/** The reasons the wallet gives a site an address: the one it pays from, and the one a collectible is kept at. */
export type Purpose = 'payment' | 'ordinals'
export const SERVED: readonly Purpose[] = ['payment', 'ordinals']
const KNOWN_PURPOSES: ReadonlySet<string> = new Set(['payment', 'ordinals', 'stacks', 'starknet', 'spark'])

/** The protocol level the answer to `getInfo` states (the library reads it to adapt its requests to older wallets). */
export const PROTOCOL_VERSION = '1.5.0'

/** The methods this door serves. Every other name is answered -32601, `runes_*`, `ord_*`, `stx_*` and the rest of `wallet_*` included. */
export const SERVED_METHODS: readonly string[] = ['getInfo', 'getAddresses', 'getAccounts', 'wallet_connect', 'wallet_disconnect', 'getBalance', 'signMessage', 'signPsbt', 'sendTransfer']

export const MAX_MESSAGE_CHARS = 65_536
/** Base64 of the largest PSBT the wallet reads (262144 bytes). */
export const MAX_PSBT_BASE64 = 349_528
export const MAX_SIGN_ADDRESSES = 8
export const MAX_SIGN_INDEXES = 100
export const MAX_RECIPIENTS = 99
const MAX_ADDRESS_CHARS = 100
const MAX_SATS = 2_100_000_000_000_000
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

export interface Recipient {
  readonly address: string
  readonly amountSats: number
}

/** The work a request asks for. `info` and `disconnect` are answered with no grant. */
export type BitcoinPlan =
  | { readonly kind: 'info' }
  /** `getAddresses`, `getAccounts` and `wallet_connect`: connect, then answer in the form asked. `network` is what the page named, to be held against the wallet's own. */
  | { readonly kind: 'connect', readonly answer: 'addresses' | 'accounts' | 'connection', readonly purposes: readonly Purpose[], readonly network: string | undefined }
  | { readonly kind: 'disconnect' }
  | { readonly kind: 'balance' }
  | { readonly kind: 'sign-message', readonly address: string, readonly message: string }
  /** `psbt` is base64, as the page sent it; `signInputs` is the page's claim of which inputs of which of the addresses it was given to sign. */
  | { readonly kind: 'sign-psbt', readonly psbt: string, readonly signInputs: ReadonlyMap<string, readonly number[]> | undefined, readonly broadcast: boolean }
  | { readonly kind: 'send-transfer', readonly recipients: readonly Recipient[] }

export interface BitcoinRequest {
  readonly method: string
  readonly params?: unknown
}

const NETWORKS: ReadonlySet<string> = new Set(['Mainnet', 'Testnet', 'Testnet4', 'Signet', 'Regtest'])

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** `getInfo` and the like take no parameters; the library sends `null`, and the transport drops it. */
function noParams (params: unknown): void {
  if (params !== undefined && !(isRecord(params) && Object.keys(params).length === 0) && !(Array.isArray(params) && params.length === 0)) throw invalidParams('This method takes no parameters.')
}

function purposesOf (value: unknown): readonly Purpose[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 8) throw invalidParams('purposes must name at least one purpose.')
  const found: Purpose[] = []
  for (const entry of value) {
    if (typeof entry !== 'string' || !KNOWN_PURPOSES.has(entry)) throw invalidParams('purposes names a purpose that does not exist.')
    // A purpose for another chain is not given, and the answer says so by leaving it out; asking for nothing else is an error.
    if ((SERVED as readonly string[]).includes(entry) && !found.includes(entry as Purpose)) found.push(entry as Purpose)
  }
  if (found.length === 0) throw invalidParams('This wallet gives payment and ordinals addresses only.')
  return found
}

function networkOf (value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string' || !NETWORKS.has(value)) throw invalidParams('network is not a Bitcoin network.')
  return value
}

function connectPlan (answer: 'addresses' | 'accounts', params: unknown): BitcoinPlan {
  if (!isRecord(params)) throw invalidParams('Expected an object with purposes.')
  return { kind: 'connect', answer, purposes: purposesOf(params['purposes']), network: undefined }
}

function walletConnectPlan (params: unknown): BitcoinPlan {
  if (params === undefined) return { kind: 'connect', answer: 'connection', purposes: SERVED, network: undefined }
  if (!isRecord(params)) throw invalidParams('Expected an object.')
  const purposes = params['addresses'] === undefined ? SERVED : purposesOf(params['addresses'])
  return { kind: 'connect', answer: 'connection', purposes, network: networkOf(params['network']) }
}

function addressText (value: unknown, name: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ADDRESS_CHARS) throw invalidParams(`${name} must be an address.`)
  return value
}

function signMessagePlan (params: unknown): BitcoinPlan {
  if (!isRecord(params)) throw invalidParams('Expected an object with address and message.')
  const address = addressText(params['address'], 'address')
  const message = params['message']
  if (typeof message !== 'string' || message.length > MAX_MESSAGE_CHARS) throw invalidParams('message must be a string of at most 65536 characters.')
  const protocol = params['protocol']
  if (protocol !== undefined && protocol !== 'BIP322') throw invalidParams('Only BIP-322 message signatures are supported.')
  return { kind: 'sign-message', address, message }
}

function signInputsOf (value: unknown): ReadonlyMap<string, readonly number[]> | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) throw invalidParams('signInputs must map addresses to input indexes.')
  const names = Object.keys(value)
  if (names.length === 0 || names.length > MAX_SIGN_ADDRESSES) throw invalidParams('signInputs names too many or no addresses.')
  const out = new Map<string, readonly number[]>()
  for (const name of names) {
    const indexes = value[name]
    if (name.length > MAX_ADDRESS_CHARS || !Array.isArray(indexes) || indexes.length === 0 || indexes.length > MAX_SIGN_INDEXES) throw invalidParams('signInputs lists no or too many inputs for an address.')
    if (!indexes.every((index) => Number.isSafeInteger(index) && (index as number) >= 0 && (index as number) < MAX_SIGN_INDEXES)) throw invalidParams('signInputs holds an input index that is not valid.')
    out.set(name, [...new Set(indexes as number[])])
  }
  return out
}

function signPsbtPlan (params: unknown): BitcoinPlan {
  if (!isRecord(params)) throw invalidParams('Expected an object with psbt.')
  const psbt = params['psbt']
  if (typeof psbt !== 'string' || psbt.length === 0 || psbt.length > MAX_PSBT_BASE64 || psbt.length % 4 !== 0 || !BASE64.test(psbt)) throw invalidParams('psbt must be a base64 string.')
  const broadcast = params['broadcast']
  if (broadcast !== undefined && typeof broadcast !== 'boolean') throw invalidParams('broadcast must be true or false.')
  return { kind: 'sign-psbt', psbt, signInputs: signInputsOf(params['signInputs']), broadcast: broadcast === true }
}

function sendTransferPlan (params: unknown): BitcoinPlan {
  if (!isRecord(params)) throw invalidParams('Expected an object with recipients.')
  const list = params['recipients']
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_RECIPIENTS) throw invalidParams('recipients must name between 1 and 99 recipients.')
  const recipients = list.map((entry): Recipient => {
    if (!isRecord(entry)) throw invalidParams('A recipient needs an address and an amount.')
    const amount = entry['amount']
    if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 1 || amount > MAX_SATS) throw invalidParams('amount must be a whole number of satoshis.')
    return { address: addressText(entry['address'], 'address'), amountSats: amount }
  })
  return { kind: 'send-transfer', recipients }
}

/** The plan for a request, or a thrown `SatsRpcError`. A method this door does not serve is `-32601`, whatever its prefix. */
export function planRequest (request: BitcoinRequest): BitcoinPlan {
  const { method, params } = request
  switch (method) {
    case 'getInfo': noParams(params); return { kind: 'info' }
    case 'getAddresses': return connectPlan('addresses', params)
    case 'getAccounts': return connectPlan('accounts', params)
    case 'wallet_connect': return walletConnectPlan(params)
    case 'wallet_disconnect': noParams(params); return { kind: 'disconnect' }
    case 'getBalance': noParams(params); return { kind: 'balance' }
    case 'signMessage': return signMessagePlan(params)
    case 'signPsbt': return signPsbtPlan(params)
    case 'sendTransfer': return sendTransferPlan(params)
    default: throw methodNotFound()
  }
}

/** The answer to `getInfo`: the library reads `version` and `platform` to adapt its requests, and a wallet picker may show `name`. */
export function infoResult (): Readonly<Record<string, unknown>> {
  return { version: PROTOCOL_VERSION, platform: 'web', name: 'Orivon', methods: [...SERVED_METHODS], supports: ['wbip004'] }
}

export type WalletNetwork = 'mainnet' | 'testnet' | 'regtest'

const BITCOIN_NAME: Readonly<Record<WalletNetwork, string>> = { mainnet: 'Mainnet', testnet: 'Testnet', regtest: 'Regtest' }

/** Whether the network the page named is the wallet's. `Signet` and `Testnet4` share the testnet address format but are other chains, and are not served. */
export function sameNetwork (named: string | undefined, wallet: WalletNetwork): boolean {
  return named === undefined || named === BITCOIN_NAME[wallet]
}

/** The name a page and a person read for the wallet's network. */
export const networkName = (wallet: WalletNetwork): string => BITCOIN_NAME[wallet]

/** `{ bitcoin, stacks, spark }` as the library's network schema reads it. Stacks and Spark are named only because the shape asks; the wallet serves neither. */
export function networkResult (wallet: WalletNetwork): Readonly<Record<string, unknown>> {
  return { bitcoin: { name: BITCOIN_NAME[wallet] }, stacks: { name: wallet === 'mainnet' ? 'mainnet' : 'testnet' }, spark: { name: wallet === 'mainnet' ? 'mainnet' : 'regtest' } }
}

/** One address the origin was given, with the public key the page needs to build a PSBT around it. */
export interface GivenAddress {
  readonly purpose: Purpose
  readonly address: string
  /** Lower-case hexadecimal: 33 bytes for a SegWit address, the 32-byte x-only key for a Taproot one. */
  readonly publicKey: string
  readonly addressType: 'p2wpkh' | 'p2tr'
}

/** The address objects of the purposes the page asked for, in the order it asked. */
export function addressObjects (given: readonly GivenAddress[], purposes: readonly Purpose[]): readonly Record<string, unknown>[] {
  return purposes.flatMap((purpose) => given.filter((entry) => entry.purpose === purpose).map((entry) => ({
    address: entry.address, publicKey: entry.publicKey, purpose: entry.purpose, addressType: entry.addressType, walletType: 'software'
  })))
}

/** The answer to `wallet_connect`: an id of the connection (the first address, which the page already holds), the addresses and the network. */
export function connectionResult (given: readonly GivenAddress[], purposes: readonly Purpose[], wallet: WalletNetwork): Readonly<Record<string, unknown>> {
  const addresses = addressObjects(given, purposes)
  return { id: given[0]?.address ?? '', addresses, walletType: 'software', network: networkResult(wallet) }
}

/** The answer to `getBalance`: satoshis as decimal strings, as the library reads them. */
export function balanceResult (confirmed: number, unconfirmed: number): Readonly<Record<string, string>> {
  return { confirmed: String(confirmed), unconfirmed: String(unconfirmed), total: String(confirmed + unconfirmed) }
}
