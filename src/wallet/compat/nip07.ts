// The NIP-07 `window.nostr` mapping: one request of the page in, a plan out, and the check of what the Account signed. Pure: no I/O,
// no key, no grant. `src/main/wallet/compat-nostr.ts` carries a plan out as the origin's own `NOSTR_0_1` code calls, and the page's
// installer is `src/preload/surface/nostr.ts`. Nothing here signs: the module's own `signEvent` does that over the Account, and this
// file only says what to ask it and whether the answer is the event that was asked about.
//
// Everything the page controls is checked here, before any question or call. A page's `pubkey` on an event is a claim, never an input:
// the plan carries it to be held against the key this origin was given.

import type { OrivonErrorCode } from '../../contracts/index.js'
import { validateUnsignedEvent, computeEventId } from '../nostr/nip01.js'
import type { SignedNostrEvent, UnsignedNostrEvent } from '../nostr/nip01.js'

export type { SignedNostrEvent, UnsignedNostrEvent } from '../nostr/nip01.js'

/** The error a page is thrown: the words are the page's to read, the code is one of the browser's own. */
export class NostrRequestError extends Error {
  readonly code: OrivonErrorCode
  constructor (code: OrivonErrorCode, message: string) {
    super(message)
    this.name = 'NostrRequestError'
    this.code = code
  }
}

export const DECLINED_WORDS = 'User rejected the request.'
export const NIP04_WORDS = 'NIP-04 is not supported: its messages are not authenticated. Use NIP-44.'

export const declined = (): NostrRequestError => new NostrRequestError('denied', DECLINED_WORDS)
const invalid = (words: string): NostrRequestError => new NostrRequestError('invalid', words)
const mismatch = (): NostrRequestError => new NostrRequestError('internal', 'The Account answered an event that is not the one that was asked about.')

/** What a refusal of the browser's own call is to a page: a Reject, a decline or a withdrawn grant is the decline; anything else keeps its code and loses its words. */
export function errorOfOrivon (code: string): NostrRequestError {
  switch (code) {
    case 'denied': case 'closed': case 'revoked': return declined()
    case 'invalid': return invalid('The request was refused: check its parameters.')
    case 'unavailable': return new NostrRequestError('unavailable', 'The Orivon wallet cannot answer now.')
    case 'limit': return new NostrRequestError('limit', 'Too many requests.')
    case 'timeout': return new NostrRequestError('timeout', 'The request took too long.')
    default: return new NostrRequestError('internal', 'Internal error')
  }
}

/** The event as `NOSTR_0_1` takes it: the module writes NIP-01's `created_at` as `createdAt`. */
export interface ModuleEvent {
  readonly createdAt: number
  readonly kind: number
  readonly tags: readonly (readonly string[])[]
  readonly content: string
}

export const moduleEventOf = (event: UnsignedNostrEvent): ModuleEvent => ({ createdAt: event.created_at, kind: event.kind, tags: event.tags, content: event.content })

/** The work a request asks for. A `value` plan is answered with no grant and no call. */
export type NostrPlan =
  | { readonly kind: 'value', readonly value: unknown }
  | { readonly kind: 'public-key' }
  /** `pubkey` is what the page wrote on the event, lower-cased, to be held against the key this origin was given before anything is signed. */
  | { readonly kind: 'sign', readonly event: UnsignedNostrEvent, readonly pubkey: string | undefined }
  | { readonly kind: 'cipher', readonly direction: 'encrypt' | 'decrypt', readonly peer: string, readonly text: string }

const KEY = /^[0-9a-fA-F]{64}$/
const SIGNED_KEY = /^[0-9a-f]{64}$/
const SIGNATURE = /^[0-9a-f]{128}$/
/** What a client may leave on the event it hands to be signed: the key it believes it signs as, and an id or signature it will not get to keep. */
const EVENT_FIELDS: ReadonlySet<string | symbol> = new Set(['created_at', 'kind', 'tags', 'content', 'pubkey', 'id', 'sig'])
const MAX_TEXT = 100_000

function argumentsOf (params: unknown, count: number): readonly unknown[] {
  if (!Array.isArray(params) || params.length !== count) throw invalid(`Expected ${String(count)} argument${count === 1 ? '' : 's'}.`)
  return params
}

function eventOf (raw: unknown): { readonly event: UnsignedNostrEvent, readonly pubkey: string | undefined } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw invalid('The event must be an object.')
  for (const key of Reflect.ownKeys(raw)) {
    if (!EVENT_FIELDS.has(key)) throw invalid('The event has a field NIP-01 does not know.')
  }
  try {
    validateUnsignedEvent(raw)
  } catch (error) {
    throw invalid((error as Error).message)
  }
  const claimed = (raw as { pubkey?: unknown }).pubkey
  if (claimed !== undefined && (typeof claimed !== 'string' || !KEY.test(claimed))) throw invalid('The pubkey of the event must be 64 hexadecimal characters.')
  const { created_at: createdAt, kind, tags, content } = raw
  return { event: { created_at: createdAt, kind, tags: tags.map((tag) => [...tag]), content }, pubkey: claimed?.toLowerCase() }
}

function cipherOf (direction: 'encrypt' | 'decrypt', params: unknown): NostrPlan {
  const [peer, text] = argumentsOf(params, 2)
  if (typeof peer !== 'string' || !KEY.test(peer)) throw invalid('The other person\'s key must be 64 hexadecimal characters.')
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_TEXT) throw invalid('The text must be a string of 1 to 100000 characters.')
  return { kind: 'cipher', direction, peer: peer.toLowerCase(), text }
}

/** What a request of `window.nostr` means. A method it does not know is refused; NIP-04 is named and refused, and is never answered with NIP-44. */
export function planNostrRequest (method: string, params: unknown): NostrPlan {
  switch (method) {
    case 'getPublicKey': return { kind: 'public-key' }
    case 'getRelays': return { kind: 'value', value: {} }
    case 'signEvent': return { kind: 'sign', ...eventOf(argumentsOf(params, 1)[0]) }
    case 'nip44.encrypt': return cipherOf('encrypt', params)
    case 'nip44.decrypt': return cipherOf('decrypt', params)
    case 'nip04.encrypt': case 'nip04.decrypt': throw new NostrRequestError('unavailable', NIP04_WORDS)
    default: throw invalid('The method does not exist or is not available.')
  }
}

/** The key out of `NOSTR_0_1.getPublicKey`'s answer, lower-case hexadecimal as NIP-07 writes it. */
export function keyOfAnswer (answer: unknown): string {
  const hex = typeof answer === 'object' && answer !== null ? (answer as { hex?: unknown }).hex : undefined
  if (typeof hex !== 'string' || !SIGNED_KEY.test(hex)) throw mismatch()
  return hex
}

/**
 * What the Account answered, held against what was asked and against the key the origin was given, then written as NIP-07 writes it. The
 * Account is trusted to sign; this is the page-facing check that the answer is the event asked about under the key the page saw:
 * the fields equal, the id the NIP-01 hash of them under that key, a signature of the right shape.
 */
export async function signedEventOf (asked: UnsignedNostrEvent, answer: unknown, ownKey: string): Promise<SignedNostrEvent> {
  if (typeof answer !== 'object' || answer === null) throw mismatch()
  const { id, pubkey, createdAt, kind, tags, content, sig } = answer as Record<string, unknown>
  if (typeof id !== 'string' || typeof sig !== 'string' || !SIGNATURE.test(sig)) throw mismatch()
  if (pubkey !== ownKey) throw mismatch()
  if (createdAt !== asked.created_at || kind !== asked.kind || content !== asked.content || JSON.stringify(tags) !== JSON.stringify(asked.tags)) throw mismatch()
  if (id !== await computeEventId({ pubkey: ownKey, created_at: asked.created_at, kind: asked.kind, tags: asked.tags, content: asked.content })) throw mismatch()
  return { id, pubkey: ownKey, created_at: asked.created_at, kind: asked.kind, tags: asked.tags, content: asked.content, sig }
}
