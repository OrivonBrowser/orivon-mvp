// What the build knows of ETH_0_1 apart from any Crypto's work: the code and the keys a Crypto of it asks for, the form of the reads of the chain a Crypto makes, the most gas one
// transaction may ask for, and how an address is spelled from a public key. The spelling is the browser's own second opinion: whichever Crypto is active, an address a site is given is
// the one this gives (`integration-crypto.ts` holds an installed Crypto to it). Pure: it reads no chain and keeps no key.
import type { AddressRequest, CoreCrypto, CryptoRequires } from '../crypto.js'
import { coinRequires } from '../crypto.js'
import { addressOfPublicKey, toChecksumAddress } from '../sign-payloads/eth-address.js'

/** One call to ETH_NET_0_1_READONLY: the function name and its arguments. */
export type EthNetCall = (fn: string, args: readonly unknown[]) => Promise<unknown>

export const ETH_CODE = 'ETH_0_1'
export const ETH_REQUIRES: CryptoRequires = coinRequires('ETH_0_1')

/** No transaction may ask for more gas than this: past it, no block takes it. */
export const MAX_GAS = 30_000_000

/** The checksummed address of a public key, or null when the key is not one an address can be made of. */
export function ethAddressFromKey (publicKey: Uint8Array): string | null {
  const address = addressOfPublicKey(publicKey)
  return address === null ? null : toChecksumAddress(address)
}

/** The browser's own spelling of an Ethereum address, in the shape an address check takes. */
export const ETH_SPELLING: Pick<CoreCrypto, 'addressFromKey'> = {
  addressFromKey: async (publicKey: Uint8Array, _request: AddressRequest) => ethAddressFromKey(publicKey)
}
