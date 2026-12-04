// What the build knows of NOSTR_0_1 apart from any Crypto's work: the code and the scheme, the keys a Crypto of it asks for, and how a public key is spelled (the npub and the hexadecimal key).
// The spelling is the browser's own second opinion: whichever Crypto is active, an address a site is given is the one this gives (`integration-crypto.ts` holds an installed Crypto to it). Pure: it holds no key.
import { secp256k1 } from '@noble/curves/secp256k1'
import type { StandardCode } from '../../contracts/index.js'
import type { AddressRequest, CoreCrypto, CryptoRequires } from '../crypto.js'
import { coinRequires } from '../crypto.js'
import { hexOf, npubOf } from './npub.js'

export const NOSTR_CODE: StandardCode = 'NOSTR_0_1'
export const NOSTR_SCHEME = 'secp256k1-schnorr'

export const NOSTR_REQUIRES: CryptoRequires = coinRequires('NOSTR_0_1')

/** The x-only key of a key an Account gives for the schnorr scheme: 32 bytes, or 33 with the prefix of a compressed key. Null when it is not a point of the curve. */
export function xOnlyOf (publicKey: Uint8Array): Uint8Array | null {
  if (!(publicKey instanceof Uint8Array) || (publicKey.length !== 32 && publicKey.length !== 33)) return null
  const compressed = publicKey.length === 32 ? Uint8Array.of(2, ...publicKey) : publicKey
  try {
    secp256k1.ProjectivePoint.fromHex(compressed).assertValidity()
  } catch {
    return null
  }
  return compressed.slice(1)
}

/** What `getPublicKey` answers for a key: both spellings of it, or null when the key is not valid. */
export function nostrKeyAnswer (publicKey: Uint8Array): { readonly hex: string, readonly npub: string } | null {
  const key = xOnlyOf(publicKey)
  const npub = key === null ? null : npubOf(key)
  return key === null || npub === null ? null : { hex: hexOf(key), npub }
}

/** The browser's own spelling of a Nostr address, in the shape an address check takes. */
export const NOSTR_SPELLING: Pick<CoreCrypto, 'addressFromKey'> = {
  addressFromKey: (publicKey: Uint8Array, _request: AddressRequest) => Promise.resolve(nostrKeyAnswer(publicKey)?.npub ?? null)
}
