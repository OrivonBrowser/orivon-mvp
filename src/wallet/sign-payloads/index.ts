// Every payload type an Account knows how to hash and sign, as one list. A package that adds a payload type adds its
// word on a line here, beside the file that signs it; a request naming a word that is not here is refused.

export const PAYLOAD_TYPES: readonly string[] = [
  'nostr-event',
  'eth-transaction',
  'eth-personal-message',
  'eth-typed-data',
  'btc-psbt',
  'btc-bip322',
  'btc-bip137',
  'btc-swap-refund',
  'digest-ecdsa',
  'digest-schnorr'
]

export function isPayloadType (text: string): boolean {
  return PAYLOAD_TYPES.includes(text)
}
