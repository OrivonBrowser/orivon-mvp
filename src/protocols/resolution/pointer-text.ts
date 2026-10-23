// The shapes of the record values two namespaces share, as text: an ENS text
// record and a DNSLink value both name an Arweave transaction, a torrent or a
// web server this way. Pure, so neither namespace imports the other.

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
