// NIP-21 `nostr:` URIs: the scheme and one NIP-19 identifier, nothing after
// it, decoded and checked strictly. A private key (`nsec`) and the retired
// `nrelay` are refused, so a link can never carry a secret into a dialog or an
// app's inbox.

import { bech32Decode, regroupBits } from './bech32.js'
import { accept, MAX_LINK_LENGTH, refuse, type ParseResult } from './result.js'

export type NostrUri =
  | { readonly kind: 'npub', readonly data: { readonly pubkey: string } }
  | { readonly kind: 'note', readonly data: { readonly id: string } }
  | { readonly kind: 'nprofile', readonly data: { readonly pubkey: string, readonly relays: readonly string[] } }
  | { readonly kind: 'nevent', readonly data: { readonly id: string, readonly relays: readonly string[], readonly author?: string, readonly eventKind?: number } }
  | { readonly kind: 'naddr', readonly data: { readonly identifier: string, readonly pubkey: string, readonly eventKind: number, readonly relays: readonly string[] } }

const SCHEME = /^nostr:/i
const PRINTABLE_ASCII = /^[\x21-\x7e]+$/
const MAX_RELAYS = 32

interface Tlv {
  readonly type: number
  readonly value: Uint8Array
}

/** Reads type-length-value entries to the end, or undefined when one is cut short. */
function readTlv (bytes: readonly number[]): Tlv[] | undefined {
  const entries: Tlv[] = []
  let at = 0
  while (at < bytes.length) {
    if (at + 2 > bytes.length) return undefined
    const type = bytes[at]!
    const length = bytes[at + 1]!
    if (at + 2 + length > bytes.length) return undefined
    entries.push({ type, value: Uint8Array.from(bytes.slice(at + 2, at + 2 + length)) })
    at += 2 + length
  }
  return entries
}

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

/** The only entry of `type`, null when there is none, undefined when there are several. */
function only (entries: readonly Tlv[], type: number): Tlv | null | undefined {
  const found = entries.filter((entry) => entry.type === type)
  return found.length === 0 ? null : found.length === 1 ? found[0] : undefined
}

function relaysOf (entries: readonly Tlv[]): string[] | undefined {
  const relays: string[] = []
  for (const entry of entries) {
    if (entry.type !== 1) continue
    // A relay is an ASCII ws: or wss: URL with no credentials; NIP-19 puts no other text in this entry.
    if (entry.value.some((b) => b < 0x21 || b > 0x7e)) return undefined
    const text = String.fromCharCode(...entry.value)
    let url: URL
    try {
      url = new URL(text)
    } catch {
      return undefined
    }
    if ((url.protocol !== 'wss:' && url.protocol !== 'ws:') || url.username !== '' || url.password !== '' || url.hash !== '' || url.hostname === '') return undefined
    relays.push(text)
  }
  return relays.length > MAX_RELAYS ? undefined : relays
}

function key32 (entry: Tlv | null | undefined): string | null | undefined {
  if (entry === undefined) return undefined
  if (entry === null) return null
  return entry.value.length === 32 ? hex(entry.value) : undefined
}

function kindOf (entry: Tlv | null | undefined): number | null | undefined {
  if (entry === undefined) return undefined
  if (entry === null) return null
  if (entry.value.length !== 4) return undefined
  return entry.value.reduce((n, b) => n * 256 + b, 0)
}

/** Parses `uri` as a NIP-21 link, or says why it is not one. */
export function parseNostrUri (uri: string): ParseResult<NostrUri> {
  if (uri.length > MAX_LINK_LENGTH) return refuse('too long')
  if (!PRINTABLE_ASCII.test(uri)) return refuse('not printable ASCII')
  if (!SCHEME.test(uri)) return refuse('not a nostr: link')
  const decoded = bech32Decode(uri.slice('nostr:'.length), MAX_LINK_LENGTH)
  if (decoded === undefined || decoded.variant !== 'bech32') return refuse('not a bech32 identifier')
  const bytes = regroupBits(decoded.words, 5, 8)
  if (bytes === undefined) return refuse('bad padding')

  switch (decoded.hrp) {
    case 'nsec': return refuse('a private key')
    case 'npub':
      return bytes.length === 32 ? accept({ kind: 'npub', data: { pubkey: hex(Uint8Array.from(bytes)) } }) : refuse('public key is not 32 bytes')
    case 'note':
      return bytes.length === 32 ? accept({ kind: 'note', data: { id: hex(Uint8Array.from(bytes)) } }) : refuse('event id is not 32 bytes')
    case 'nprofile':
    case 'nevent':
    case 'naddr':
      break
    default: return refuse('unknown identifier kind')
  }

  const entries = readTlv(bytes)
  if (entries === undefined) return refuse('truncated entry')
  const relays = relaysOf(entries)
  if (relays === undefined) return refuse('bad relay')
  const special = only(entries, 0)
  if (special === undefined || special === null) return refuse('special entry missing or repeated')
  const author = key32(only(entries, 2))
  const eventKind = kindOf(only(entries, 3))
  if (author === undefined || eventKind === undefined) return refuse('bad author or kind')

  if (decoded.hrp === 'nprofile') {
    const pubkey = key32(special)
    if (pubkey === undefined || pubkey === null) return refuse('public key is not 32 bytes')
    if (author !== null || eventKind !== null) return refuse('entry not part of an nprofile')
    return accept({ kind: 'nprofile', data: { pubkey, relays } })
  }
  if (decoded.hrp === 'nevent') {
    const id = key32(special)
    if (id === undefined || id === null) return refuse('event id is not 32 bytes')
    return accept({ kind: 'nevent', data: { id, relays, ...(author === null ? {} : { author }), ...(eventKind === null ? {} : { eventKind }) } })
  }
  if (author === null || eventKind === null) return refuse('naddr needs an author and a kind')
  let identifier: string
  try {
    identifier = new TextDecoder('utf-8', { fatal: true }).decode(special.value)
  } catch {
    return refuse('identifier is not UTF-8')
  }
  return accept({ kind: 'naddr', data: { identifier, pubkey: author, eventKind, relays } })
}

/** Whether `uri` is a well-formed `nostr:` link. */
export function isWellFormedNostrUri (uri: string): boolean {
  return parseNostrUri(uri).ok
}
