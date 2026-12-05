// What a person reads before a Nostr signature or a private message is allowed: one line of facts decoded from the
// payload bytes alone, and the tone the confirmation is drawn in.
import { MAX_PLAINTEXT_BYTES, MAX_PAYLOAD_CHARS, MIN_PAYLOAD_CHARS } from '../account.js'
import { clipDrawn, LINE_BREAKS, spellQuoted } from '../../standards/decoders/hidden-characters.js'
import type { BuiltinDecoder } from '../../standards/decoders/types.js'
import { screenEvent } from './kind-screening.js'
import { declareReadingWarnings } from '../reading-warnings.js'
import { NOSTR_EVENT, readNostrEvent, type NostrEventFields } from '../sign-payloads/nostr.js'
import { npubOf } from './npub.js'

export type NostrTone = 'low' | 'medium' | 'high'

interface KindInfo {
  readonly name: string
  readonly tone: NostrTone
  /** What the event does once published, when that is more than saying something. */
  readonly effect?: string
  /** The content is ciphertext and says nothing to the person. */
  readonly sealed?: true
}

const KINDS: ReadonlyMap<number, KindInfo> = new Map([
  [0, { name: 'a profile update', tone: 'high', effect: 'It replaces the profile others see for this key.' }],
  [1, { name: 'a note', tone: 'low' }],
  [3, { name: 'a follow list', tone: 'high', effect: 'It replaces the list of accounts this key follows.' }],
  [4, { name: 'an old-style private message', tone: 'medium', sealed: true }],
  [5, { name: 'a deletion request', tone: 'high', effect: 'It asks relays to delete events.' }],
  [6, { name: 'a repost', tone: 'low' }],
  [7, { name: 'a reaction', tone: 'low' }],
  [14, { name: 'a private chat message', tone: 'medium' }],
  [10_002, { name: 'a relay list', tone: 'high', effect: 'It replaces the relays others use to reach this key.' }],
  [22_242, { name: 'a relay login', tone: 'high', effect: 'It proves to a relay that this key is yours.' }],
  [27_235, { name: 'an HTTP login', tone: 'high', effect: 'It lets whoever receives it act as this key for the web request named next.' }]
])

const RELAY_LOGIN = 22_242
const HTTP_LOGIN = 27_235

const DELEGATION = 'It lets another key sign for this key.'
const PREVIEW_CHARS = 80
const METHOD_CHARS = 12
const TAG_NAMES_SHOWN = 6
const TAG_NAME_CHARS = 8
const NIP04_PAYLOAD = /^[A-Za-z0-9+/]+={0,2}\?iv=[A-Za-z0-9+/]{22}==$/

/** How loudly the confirmation speaks: a delegation and the kinds that change who the key is are high, a kind not listed is at least medium. */
export function nostrTone (event: Pick<NostrEventFields, 'kind' | 'tags'>): NostrTone {
  if (event.tags.some((tag) => tag[0] === 'delegation')) return 'high'
  if (screenEvent(event) === 'silent') return 'low'
  const tone = KINDS.get(event.kind)?.tone
  return tone === undefined || tone === 'low' ? 'medium' : tone
}

/** The tone of a signing payload, or null when the payload is not an event. */
export function nostrTonePayload (payload: Uint8Array): NostrTone | null {
  const event = readNostrEvent(payload)
  return event === null ? null : nostrTone(event)
}

/**
 * What the browser's own reading of an event warns of, as the sentences a caution chip carries: a delegation, and what a login lets whoever receives it do. They are fixed words
 * written for the kind and tag the bytes name, with nothing the page wrote in them (where a login logs in stays a row of the reading, which is the page's text). The sheet draws them as
 * the browser's cautions, whatever an installed Crypto says of the same request.
 */
export function nostrReadingWarnings (payload: Uint8Array): readonly string[] {
  const event = readNostrEvent(payload)
  if (event === null) return []
  const login = event.kind === RELAY_LOGIN || event.kind === HTTP_LOGIN ? KINDS.get(event.kind)?.effect : undefined
  const sentences = [login, event.tags.some((tag) => tag[0] === 'delegation') ? DELEGATION : undefined]
  return sentences.filter((sentence): sentence is string => sentence !== undefined).map((sentence) => sentence.replace(/\.$/, ''))
}

declareReadingWarnings([NOSTR_EVENT], (payload) => nostrReadingWarnings(payload))

/** The start of `text` on one line, quoted, cut where its drawing passes `max` characters, with every character that draws as nothing or as a blank spelled out (`\u{2800}`) so none of it can hide what follows. */
function preview (text: string, max = PREVIEW_CHARS): string {
  const { text: start, cut } = clipDrawn(text.replace(LINE_BREAKS, ' ').replace(/\s+/g, ' ').trim(), max, spellQuoted)
  return `"${start}${cut ? '...' : ''}"`
}

function tagSummary (tags: NostrEventFields['tags']): string {
  const counts = new Map<string, number>()
  for (const tag of tags) {
    const name = clipDrawn((tag[0] ?? '').replace(LINE_BREAKS, ' ').trim(), TAG_NAME_CHARS).text || '?'
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  const shown = [...counts].slice(0, TAG_NAMES_SHOWN).map(([name, count]) => `${name} x${count}`)
  return `${shown.join(', ')}${counts.size > TAG_NAMES_SHOWN ? ', ...' : ''}`
}

/** The value of the tag named `name` when the event has exactly one such tag and it says something, else null. */
function singleTag (tags: NostrEventFields['tags'], name: string): string | null {
  const found = tags.filter((tag) => tag[0] === name)
  const value = found.length === 1 ? found[0]?.[1] : undefined
  return value === undefined || value.trim() === '' ? null : value
}

/** The address a login names, or null when it is not a plain address of the given schemes or hides another host behind a user name. */
function loginAddress (value: string, schemes: readonly string[]): URL | null {
  try {
    const url = new URL(value)
    return schemes.includes(url.protocol) && url.username === '' && url.password === '' && url.host !== '' ? url : null
  } catch {
    return null
  }
}

/** The host of a login's address first, then the address: a long address cannot push the host that really answers out of the preview. */
const addressText = (url: URL, value: string): string => `${preview(url.host)} (${preview(value)})`

/**
 * The line that says where a login logs in: the relay of a relay login, the method and address of an HTTP login, '' for a
 * kind that is no login, and null when a login does not name exactly one place, or names one that cannot be read as an address, because the person could not tell where it works.
 */
function loginTarget (event: NostrEventFields): string | null {
  if (event.kind === RELAY_LOGIN) {
    const relay = singleTag(event.tags, 'relay')
    const url = relay === null ? null : loginAddress(relay, ['ws:', 'wss:'])
    return relay === null || url === null ? null : `Relay: ${addressText(url, relay)}.`
  }
  if (event.kind === HTTP_LOGIN) {
    const method = singleTag(event.tags, 'method')
    const address = singleTag(event.tags, 'u')
    const url = address === null ? null : loginAddress(address, ['http:', 'https:'])
    return method === null || address === null || url === null ? null : `For: ${preview(method, METHOD_CHARS)} ${addressText(url, address)}.`
  }
  return ''
}

function eventFacts (event: NostrEventFields): string | null {
  const info = KINDS.get(event.kind)
  const target = loginTarget(event)
  if (target === null) return null
  const parts = [`Sign ${info?.name ?? 'an event'} (kind ${event.kind}).`]
  if (info?.effect !== undefined) parts.push(info.effect)
  if (target !== '') parts.push(target)
  if (event.tags.some((tag) => tag[0] === 'delegation')) parts.push(DELEGATION)
  if (info?.sealed === true && NIP04_PAYLOAD.test(event.content)) parts.push('Its text is encrypted.')
  else if (event.content.length > 0) parts.push(`Text: ${preview(event.content)}.`)
  if (event.tags.length > 0) parts.push(`Tags: ${tagSummary(event.tags)}.`)
  return parts.join(' ')
}

const ENCRYPT = 1
const DECRYPT = 2

/**
 * The bytes the decoder reads for a private-message call, which has no signed payload: the direction, the peer's key
 * and the text or payload. A signing payload begins with `{`, so the two never read alike.
 */
export function nostrCipherFactsPayload (direction: 'encrypt' | 'decrypt', peerPublicKey: Uint8Array, payload: Uint8Array): Uint8Array | null {
  if (peerPublicKey.length !== 32) return null
  const out = new Uint8Array(1 + peerPublicKey.length + payload.length)
  out[0] = direction === 'encrypt' ? ENCRYPT : DECRYPT
  out.set(peerPublicKey, 1)
  out.set(payload, 1 + peerPublicKey.length)
  return out
}

function cipherFacts (payload: Uint8Array): string | null {
  const peer = npubOf(payload.subarray(1, 33))
  const rest = payload.subarray(33)
  if (peer === null || payload.length < 34) return null
  if (payload[0] === DECRYPT) {
    return rest.length >= MIN_PAYLOAD_CHARS && rest.length <= MAX_PAYLOAD_CHARS ? `Read a private message from ${peer}. Its text stays hidden until it is read.` : null
  }
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(rest)
  } catch {
    return null
  }
  return rest.length >= 1 && rest.length <= MAX_PLAINTEXT_BYTES ? `Encrypt a private message to ${peer}. Text: ${preview(text)}.` : null
}

/** The facts of a Nostr signing payload or of a private-message call. */
export const decodeNostr: BuiltinDecoder = (payload) => {
  if (payload[0] === ENCRYPT || payload[0] === DECRYPT) return cipherFacts(payload)
  const event = readNostrEvent(payload)
  return event === null ? null : eventFacts(event)
}
