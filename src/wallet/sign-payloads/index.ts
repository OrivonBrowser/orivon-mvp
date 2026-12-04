// Every payload type an Account knows how to hash and sign, as one list: those the coin files name (`src/standards/coins/`) and the two digest types, which are in
// no coin file. A request naming a word that is not here is refused.
import { coinPayloadTypes } from '../../standards/coins/index.js'

export const PAYLOAD_TYPES: readonly string[] = [...coinPayloadTypes(), 'digest-ecdsa', 'digest-schnorr']

export function isPayloadType (text: string): boolean {
  return PAYLOAD_TYPES.includes(text)
}
