// The Nostr event payload: an unsigned event as canonical JSON. The Account reads exactly these bytes, takes the
// public key from its own key, computes the NIP-01 id and signs it, so the event a person confirmed is the event
// that is signed.
import { computeEventId } from '../../nostr/nip01.js'
import { bytesOfHex, hexOf } from '../nostr/npub.js'

export const NOSTR_EVENT = 'nostr-event'

/** What the built-in decoder reads; a larger payload is shown as unreadable, so none is made. */
export const MAX_EVENT_PAYLOAD_BYTES = 262_144
export const MAX_CONTENT_CHARS = 100_000
export const MAX_TAGS = 2048
export const MAX_TAG_ITEMS = 32
export const MAX_TAG_CHARS = 4096

/** A type, not an interface, so it passes as plain data between a Crypto's `prepare` and `finish`. */
export type NostrEventFields = {
  readonly created_at: number
  readonly kind: number
  readonly tags: readonly (readonly string[])[]
  readonly content: string
}

const FIELDS = ['created_at', 'kind', 'tags', 'content']
// NIP-01 escapes seven characters and writes every other one as it is. Libraries disagree about the rest of the
// control characters (JSON escapes them), so an event holding one would get another id from another client.
const NOT_VERBATIM = /[\u0000-\u0007\u000b\u000e-\u001f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/

const plain = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

const text = (value: unknown, limit: number): value is string => typeof value === 'string' && value.length <= limit && !NOT_VERBATIM.test(value)

function tagsOf (value: unknown): value is string[][] {
  return Array.isArray(value) && value.length <= MAX_TAGS &&
    value.every((tag) => Array.isArray(tag) && tag.length >= 1 && tag.length <= MAX_TAG_ITEMS && tag.every((item) => text(item, MAX_TAG_CHARS)))
}

/** The four fields of an unsigned event, copied in canonical order, or null when `value` is anything else: an extra field, a wrong type, a size past a limit. */
export function parseNostrEvent (value: unknown): NostrEventFields | null {
  if (!plain(value)) return null
  const keys = Reflect.ownKeys(value)
  if (keys.length !== FIELDS.length || !FIELDS.every((field) => keys.includes(field))) return null
  const { created_at: createdAt, kind, tags, content } = value
  if (!Number.isSafeInteger(createdAt) || (createdAt as number) < 0) return null
  if (!Number.isInteger(kind) || (kind as number) < 0 || (kind as number) > 65_535) return null
  if (!tagsOf(tags) || !text(content, MAX_CONTENT_CHARS)) return null
  return { created_at: createdAt as number, kind: kind as number, tags: tags.map((tag) => [...tag]), content }
}

/** The payload of `event`, or null when it is not an event or its payload would pass `MAX_EVENT_PAYLOAD_BYTES`. */
export function encodeNostrEvent (event: unknown): Uint8Array | null {
  const parsed = parseNostrEvent(event)
  if (parsed === null) return null
  const bytes = new TextEncoder().encode(JSON.stringify({ created_at: parsed.created_at, kind: parsed.kind, tags: parsed.tags, content: parsed.content }))
  return bytes.length <= MAX_EVENT_PAYLOAD_BYTES ? bytes : null
}

/** The event of a payload, or null unless the bytes are exactly what `encodeNostrEvent` writes for it. One event has one payload, so what is read is what is hashed. */
export function readNostrEvent (payload: Uint8Array): NostrEventFields | null {
  if (!(payload instanceof Uint8Array) || payload.length > MAX_EVENT_PAYLOAD_BYTES) return null
  let event: NostrEventFields | null
  try {
    event = parseNostrEvent(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload)))
  } catch {
    return null
  }
  const canonical = event === null ? null : encodeNostrEvent(event)
  return event !== null && canonical !== null && canonical.length === payload.length && canonical.every((byte, i) => byte === payload[i]) ? event : null
}

/** The NIP-01 id of `event` for the 64 lower-case hexadecimal characters of a public key. */
export function nostrEventId (event: NostrEventFields, publicKeyHex: string): Promise<string> {
  return computeEventId({ ...event, pubkey: publicKeyHex })
}

/** What the Account signs for `payload` under the x-only `publicKey` it holds: the 32 bytes of the id, or null for a payload that is not an event. */
export async function nostrEventDigest (payload: Uint8Array, publicKey: Uint8Array): Promise<Uint8Array | null> {
  const event = readNostrEvent(payload)
  if (event === null || !(publicKey instanceof Uint8Array) || publicKey.length !== 32) return null
  return bytesOfHex(await nostrEventId(event, hexOf(publicKey)), 32)
}
