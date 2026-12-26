// How loudly a signature of ETH_0_1 is asked for, and which contract or spender a score is looked up for, read from the bytes an Account will sign and from the site that asks
// and from nothing else. The facts the person reads of the same bytes come from `facts.ts`, with the same readers, so the colour of the question and the words under it describe one
// request. Pure.
import type { EthReading } from '../../coin-lib/eth/eth-facts.js'
import { readEthPayload } from '../../coin-lib/eth/eth-decoder.js'
import { knownToken, PERMIT2 } from '../../coin-lib/eth/eth-known.js'
import { parseSignIn, signInHeader, signInUriIsOnDomain } from '../../coin-lib/eth/eth-siwe.js'
import type { SignIn } from '../../coin-lib/eth/eth-siwe.js'
import { ethBody, isEthPayloadType } from '../../coin-lib/sign-payloads/eth.js'
import { parseUnsignedTransaction } from '../../coin-lib/sign-payloads/eth-transaction.js'

export type Risk = 'low' | 'medium' | 'high' | 'severe'

/** The place of each risk on the scale grants are rated on (1 to 10), which the browser reads back into a level. */
export const RISK_NUMBER: Readonly<Record<Risk, number>> = { low: 2, medium: 5, high: 8, severe: 10 }
const RISK_ORDER: readonly Risk[] = ['low', 'medium', 'high', 'severe']

export const worstRisk = (risks: readonly Risk[]): Risk => risks.reduce<Risk>((worst, each) => RISK_ORDER.indexOf(each) > RISK_ORDER.indexOf(worst) ? each : worst, 'low')

/** A contract or an address on an EVM chain. */
export interface ChainAddress {
  readonly chainId: number
  readonly address: string
}

/** One thing a score is looked up for: the role it plays in the request, and its `caip10:` identifier. */
export interface Subject {
  readonly role: 'contract' | 'power'
  readonly id: string
}

export interface Screening {
  readonly risk: Risk
  /** What only the asking site makes worth saying, which the request's own reading cannot: drawn first, as dangers. */
  readonly warnings: readonly string[]
  /** The contract the request calls or the verifying contract of its typed data. */
  readonly contract?: ChainAddress
  /** The address that gains power over the person's assets through the request (a spender, an operator). */
  readonly power?: ChainAddress
  /** The data of a call to a contract no reader claimed, which a Web3 Score provider's explanation or a name system may tell more of. */
  readonly call?: { readonly data: Uint8Array, readonly value: bigint }
}

const DIFFERENT_SITE = 'It is written for a different site than the one asking'
const ADDRESS_ELSEWHERE = 'The address it is for is not on the site asking'

const POWER_KINDS: ReadonlySet<EthReading['kind']> = new Set(['approval', 'approval-for-all', 'permit'])

/** How the kind of a request is rated before the sign-in and the limit are looked at. */
const KIND_RISK: Readonly<Record<EthReading['kind'], Risk>> = {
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

const chainAddress = (reading: EthReading, address: string | undefined): ChainAddress | undefined =>
  address === undefined || reading.chainId === undefined ? undefined : { chainId: reading.chainId, address }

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

/** What `read` makes of the text in `body`, or null when the bytes are not text or not one. */
function textOf<T> (body: Uint8Array, read: (text: string) => T | null): T | null {
  try {
    return read(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body))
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
function signInIsForOrigin (signIn: Pick<SignIn, 'scheme' | 'domain'>, origin: string | undefined): boolean {
  const authority = authorityOf(origin)
  if (authority === null) return false
  if (signIn.scheme !== null && signIn.scheme.toLowerCase() !== authority.scheme) return false
  return signIn.domain.toLowerCase() === authority.host
}

/** The risk of one request, or null when its bytes are not what its payload type says or cannot be read, which the browser asks about at the top. `origin` is the site that asks, as the browser derived it. */
export function screenEth (payloadType: string, payload: Uint8Array, origin: string | undefined): Screening | null {
  const body = isEthPayloadType(payloadType) ? ethBody(payloadType, payload) : null
  const reading = body === null ? null : readEthPayload(payload)
  if (body === null || reading === null) return null
  // Typed data nothing here can name (a witness transfer, a token's own authorisation) is rated by what it does, which is unknown: the level
  // of the Permit2 contract or of a well-known token must not stand for a spender nobody judged.
  const lends = reading.kind === 'typed-data' && reading.contract !== undefined && (reading.contract.toLowerCase() === PERMIT2.toLowerCase() || (reading.chainId !== undefined && knownToken(reading.chainId, reading.contract) !== undefined))
  // A pinned token under an approval is likewise not the unjudged contract that rating guards against, so the spender alone is rated.
  const pinnedTokenPower = POWER_KINDS.has(reading.kind) && reading.contract !== undefined && reading.chainId !== undefined && knownToken(reading.chainId, reading.contract) !== undefined
  const contract = lends || pinnedTokenPower ? undefined : chainAddress(reading, reading.contract)
  // A contract call that names an address (the vault of a THORChain deposit) gives that address the deposit, so it is rated as a spender is.
  const power = POWER_KINDS.has(reading.kind) || reading.kind === 'contract-call' ? chainAddress(reading, reading.spender) : undefined
  const named = {
    ...(contract === undefined ? {} : { contract }),
    ...(power === undefined ? {} : { power }),
    ...(reading.unclaimed === undefined ? {} : { call: reading.unclaimed })
  }
  if (reading.kind === 'sign-in') {
    const signIn = textOf(body, parseSignIn)
    const forSite = signIn !== null && signInIsForOrigin(signIn, origin)
    // The reading warns, from the message alone, of an address on no site the message names; the asker's own scheme is the one thing only this layer knows.
    const address = signIn === null ? 'elsewhere' : addressOf(signIn, origin)
    const warnings = !forSite ? [DIFFERENT_SITE] : address === 'other-scheme' ? [ADDRESS_ELSEWHERE] : []
    // The reading is the one that cannot name it in full, so it is rated at the top; an address off the asking site is rated as a message written for another site is.
    if (reading.severe === true) return { risk: 'severe', warnings, ...named }
    // A statement too long to read at a glance is rated High as well: the length is a way to push the clause that matters out of sight.
    return { risk: forSite && address === 'on-site' && reading.longText !== true ? 'medium' : 'high', warnings, ...named }
  }
  if (reading.unlimited === true || reading.severe === true) return { risk: 'severe', warnings: [], ...named }
  // A message that opens as a sign-in and is not one is compared with the asking site all the same, and rated High.
  if (reading.kind === 'message' && reading.signInDomain !== undefined) {
    const header = textOf(body, signInHeader)
    return { risk: 'high', warnings: header === null || !signInIsForOrigin(header, origin) ? [DIFFERENT_SITE] : [], ...named }
  }
  // A transaction that sends coin is never rated below the plain transfer of it, whatever else it calls; a long text is rated High.
  const sendsCoin = payloadType === 'eth-transaction' && (parseUnsignedTransaction(body)?.value ?? 0n) > 0n
  return { risk: worstRisk([reading.longText === true ? 'high' : KIND_RISK[reading.kind], sendsCoin ? 'high' : 'low']), warnings: [], ...named }
}

const idOf = (subject: ChainAddress): string => `caip10:eip155:${String(subject.chainId)}:${subject.address.toLowerCase()}`

/** The subjects of a screening: the address that gains power first, since a request that names one is rated only when both are. */
export function subjectsOf (screening: Pick<Screening, 'contract' | 'power'>): Subject[] {
  return [
    ...(screening.power === undefined ? [] : [{ role: 'power' as const, id: idOf(screening.power) }]),
    ...(screening.contract === undefined ? [] : [{ role: 'contract' as const, id: idOf(screening.contract) }])
  ]
}
