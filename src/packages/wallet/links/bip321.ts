// BIP-321 `bitcoin:` URIs (the BIP-21 form and its payment parameters), parsed
// strictly: a link that is not exactly the grammar below is refused whole,
// never repaired. The text comes from a page, and the person is shown the
// answer before any wallet sees it.

import { sha256 } from '@noble/hashes/sha2.js'
import { base58btc } from 'multiformats/bases/base58'
import { accept, MAX_LINK_LENGTH, refuse, type ParseResult } from '../../../protocols/links/result.js'
import { HIDDEN_CHARACTERS, VARIATION_SELECTORS } from '../../../standards/decoders/hidden-characters.js'
import { bech32Decode, isBech32Data, regroupBits } from './bech32.js'

export type BitcoinNetwork = 'mainnet' | 'testnet' | 'regtest'

export interface BitcoinUri {
  /** The on-chain address of the path, in the case it is case-sensitive in (base58) or lower-cased (bech32). */
  readonly address?: string
  /** The amount in BTC as written: digits, and at most eight decimals after a point. */
  readonly amount?: string
  readonly amountSats?: number
  /** The page's words, decoded as sent: a line break, a tab or a character that draws as blank may be among them, so a reader spells them before they are shown. */
  readonly label?: string
  readonly message?: string
  /** A BOLT 11 invoice; when `lightning`, `lno` or `sp` repeats, every one is checked and the first is kept. */
  readonly lightning?: string
  /** A BOLT 12 offer. */
  readonly lno?: string
  /** A silent payment address. */
  readonly sp?: string
  /** A BIP-351 private payment address, checked only as bech32 or bech32m text. */
  readonly pay?: string
  /** Segwit addresses given as `bc=` and `tb=` parameters. */
  readonly segwit: readonly string[]
  /** Parameters this parser does not know and that do not start with `req-`, names lower-cased, every value decoded in order. */
  readonly other: Readonly<Record<string, readonly string[]>>
  /** The network every part that names one agrees on, absent when none does. */
  readonly network?: BitcoinNetwork
}

const SCHEME = /^bitcoin:/i
const PRINTABLE_ASCII = /^[\x21-\x7e]+$/
const KEY = /^[a-z0-9][a-z0-9._-]*$/
const AMOUNT = /^(0|[1-9]\d{0,7})(\.\d{1,8})?$/
const SINGLE = new Set(['amount', 'label', 'message', 'pop'])
const MAX_SATS = 21_000_000 * 100_000_000
const UNSAFE_TEXT = /[\p{Cc}\u202a-\u202e\u2066-\u2069\u2028\u2029]/u
/** The two joiners and the variation selectors, among them the Mongolian free ones: what ordinary words (a joined emoji, a Persian word) are written with. */
const JOINING = String.raw`\u200c\u200d${VARIATION_SELECTORS}\u180B-\u180D\u180F`
/**
 * What a program or an app is not handed in a parameter's value (a label, a message, `pop` or any other): every character that draws as nothing or as a
 * blank (`HIDDEN_CHARACTERS`), and a joiner or variation selector that comes first or stands in a run of three or more, which would carry words of its
 * own. A soft hyphen, U+0600-U+0605, the zero-width space a Khmer text may use and a code point this build does not assign (a newer emoji) stay refused
 * here, though the built-in wallet's sheet reads them.
 */
const NOT_HANDED_OFF = new RegExp(String.raw`(?![${JOINING}])[${HIDDEN_CHARACTERS}]|^[${JOINING}]|[${JOINING}]{3}`, 'u')
const LNO = /^lno1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{20,2000}$/
const SEGWIT_HRP: Readonly<Record<string, BitcoinNetwork>> = { bc: 'mainnet', tb: 'testnet', bcrt: 'regtest' }
const BOLT11_HRP = /^ln(bc|tbs|tb|bcrt)(?:\d+[munp]?)?$/
const BOLT11_NETWORK: Readonly<Record<string, BitcoinNetwork>> = { bc: 'mainnet', tb: 'testnet', tbs: 'testnet', bcrt: 'regtest' }
const BASE58_VERSION: Readonly<Record<number, BitcoinNetwork>> = { 0x00: 'mainnet', 0x05: 'mainnet', 0x6f: 'testnet', 0xc4: 'testnet' }

/**
 * Percent-decodes `text` as UTF-8, or undefined for a bad escape, a malformed sequence or, unless `anyText`, a character a dialog could be
 * spoofed with. The label and the message are decoded with `anyText`: they are the page's words, which the payment sheet spells character by
 * character (a line break or a tab as a space) in the one place that shows them.
 */
function decodeComponent (text: string, anyText = false): string | undefined {
  if (/%(?![0-9a-fA-F]{2})/.test(text)) return undefined
  let decoded: string
  try {
    decoded = decodeURIComponent(text)
  } catch {
    return undefined
  }
  return !anyText && UNSAFE_TEXT.test(decoded) ? undefined : decoded
}

function doubleSha256 (bytes: Uint8Array): Uint8Array {
  return sha256(sha256(bytes))
}

function legacyAddressNetwork (text: string): BitcoinNetwork | undefined {
  if (text.length < 26 || text.length > 35) return undefined
  let bytes: Uint8Array
  try {
    bytes = base58btc.baseDecode(text)
  } catch {
    return undefined
  }
  if (bytes.length !== 25) return undefined
  const network = BASE58_VERSION[bytes[0]!]
  if (network === undefined) return undefined
  const checksum = doubleSha256(bytes.subarray(0, 21)).subarray(0, 4)
  return checksum.every((byte, i) => byte === bytes[21 + i]) ? network : undefined
}

function segwitAddress (text: string): { address: string, network: BitcoinNetwork } | undefined {
  const decoded = bech32Decode(text, 90)
  if (decoded === undefined) return undefined
  const network = SEGWIT_HRP[decoded.hrp]
  const version = decoded.words[0]
  if (network === undefined || version === undefined || version > 16) return undefined
  if (decoded.variant !== (version === 0 ? 'bech32' : 'bech32m')) return undefined
  const program = regroupBits(decoded.words.slice(1), 5, 8)
  if (program === undefined || program.length < 2 || program.length > 40) return undefined
  if (version === 0 && program.length !== 20 && program.length !== 32) return undefined
  return { address: text.toLowerCase(), network }
}

function address (text: string): { address: string, network: BitcoinNetwork } | undefined {
  const segwit = segwitAddress(text)
  if (segwit !== undefined) return segwit
  const network = legacyAddressNetwork(text)
  return network === undefined ? undefined : { address: text, network }
}

function bolt11 (text: string): { invoice: string, network: BitcoinNetwork } | undefined {
  const decoded = bech32Decode(text, 2000)
  if (decoded === undefined || decoded.variant !== 'bech32') return undefined
  const match = BOLT11_HRP.exec(decoded.hrp)
  // A 7-word timestamp and a 104-word signature with its recovery id come before anything else.
  if (match === null || decoded.words.length < 111) return undefined
  return { invoice: text.toLowerCase(), network: BOLT11_NETWORK[match[1]!]! }
}

function silentPayment (text: string): { sp: string, network: BitcoinNetwork } | undefined {
  const decoded = bech32Decode(text, 1023)
  if (decoded === undefined || decoded.variant !== 'bech32m') return undefined
  if (decoded.hrp !== 'sp' && decoded.hrp !== 'tsp') return undefined
  const version = decoded.words[0]
  // Version 0 is exactly two 33-byte keys; later versions up to 30 may only append (BIP-352).
  if (version === undefined || version > 30 || (version === 0 ? decoded.words.length !== 107 : decoded.words.length < 107)) return undefined
  return { sp: text.toLowerCase(), network: decoded.hrp === 'sp' ? 'mainnet' : 'testnet' }
}

/** Parses `uri` as a BIP-321 link, or says why it is not one. */
export function parseBitcoinUri (uri: string): ParseResult<BitcoinUri> {
  if (uri.length > MAX_LINK_LENGTH) return refuse('too long')
  if (!PRINTABLE_ASCII.test(uri)) return refuse('not printable ASCII')
  if (!SCHEME.test(uri)) return refuse('not a bitcoin: link')
  const rest = uri.slice('bitcoin:'.length)
  if (rest.includes('#')) return refuse('fragment')
  const queryAt = rest.indexOf('?')
  const path = queryAt < 0 ? rest : rest.slice(0, queryAt)
  const query = queryAt < 0 ? undefined : rest.slice(queryAt + 1)

  const networks = new Set<BitcoinNetwork>()
  const out: { -readonly [K in keyof BitcoinUri]: BitcoinUri[K] } = { segwit: [], other: {} }
  const segwit: string[] = []
  const other: Record<string, string[]> = {}

  if (path !== '') {
    const parsed = address(path)
    if (parsed === undefined) return refuse('bad address')
    out.address = parsed.address
    networks.add(parsed.network)
  }

  if (query !== undefined) {
    if (query === '') return refuse('empty query')
    if (query.includes('?')) return refuse('second question mark')
    const seen = new Set<string>()
    for (const pair of query.split('&')) {
      const equals = pair.indexOf('=')
      if (equals < 1) return refuse('parameter without a name or a value separator')
      const rawKey = decodeComponent(pair.slice(0, equals))
      if (rawKey === undefined) return refuse('bad escape or character')
      const key = rawKey.toLowerCase()
      const value = decodeComponent(pair.slice(equals + 1), key === 'label' || key === 'message')
      if (value === undefined) return refuse('bad escape or character')
      if (!KEY.test(key)) return refuse('bad parameter name')
      if (SINGLE.has(key)) {
        if (seen.has(key)) return refuse('repeated amount, label or message')
        seen.add(key)
      }
      if (key.startsWith('req-')) return refuse('required parameter not understood')
      switch (key) {
        case 'amount': {
          const match = AMOUNT.exec(value)
          if (match === null) return refuse('bad amount')
          const sats = Number(match[1]) * 100_000_000 + Number((match[2] ?? '').slice(1).padEnd(8, '0'))
          if (sats > MAX_SATS) return refuse('amount above the supply')
          out.amount = value
          out.amountSats = sats
          break
        }
        case 'label': out.label = value; break
        case 'message': out.message = value; break
        case 'lightning': {
          const parsed = bolt11(value)
          if (parsed === undefined) return refuse('bad lightning invoice')
          out.lightning ??= parsed.invoice
          networks.add(parsed.network)
          break
        }
        case 'lno':
          if (!isBech32Data(value.slice(4)) || !LNO.test(value.toLowerCase())) return refuse('bad offer')
          out.lno ??= value.toLowerCase()
          break
        case 'sp': {
          const parsed = silentPayment(value)
          if (parsed === undefined) return refuse('bad silent payment address')
          out.sp ??= parsed.sp
          networks.add(parsed.network)
          break
        }
        case 'bc':
        case 'tb': {
          const parsed = segwitAddress(value)
          if (parsed === undefined || (key === 'bc') !== (parsed.network === 'mainnet') || (key === 'tb' && parsed.network === 'regtest')) return refuse('bad segwit address')
          segwit.push(parsed.address)
          networks.add(parsed.network)
          break
        }
        case 'pay': {
          const decoded = bech32Decode(value, 1023)
          if (decoded === undefined) return refuse('bad private payment address')
          out.pay ??= value.toLowerCase()
          break
        }
        // `hasOwn`, never `??=`: a name such as `constructor` is already on every object.
        default:
          if (!Object.hasOwn(other, key)) other[key] = []
          other[key]?.push(value)
      }
    }
  }

  if (out.address === undefined && out.lightning === undefined && out.lno === undefined && out.sp === undefined && out.pay === undefined && segwit.length === 0) return refuse('no payment instruction')
  if (networks.size > 1) return refuse('parts disagree on the network')
  const [network] = networks
  return accept({ ...out, segwit, other, ...(network === undefined ? {} : { network }) })
}

/** Whether `uri` is a well-formed `bitcoin:` link, its label and message read as whatever they hold: for the one reader that spells them. */
export function isWellFormedBitcoinUri (uri: string): boolean {
  return parseBitcoinUri(uri).ok
}

/**
 * Whether `uri` is well formed and no parameter's value holds a control, a bidirectional mark or any other character that draws as nothing or as a
 * blank (`NOT_HANDED_OFF`): the form a program or an app may be handed.
 */
export function isPlainBitcoinUri (uri: string): boolean {
  const link = parseBitcoinUri(uri)
  if (!link.ok) return false
  const { label, message, other } = link.value
  return [label ?? '', message ?? '', ...Object.values(other).flat()].every((value) => !NOT_HANDED_OFF.test(value))
}
