// Which payload types a Crypto may ask an Account to sign for each crypto code. The module of a code names no payload types,
// so this is the one list. A digest type is in none of them: an Account signs the 32 bytes of one without reading them, so a
// Crypto that could ask for one could have the person sign anything under the key of an address.
import { BTC_PAYLOAD_TYPES } from './btc.js'
import { ETH_PAYLOAD_TYPES } from './eth.js'
import { NOSTR_EVENT } from './nostr.js'

const BY_CODE: Readonly<Record<string, readonly string[]>> = {
  ETH_0_1: ETH_PAYLOAD_TYPES,
  BTC_0_1: BTC_PAYLOAD_TYPES,
  NOSTR_0_1: [NOSTR_EVENT]
}

/** The payload types a request for `code` may name; none for a code Orivon ships no payload handler for. */
export function payloadTypesFor (code: string): readonly string[] {
  return Object.hasOwn(BY_CODE, code) ? BY_CODE[code] ?? [] : []
}

export function payloadTypeFits (code: string, payloadType: string): boolean {
  return payloadTypesFor(code).includes(payloadType)
}

/** Whether some crypto code Orivon ships builds requests of this type. A coin a site defines may not ask for one: only the coin's own Crypto in Orivon builds them. */
export function isOfficialPayloadType (payloadType: string): boolean {
  return Object.values(BY_CODE).some((types) => types.includes(payloadType))
}
