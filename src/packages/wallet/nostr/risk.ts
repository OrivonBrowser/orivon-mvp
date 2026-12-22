// How loudly the Nostr Crypto asks for a request, on the scale grants use (`riskLevelOf`): a signed event by what its kind and tags do once published (the reading `facts.ts` writes), a private
// message High on every call, since sealing hands the other key a text and opening reveals one. Bytes that are not of the type named are rated as nothing. Pure.
import { CIPHER_SCHEME } from '../../../wallet/account.js'
import { nostrTonePayload } from '../../../wallet/nostr/nostr-decoder.js'
import type { NostrTone } from '../../../wallet/nostr/nostr-decoder.js'
import { NOSTR_EVENT } from '../../../wallet/sign-payloads/nostr.js'

const RISK: Readonly<Record<NostrTone, number>> = { low: 2, medium: 5, high: 8 }
const CIPHER_RISK = RISK.high

/** The first byte of the bytes a cipher call's facts are read from: the direction, never `{`. */
const isCipherFacts = (payload: Uint8Array): boolean => payload[0] === 1 || payload[0] === 2

/** The risk of `payload` asked as `payloadType`, or null for a type that is none of the Nostr Crypto's or bytes that are not of that type. */
export function nostrRisk (payloadType: string, payload: Uint8Array): number | null {
  if (payloadType === CIPHER_SCHEME) return isCipherFacts(payload) ? CIPHER_RISK : null
  if (payloadType !== NOSTR_EVENT) return null
  const tone = nostrTonePayload(payload)
  return tone === null ? null : RISK[tone]
}
