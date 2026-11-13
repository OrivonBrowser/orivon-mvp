// The shapes of the record values two namespaces share, as text: an ENS text
// record and a DNSLink value both name an Arweave transaction, a torrent or a
// web server this way, and an `eth://` address and an ENS record both name an EthFS file. Pure, so neither namespace imports the other.
// A contract that serves a site through web3:// is named the same way by an ENS text record and by a name resolver's answer.

const ARWEAVE_ID = /^[A-Za-z0-9_-]{43}$/
const HEX_40 = /^[0-9a-fA-F]{40}$/
const HEX_64 = /^[0-9a-fA-F]{64}$/
const BASE32_32 = /^[A-Za-z2-7]{32}$/
const BASE32_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'
/** The multihash prefix of a SHA-256 digest: code 0x12, length 0x20. */
const SHA256_PREFIX = '1220'

/** An Arweave transaction id: 43 characters of base64url, exactly. */
export function parseArweaveId (text: string): string | undefined {
  return ARWEAVE_ID.test(text) ? text : undefined
}

const ETH_URL = /^eth:\/\/(0x[0-9a-fA-F]{40})$/

/**
 * The File pointer an `eth://0x<40 hex>` address names, in lower case: the one form of that address, with nothing after it. A
 * filename, a path, a query, a fragment, another scheme or a pointer of the wrong length give nothing.
 */
export function parseEthUrl (text: string): string | undefined {
  const match = ETH_URL.exec(text)
  return match === null ? undefined : (match[1] as string).toLowerCase()
}

/** The chains whose ids a record may write as the short name of ERC-3770 or as a number: Ethereum, and EthStorage, whose files a contract on Ethereum keeps elsewhere. */
const KNOWN_CHAINS: Readonly<Record<string, 'eth' | 'es-m'>> = { eth: 'eth', '1': 'eth', 'es-m': 'es-m', '333': 'es-m' }

const HEX_ADDRESS = /^0x[0-9a-fA-F]{40}$/
const CHAIN_ADDRESS = /^([A-Za-z0-9-]{1,32}):(0x[0-9a-fA-F]{40})$/
const WEB3_URL = /^web3:\/\/(0x[0-9a-fA-F]{40})(?::([A-Za-z0-9-]{1,32}))?$/

/**
 * The contract a name's website is, as ERC-6821's `contentcontract` text record writes it (`0x...`, or `eth:0x...` with the chain of ERC-3770) and as
 * the `web3` record of a name resolver does (`web3://0x...`, with `:chain` after it when it is not Ethereum): the address in lower case, and the
 * chain, `eth` or `es-m` for the two this build knows by either spelling and any other label as written in lower case. A path, a query, a name
 * or any other text gives nothing.
 */
export function parseWeb3Target (text: string): { readonly address: string, readonly chain: string } | undefined {
  const url = WEB3_URL.exec(text)
  const prefixed = CHAIN_ADDRESS.exec(text)
  const found = HEX_ADDRESS.test(text)
    ? { address: text, label: undefined }
    : url !== null
      ? { address: url[1] as string, label: url[2] }
      : prefixed === null ? undefined : { address: prefixed[2] as string, label: prefixed[1] as string }
  if (found === undefined || (found.label !== undefined && /^0\d/.test(found.label))) return undefined
  const lowered = found.label?.toLowerCase()
  const chain = lowered === undefined ? 'eth' : Object.hasOwn(KNOWN_CHAINS, lowered) ? KNOWN_CHAINS[lowered] as string : lowered
  return { address: found.address.toLowerCase(), chain }
}

/** 32 base32 characters (160 bits) as 40 lowercase hex characters. */
function base32ToHex (text: string): string {
  let bits = 0
  let value = 0
  let hex = ''
  for (const character of text.toLowerCase()) {
    value = (value << 5) | BASE32_ALPHABET.indexOf(character)
    bits += 5
    if (bits >= 8) {
      bits -= 8
      hex += ((value >> bits) & 0xff).toString(16).padStart(2, '0')
    }
  }
  return hex
}

function infohashOf (urn: string): { readonly infohash: string, readonly version: 1 | 2 } | undefined {
  const lower = urn.toLowerCase()
  if (lower.startsWith('urn:btih:')) {
    const hash = urn.slice('urn:btih:'.length)
    if (HEX_40.test(hash)) return { infohash: hash.toLowerCase(), version: 1 }
    return BASE32_32.test(hash) ? { infohash: base32ToHex(hash), version: 1 } : undefined
  }
  if (lower.startsWith('urn:btmh:')) {
    const multihash = urn.slice('urn:btmh:'.length).toLowerCase()
    return multihash.startsWith(SHA256_PREFIX) && HEX_64.test(multihash.slice(SHA256_PREFIX.length))
      ? { infohash: multihash.slice(SHA256_PREFIX.length), version: 2 }
      : undefined
  }
  return undefined
}

function decoded (part: string): string | undefined {
  try {
    return decodeURIComponent(part)
  } catch {
    return undefined
  }
}

/**
 * A magnet link's info-hash, as lowercase hex, and the torrent version it belongs to: `urn:btih:` with 40 hex
 * or 32 base32 characters is version 1, `urn:btmh:1220` with 64 hex is version 2. Every other parameter is
 * ignored. A hybrid link names both; the first written wins. Two different hashes of one version, or an
 * `xt` that is neither well formed nor another kind of urn, give nothing.
 */
export function parseMagnet (text: string): { readonly infohash: string, readonly version: 1 | 2 } | undefined {
  if (!text.startsWith('magnet:?')) return undefined
  const found: Array<{ readonly infohash: string, readonly version: 1 | 2 }> = []
  for (const parameter of text.slice('magnet:?'.length).split('&')) {
    const equals = parameter.indexOf('=')
    if (equals < 0 || parameter.slice(0, equals) !== 'xt') continue
    const urn = decoded(parameter.slice(equals + 1))
    if (urn === undefined) return undefined
    const lower = urn.toLowerCase()
    const named = lower.startsWith('urn:btih:') || lower.startsWith('urn:btmh:')
    const hash = infohashOf(urn)
    if (hash === undefined) {
      if (named) return undefined
      continue
    }
    if (found.some((other) => other.version === hash.version && other.infohash !== hash.infohash)) return undefined
    found.push(hash)
  }
  return found[0]
}

/** Visible ASCII only: the URL parser drops tabs and newlines silently, and a record is never repaired into shape. */
const VISIBLE_ASCII = /^[\x21-\x7e]+$/

/**
 * Whether `text` is an absolute URL of `scheme`: written `<scheme>://host...` with no credentials, query or
 * fragment. The path is free.
 */
export function isAbsoluteUrlOf (text: string, scheme: 'https' | 'http'): boolean {
  if (!VISIBLE_ASCII.test(text) || !text.startsWith(`${scheme}://`) || text.includes('?') || text.includes('#') || text.includes('\\')) return false
  const authority = text.slice(scheme.length + 3).split('/')[0] ?? ''
  if (authority === '' || authority.includes('@')) return false
  try {
    const url = new URL(text)
    return url.protocol === `${scheme}:` && url.hostname !== '' && url.username === '' && url.password === ''
  } catch {
    return false
  }
}

/** The record type a DNSLink value stands for, by its namespace. */
export type DnslinkRecordType = 'ipfs' | 'arw' | 'magnet'

/** The bare forms a `/magnet/` value may take besides a whole `urn:btih:` or `urn:btmh:`: a v1 hash, and a v2 multihash of SHA-256. */
const BARE_MULTIHASH = /^1220[0-9a-fA-F]{64}$/

function magnetOfDnslink (rest: string): ReturnType<typeof parseMagnet> {
  if (!/^[A-Za-z0-9:]+$/.test(rest)) return undefined
  const urn = rest.toLowerCase().startsWith('urn:') ? rest : BARE_MULTIHASH.test(rest) ? `urn:btmh:${rest}` : `urn:btih:${rest}`
  return parseMagnet(`magnet:?xt=${urn}`)
}

/**
 * What a DNSLink value names, by namespace: `/ipfs/` and `/ipns/` are IPFS content, `/arw/<id>` an Arweave transaction and
 * `/magnet/<hash>` a torrent (a `urn:btih:` or `urn:btmh:` hash, or the bare hash). A value of another namespace, or one
 * whose id does not parse, is nothing: it is ignored and never repaired. The IPFS forms are only told apart by namespace here;
 * `dnslinkValues` checks that one can be followed.
 */
export function dnslinkRecordType (value: string): DnslinkRecordType | undefined {
  if (value.startsWith('/ipfs/') || value.startsWith('/ipns/')) return 'ipfs'
  if (value.startsWith('/arw/')) return parseArweaveId(value.slice('/arw/'.length)) === undefined ? undefined : 'arw'
  if (value.startsWith('/magnet/')) return magnetOfDnslink(value.slice('/magnet/'.length)) === undefined ? undefined : 'magnet'
  return undefined
}

/** The most a `DDOC=` version may be: a signed 32-bit integer. */
const MAX_DDOC_VERSION = 2_147_483_647
const DDOC_TXT = /^DDOC=(0|[1-9][0-9]{0,9})\/([0-9a-fA-F]{64})$/

/**
 * Native DDOC's `DDOC=<version>/<hash>` TXT record: the exact prefix, a decimal version with no sign and no leading zero, a
 * slash and the 64 hex digits of the bundle's SHA-256, with surrounding whitespace allowed and nothing else. The hash comes
 * back as ADR-0029's bundle hash, `sha256:<lowercase hex>`.
 */
export function parseDdocTxt (text: string): { readonly version: number, readonly bundleHash: string } | undefined {
  const match = DDOC_TXT.exec(text.trim())
  if (match === null) return undefined
  const version = Number(match[1])
  return version > MAX_DDOC_VERSION ? undefined : { version, bundleHash: `sha256:${(match[2] as string).toLowerCase()}` }
}

/** A DNSLink value as a person is shown it: the first 12 and the last 4 characters of one too long to read whole. */
export function shortDnslinkValue (value: string): string {
  return value.length > 16 ? `${value.slice(0, 12)}\u2026${value.slice(-4)}` : value
}
