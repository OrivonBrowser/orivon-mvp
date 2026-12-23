// Which payload types a request may name: for each crypto code those its coin file says, and in all the ones the coin files name with the two digest types.
// The module of a code names no payload types, so the coin files are the one list. A digest type is in none of them: an Account signs the 32 bytes of one
// without reading them, so a Crypto that could ask for one could have the person sign anything under the key of an address.
import { coinPayloadTypes, payloadTypesOf } from './index.js'

export const PAYLOAD_TYPES: readonly string[] = [...coinPayloadTypes(), 'digest-ecdsa', 'digest-schnorr']

/** Whether an Account knows how to hash and sign this type: a request naming a word that is not here is refused. */
export function isPayloadType (text: string): boolean {
  return PAYLOAD_TYPES.includes(text)
}

/** The payload types a request for `code` may name; none for a code with no coin file. */
export function payloadTypesFor (code: string): readonly string[] {
  return payloadTypesOf(code)
}

export function payloadTypeFits (code: string, payloadType: string): boolean {
  return payloadTypesFor(code).includes(payloadType)
}

/** Whether some coin file names this type. A coin a site defines may not ask for one: only a coin Orivon holds a file for builds them. */
export function isOfficialPayloadType (payloadType: string): boolean {
  return coinPayloadTypes().includes(payloadType)
}
