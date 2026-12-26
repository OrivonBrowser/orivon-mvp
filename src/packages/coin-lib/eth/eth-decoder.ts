// The facts of an ETH_0_1 payload, for the confirmation sheet. It reads the bytes an Account will hash, by the kind
// their first byte names (sign-payloads/eth.ts), with the same readers the Account uses, so what is shown is what is
// signed. It is pure, takes no clock and no network, and does bounded work: the readers cap the size, the nesting and
// the number of values they visit, and a payload past a cap reads as unreadable.
import { toChecksumAddress } from '../sign-payloads/eth-address.js'
import { ETH_PAYLOAD_TAGS, MAX_MESSAGE_BYTES } from '../sign-payloads/eth.js'
import { parseUnsignedTransaction, type EthTransaction } from '../sign-payloads/eth-transaction.js'
import { readTypedData } from '../sign-payloads/eth-typed-data.js'
import { readKnownCall, selectorOf } from './eth-calldata.js'
import { readEthfsCall } from './decoders/ethfs.js'
import { NAME_CALL_CODE_CHANGED, nameCallCodeChanged, readNameCall } from './decoders/name-calls.js'
import type { NameCallContext } from './decoders/name-calls.js'
import { readThorchainRouterCall } from './decoders/thorchain-router.js'
import { readUniversalRouterCall } from './decoders/universal-router.js'
import { clip, drawnLength, quoted, factsLine, LONG_TEXT, MAX_DRAWN, MAX_SIGN_IN_LINE, shortAddress } from './eth-facts.js'
import type { EthReading, FactRow } from './eth-facts.js'
import { chainName, nativeAmount, nativeFee } from './eth-known.js'
import { parseSignIn, signInHeader, signInReading, WARN_TOO_LONG } from './eth-siwe.js'
import { typedDataReading } from './eth-typed-facts.js'

/** What only the wallet knows about the request in hand. Each part is used only when the payload proves it fits. */
export interface EthDecoderContext {
  readonly nameCall?: NameCallContext
}

const MAX_BYTES_SHOWN = 32
const WARN_MALFORMED_SIGN_IN = 'It is written as a sign-in but does not follow its format'
/** A domain name is at most 253 characters. */
const MAX_DOMAIN_SHOWN = 260
/** A network fee at or above this many wei (0.1 of the coin) is called out. */
const HIGH_FEE = 10n ** 17n
const UNREADABLE_CONTROL = /[\p{Cc}]/u

/** Readers of the calls to routers the browser pins by chain, tried in order: the first that recognises the call answers. */
const ROUTER_READERS: readonly ((contract: string, chainId: bigint, data: Uint8Array, value: bigint) => EthReading | null)[] = [readUniversalRouterCall, readThorchainRouterCall, readEthfsCall]

function chainNumber (chainId: bigint): { chainId: number } | Record<string, never> {
  return chainId <= BigInt(Number.MAX_SAFE_INTEGER) ? { chainId: Number(chainId) } : {}
}

const feeRow = (tx: EthTransaction): FactRow => ({ label: 'Fee', value: `up to ${nativeFee(tx.chainId, tx.gasLimit * tx.maxFeePerGas)}` })

function transactionRows (tx: EthTransaction, to: string | null): FactRow[] {
  const rows: FactRow[] = [{ label: 'Network', value: chainName(tx.chainId) }]
  if (to !== null) rows.push({ label: 'To', value: to })
  if (tx.value > 0n) rows.push({ label: 'Amount', value: nativeAmount(tx.chainId, tx.value) })
  rows.push(feeRow(tx), { label: 'Nonce', value: tx.nonce.toString() })
  return rows
}

function transactionReading (tx: EthTransaction, context: EthDecoderContext): EthReading {
  const to = tx.to === null ? null : toChecksumAddress(tx.to)
  const rows = transactionRows(tx, to)
  const warnings = tx.gasLimit * tx.maxFeePerGas >= HIGH_FEE ? ['The network fee is very high'] : []
  const chain = chainNumber(tx.chainId)
  if (to === null) {
    return { kind: 'contract-creation', headline: 'Create a new contract', rows: [...rows, { label: 'Code', value: `${tx.data.length.toString()} bytes` }], warnings: [...warnings, 'The code in this request is installed from your account'], ...chain }
  }
  if (tx.data.length === 0) {
    return { kind: 'transfer', headline: `Send ${nativeAmount(tx.chainId, tx.value)} to ${shortAddress(to)}`, rows, warnings, ...chain }
  }
  const routed = ROUTER_READERS.reduce<EthReading | null>((found, read) => found ?? read(to, tx.chainId, tx.data, tx.value), null)
  if (routed !== null) return { ...routed, rows: [...routed.rows, feeRow(tx)], warnings: [...routed.warnings, ...warnings], ...chain }
  const call = readKnownCall(to, tx.chainId, tx.data)
  if (call !== null) {
    // Coin sent along with a token call is said in the title and cautioned of: the call's own name says nothing of it.
    const sent = tx.value > 0n ? nativeAmount(tx.chainId, tx.value) : undefined
    const extra: FactRow[] = sent === undefined ? [] : [{ label: 'Also sends', value: sent }]
    const also = sent === undefined ? [] : [`It also sends ${sent} from your account`]
    const headline = sent === undefined ? call.headline : `${call.headline}, and send ${sent}`
    return { ...call, headline, rows: [...call.rows, ...extra, feeRow(tx)], warnings: [...also, ...call.warnings, ...warnings], ...chain }
  }
  const named = readNameCall(to, tx.chainId, tx.data, tx.value, feeRow(tx), context.nameCall)
  if (named !== null) return { ...named, warnings: [...named.warnings, ...warnings], ...chain }
  const selector = selectorOf(tx.data)
  const stale = nameCallCodeChanged(to, tx.chainId, tx.data, tx.value, context.nameCall) ? [NAME_CALL_CODE_CHANGED] : []
  const callRows = [...rows, { label: 'Data', value: `${tx.data.length.toString()} bytes` }]
  return {
    kind: 'contract-call', ...chain, rows: callRows, warnings: [...stale, ...warnings],
    headline: selector === null ? `Contract call (${tx.data.length.toString()} bytes of data)` : `Contract call (unknown function ${selector})`,
    contract: to,
    ...(selector !== null && { unclaimed: { data: tx.data, value: tx.value } })
  }
}

/** A message of text, drawn whole: what is signed is what is shown. */
function textReading (text: string, bytes: number): EthReading {
  const clipped = clip(text, MAX_DRAWN, true)
  const rows: FactRow[] = [{ label: 'Message', value: `"${clipped.text}"` }]
  const drawn = drawnLength(clipped.text)
  const long = drawn > LONG_TEXT
  if (long) rows.push({ label: 'Length', value: `${bytes.toString()} bytes` })
  const warnings = clipped.cut ? [WARN_TOO_LONG] : long ? [`The message is ${drawn.toString()} characters: read it to the end`] : []
  return {
    kind: 'message', headline: 'Sign a message', rows, warnings,
    ...(clipped.cut ? { severe: true as const } : {}),
    ...(long ? { longText: true as const, maxLine: MAX_SIGN_IN_LINE } : {})
  }
}

function messageReading (message: Uint8Array): EthReading | null {
  if (message.length > MAX_MESSAGE_BYTES) return null
  let text: string | null = null
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(message)
  } catch {
    text = null
  }
  if (text !== null && !UNREADABLE_CONTROL.test(text.replaceAll('\n', '').replaceAll('\r', '').replaceAll('\t', ''))) {
    const signIn = parseSignIn(text)
    if (signIn !== null) return signInReading(signIn)
    const reading = textReading(text, message.length)
    const header = signInHeader(text)
    // A verifier may accept what this reader does not, so the site it names is still said and compared.
    return header === null ? reading : { ...reading, signInDomain: header.domain, warnings: [WARN_MALFORMED_SIGN_IN, ...reading.warnings], rows: [{ label: 'Site', value: quoted(header.domain, MAX_DOMAIN_SHOWN) }, ...reading.rows] }
  }
  const shown = Array.from(message.subarray(0, MAX_BYTES_SHOWN), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return {
    kind: 'message-bytes', headline: 'Sign data that is not text',
    rows: [{ label: 'Data', value: `0x${shown}${message.length > MAX_BYTES_SHOWN ? '...' : ''}` }, { label: 'Size', value: `${message.length.toString()} bytes` }],
    warnings: ['The browser cannot read this. Sign it only if you trust the site and know what it is']
  }
}

/** The facts of `payload`, or null when it is not a payload of the ETH_0_1 Crypto. */
export function readEthPayload (payload: Uint8Array, context: EthDecoderContext = {}): EthReading | null {
  const body = payload.subarray(1)
  switch (payload[0]) {
    case ETH_PAYLOAD_TAGS['eth-transaction']: {
      const tx = parseUnsignedTransaction(body)
      return tx === null ? null : transactionReading(tx, context)
    }
    case ETH_PAYLOAD_TAGS['eth-personal-message']:
      return messageReading(body)
    case ETH_PAYLOAD_TAGS['eth-typed-data']: {
      const typed = readTypedData(body)
      return typed === null ? null : typedDataReading(typed.data)
    }
    default:
      return null
  }
}

/** The decoder of `eth-0-1` for one request, with what the wallet knows about it: one line of facts, or null for a payload that cannot be read. */
export function createEthDecoder (context: EthDecoderContext): (payload: Uint8Array) => string | null {
  return (payload) => {
    const reading = readEthPayload(payload, context)
    return reading === null ? null : factsLine(reading, reading.kind === 'sign-in' ? MAX_SIGN_IN_LINE : reading.maxLine)
  }
}

/** The decoder registered as `eth-0-1`, for a request the wallet knows nothing more about. */
export const decodeEth = createEthDecoder({})
