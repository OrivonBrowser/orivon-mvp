// The signed event of NOSTR_0_1. It holds no key: it names the keys it needs, writes a signing request the Account can sign, and assembles the signed event; an answer that is not the signature of
// the event by the address's key is `bad-signature`. The private-message calls are `ask.ts`'s and `finish.ts`'s: the Account works them.
import type { AddressRequest, CryptoOperation, CoreCrypto, CryptoRefusal, FinishResult, PlainValue, PrepareResult, SigningSource } from '../../../wallet/crypto.js'
import { nostrAnswerHolds } from '../../../wallet/nostr/nostr-code.js'
import { NOSTR_CODE, NOSTR_REQUIRES, NOSTR_SCHEME, nostrKeyAnswer } from '../../../wallet/nostr/nostr-code.js'
import { bytesOfHex, hexOf, publicKeyOfNpub } from '../../../wallet/nostr/npub.js'
import { encodeNostrEvent, NOSTR_EVENT, nostrEventId, parseNostrEvent, type NostrEventFields } from '../../../wallet/sign-payloads/nostr.js'

const refused = (reason: CryptoRefusal): { readonly ok: false, readonly reason: CryptoRefusal } => ({ ok: false, reason })

/** The event of a `signEvent` call, whose field is `createdAt` because the module language has no underscore in a name; null for anything but exactly the four fields. */
function eventOfCall (value: unknown): NostrEventFields | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || Object.hasOwn(value, 'created_at')) return null
  const { createdAt, ...rest } = value as Record<string, unknown>
  return Object.hasOwn(value, 'createdAt') ? parseNostrEvent({ created_at: createdAt, ...rest }) : null
}

/** What `prepare` keeps for `finish`: the key the event is signed under and the event. */
function carryOf (carry: PlainValue | undefined): { readonly pubkey: string, readonly event: NostrEventFields } | null {
  if (typeof carry !== 'object' || carry === null || carry instanceof Uint8Array || Array.isArray(carry)) return null
  const event = parseNostrEvent((carry as { readonly event?: unknown }).event)
  const pubkey = (carry as { readonly pubkey?: unknown }).pubkey
  return event !== null && typeof pubkey === 'string' && bytesOfHex(pubkey, 32) !== null && pubkey === pubkey.toLowerCase() ? { pubkey, event } : null
}

export function createNostrCrypto (): CoreCrypto {
  return {
    code: NOSTR_CODE,
    requires: NOSTR_REQUIRES,

    addressFromKey (publicKey: Uint8Array, _request: AddressRequest): Promise<string | null> {
      return Promise.resolve(nostrKeyAnswer(publicKey)?.npub ?? null)
    },

    prepare (operation: CryptoOperation, from: SigningSource): Promise<PrepareResult> {
      if (operation.name !== 'signEvent') return Promise.resolve(refused('unsupported-operation'))
      const event = operation.args.length === 1 ? eventOfCall(operation.args[0]) : null
      const payload = event === null ? null : encodeNostrEvent(event)
      const key = publicKeyOfNpub(from.address)
      if (payload === null || event === null || key === null || from.scheme !== NOSTR_SCHEME) return Promise.resolve(refused('bad-arguments'))
      return Promise.resolve({
        ok: true,
        request: { scheme: NOSTR_SCHEME, path: from.path, payloadType: NOSTR_EVENT, payload, context: {} },
        carry: { pubkey: hexOf(key), event }
      })
    },

    async finish (operation: CryptoOperation, carry: PlainValue | undefined, signature: Uint8Array): Promise<FinishResult> {
      if (operation.name !== 'signEvent') return refused('unsupported-operation')
      const kept = carryOf(carry)
      const payload = kept === null ? null : encodeNostrEvent(kept.event)
      const key = kept === null ? null : bytesOfHex(kept.pubkey, 32)
      if (kept === null || payload === null || key === null) return refused('failed')
      if (!await nostrAnswerHolds(payload, key, signature)) return refused('bad-signature')
      const id = await nostrEventId(kept.event, kept.pubkey)
      return { ok: true, result: { id, pubkey: kept.pubkey, createdAt: kept.event.created_at, kind: kept.event.kind, tags: kept.event.tags, content: kept.event.content, sig: hexOf(signature) } }
    }
  }
}
