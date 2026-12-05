// How loudly a signature is asked for, decided from what the payload itself says and from nothing else. The facts a person
// reads come from the code's decoder; this reads the same bytes with the same readers, so the colour of the question and
// the words under it describe one request. Pure: it takes bytes and the asking origin, and answers plain data.
import type { BtcDecoderContext } from '../btc/btc-decoder.js'
import { btcPayloadRiskWith } from '../btc/btc-decoder.js'
import { hasPsbtMagic } from '../btc/psbt-inspect.js'
import { readEthPayload } from '../eth/eth-decoder.js'
import type { EthReading } from '../eth/eth-facts.js'
import { knownToken, PERMIT2 } from '../eth/eth-known.js'
import { parseSignIn, signInUriIsOnDomain } from '../eth/eth-siwe.js'
import type { SignIn } from '../eth/eth-siwe.js'
import { nostrTonePayload } from '../nostr/nostr-decoder.js'
import { readingWarningsOf } from '../reading-warnings.js'
import { BTC_BIP137, BTC_BIP322, BTC_PSBT, BTC_SWAP_REFUND } from '../sign-payloads/btc.js'
import { ethBody, isEthPayloadType } from '../sign-payloads/eth.js'
import { NOSTR_EVENT } from '../sign-payloads/nostr.js'

/** The four levels the consent surface shows (`src/main/consent/risk-scale.ts`), spelled again because this layer never imports `src/main`. */
export type ScreeningRisk = 'low' | 'medium' | 'high' | 'severe'

/** A contract or an address on an EVM chain, in the form an operation score is looked up under. */
export interface OperationSubject {
  readonly chainId: number
  readonly address: string
}

export interface ScreeningInput {
  readonly payloadType: string
  readonly payload: Uint8Array
  /** The origin of the caller as the router derived it. A sign-in message is compared with this and with nothing else a request says. */
  readonly origin: string | undefined
  /** What only the wallet knows about a Bitcoin payment: which outputs are its own and the network. */
  readonly btc?: BtcDecoderContext
}

export interface Screening {
  readonly risk: ScreeningRisk
  /** Lines the sheet shows as warnings beside the decoder's own. */
  readonly warnings: readonly string[]
  /** The warnings of the browser's own reading of a request (the decoder's lines), which the sheet draws as the browser's cautions whatever the Crypto that read the request says or leaves out. */
  readonly readingWarnings?: readonly string[]
  /** The contract the request calls or the verifying contract of its typed data. */
  readonly contract?: OperationSubject
  /** The address that gains power over the person's assets through the request (a spender, an operator). */
  readonly power?: OperationSubject
  /** The data of a call to a contract none of Orivon's readers claimed, which a Web3 Score provider's explanation of the function may be applied to, and the coin the transaction sends with it; absent for every other request. */
  readonly call?: { readonly data: Uint8Array, readonly value: bigint }
}

const DIFFERENT_SITE = 'It is written for a different site than the one asking'
const ADDRESS_ELSEWHERE = 'The address it is for is not on the site asking'

const UNREADABLE: Screening = { risk: 'severe', warnings: ['The browser cannot read this request'] }

const POWER_KINDS: ReadonlySet<EthReading['kind']> = new Set(['approval', 'approval-for-all', 'permit'])

/** How the kind of an Ethereum request is rated before the sign-in and the limit are looked at. */
const ETH_RISK: Readonly<Record<EthReading['kind'], ScreeningRisk>> = {
  transfer: 'high',
  'token-transfer': 'high',
  approval: 'high',
  'approval-for-all': 'severe',
  revoke: 'medium',
  permit: 'high',
  swap: 'high',
  'contract-call': 'high',
  'contract-creation': 'high',
  message: 'medium',
  'message-bytes': 'high',
  'sign-in': 'medium',
  'typed-data': 'high'
}

function subjectOf (reading: EthReading, address: string | undefined): OperationSubject | undefined {
  return address === undefined || reading.chainId === undefined ? undefined : { chainId: reading.chainId, address }
}

/** The scheme and the `host[:port]` of an origin, or null when it is not one a site has. */
function authorityOf (origin: string | undefined): { readonly scheme: string, readonly host: string } | null {
  if (origin === undefined) return null
  try {
    const url = new URL(origin)
    return url.protocol === 'http:' || url.protocol === 'https:' ? { scheme: url.protocol.slice(0, -1), host: url.host } : null
  } catch {
    return null
  }
}

/** The sign-in message in `body`, or null when the bytes are not one. */
function signInOf (body: Uint8Array): SignIn | null {
  try {
    return parseSignIn(new TextDecoder('utf-8', { fatal: true }).decode(body))
  } catch {
    return null
  }
}

/** Where the address a signature is for stands against the asking site: on it, on its host in another scheme (an http address for an https site), or elsewhere. */
function addressOf (signIn: SignIn, origin: string | undefined): 'on-site' | 'other-scheme' | 'elsewhere' {
  if (!signInUriIsOnDomain(signIn)) return 'elsewhere'
  const authority = authorityOf(origin)
  return authority !== null && new URL(signIn.uri).protocol === `${authority.scheme}:` ? 'on-site' : 'other-scheme'
}

/** Whether `signIn` is written for the site that asks: the same `host[:port]`, and no other scheme than the origin's. */
function signInIsForOrigin (signIn: SignIn, origin: string | undefined): boolean {
  const authority = authorityOf(origin)
  if (authority === null) return false
  if (signIn.scheme !== null && signIn.scheme.toLowerCase() !== authority.scheme) return false
  return signIn.domain.toLowerCase() === authority.host
}

function screenEth (input: ScreeningInput): Screening {
  const body = isEthPayloadType(input.payloadType) ? ethBody(input.payloadType, input.payload) : null
  const reading = body === null ? null : readEthPayload(input.payload)
  if (reading === null) return UNREADABLE
  // Typed data nothing here can name (a witness transfer, a token's own authorisation) is rated by what it does, which is unknown: the level
  // of the Permit2 contract or of a well-known token must not stand for a spender nobody judged.
  const lends = reading.kind === 'typed-data' && reading.contract !== undefined && (reading.contract.toLowerCase() === PERMIT2.toLowerCase() || (reading.chainId !== undefined && knownToken(reading.chainId, reading.contract) !== undefined))
  // A pinned token under an approval is likewise not the unjudged contract that rating guards against, so the spender alone is rated.
  const pinnedTokenPower = POWER_KINDS.has(reading.kind) && reading.contract !== undefined && reading.chainId !== undefined && knownToken(reading.chainId, reading.contract) !== undefined
  const contract = lends || pinnedTokenPower ? undefined : subjectOf(reading, reading.contract)
  // A contract call that names an address (the vault of a THORChain deposit) gives that address the deposit, so it is rated as a spender is.
  const power = POWER_KINDS.has(reading.kind) || reading.kind === 'contract-call' ? subjectOf(reading, reading.spender) : undefined
  const named = {
    ...(contract === undefined ? {} : { contract }),
    ...(power === undefined ? {} : { power }),
    ...(reading.unclaimed === undefined ? {} : { call: reading.unclaimed }),
    readingWarnings: reading.warnings
  }
  if (reading.kind === 'sign-in') {
    const signIn = signInOf(body ?? new Uint8Array())
    const forSite = signIn !== null && signInIsForOrigin(signIn, input.origin)
    // The reading warns, from the message alone, of an address on no site the message names; the asker's own scheme is the one thing only this layer knows.
    const address = signIn === null ? 'elsewhere' : addressOf(signIn, input.origin)
    const warnings = !forSite ? [DIFFERENT_SITE] : address === 'other-scheme' ? [ADDRESS_ELSEWHERE] : []
    // The reading is the one that cannot name it in full, so it is rated at the top; an address off the asking site is rated as a message written for another site is.
    if (reading.severe === true) return { risk: 'severe', warnings, ...named }
    // A statement too long to read at a glance is rated High as well: the length is a way to push the clause that matters out of sight.
    return { risk: forSite && address === 'on-site' && reading.longStatement !== true ? 'medium' : 'high', warnings, ...named }
  }
  if (reading.unlimited === true || reading.severe === true) return { risk: 'severe', warnings: [], ...named }
  return { risk: ETH_RISK[reading.kind], warnings: [], ...named }
}

/** The warnings of the browser's own reading, from the table the decoders declare theirs in. */
const readingWarningsFor = (input: ScreeningInput): readonly string[] => readingWarningsOf(input.payloadType, input.payload, input.btc === undefined ? {} : { btc: input.btc })

const isBtcMessage = (payloadType: string): boolean => payloadType === BTC_BIP322 || payloadType === BTC_BIP137

/** The risk of one signing request. A payload the browser cannot read is severe, and so is a payload type it has no table for. */
export function screenPayload (input: ScreeningInput): Screening {
  if (isEthPayloadType(input.payloadType)) return screenEth(input)
  switch (input.payloadType) {
    // A payload whose type and bytes disagree is the one the signer refuses, so it is not rated as the other.
    case BTC_PSBT:
    case BTC_SWAP_REFUND:
    case BTC_BIP322:
    case BTC_BIP137:
      return hasPsbtMagic(input.payload) === !isBtcMessage(input.payloadType)
        ? { risk: btcPayloadRiskWith(input.payload, input.btc ?? {}), warnings: [], readingWarnings: readingWarningsFor(input) }
        : UNREADABLE
    case NOSTR_EVENT: {
      const tone = nostrTonePayload(input.payload)
      return tone === null ? UNREADABLE : { risk: tone, warnings: [], readingWarnings: readingWarningsFor(input) }
    }
    default:
      return UNREADABLE
  }
}
