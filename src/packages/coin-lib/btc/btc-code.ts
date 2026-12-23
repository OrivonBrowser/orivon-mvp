// What the build knows of BTC_0_1 apart from any Crypto's work: the code and the keys a Crypto of it asks for, the chain word of its requests, and how an address is spelled from a public
// key and the network and algorithm a request names. The spelling is the browser's own second opinion: whichever Crypto is active, an address a site is given is the one this gives
// (`integration-crypto.ts` holds an installed Crypto to it). Pure: it reads no chain and keeps no key.
import type { AddressRequest, CoreCrypto, CryptoRequires, SigningSource } from '../../../wallet/crypto.js'
import { coinRequires } from '../../../wallet/crypto.js'
import type { SignRequest } from '../../../wallet/account.js'
import { decodeAddress, encodeAddress, scriptKind, scriptOfKey, type BtcNetwork } from './btc-address.js'
import { BTC_CODE, parseFormat, type BtcFormat } from './btc-format.js'
import { coinOf, KIND_OF_PURPOSE, parseBtcPath, schemeOfPurpose } from './btc-paths.js'

export { BTC_CODE }

/** The keys a Crypto of BTC_0_1 asks an Account for: the BIP-84 and BIP-86 subtrees, whatever the coin type; the BIP-44 and BIP-49 accounts are held back, asked for by nothing yet. */
export const BTC_REQUIRES: CryptoRequires = coinRequires('BTC_0_1')

/** The chain word of a sign request's context. */
export const BTC_CHAIN = 'bitcoin'

/** The network the site's chosen address is for, when it is a native segwit or taproot address the path agrees with. */
export function networkOfSource (from: SigningSource): BtcNetwork | null {
  const decoded = decodeAddress(from.address)
  const parts = parseBtcPath(from.path)
  if (decoded === null || parts === null || decoded.legacy || KIND_OF_PURPOSE[parts.purpose] !== scriptKind(decoded.script) || coinOf(decoded.network) !== parts.coin) return null
  return decoded.network
}

/** What a request of `network` says of its chain. */
export function contextFor (network: BtcNetwork): SignRequest['context'] {
  return { chain: BTC_CHAIN, network }
}

/** The algorithm of the key at the chosen path: a Crypto states one scheme, so a taproot list is asked for with the path's own. */
export function schemeFor (from: SigningSource): string {
  const parts = parseBtcPath(from.path)
  return parts === null ? from.scheme : schemeOfPurpose(parts.purpose)
}

function formatFor (request: AddressRequest): BtcFormat | null {
  const parts = parseBtcPath(request.path)
  if (parts === null) return null
  const kind = KIND_OF_PURPOSE[parts.purpose]
  if (request.format === undefined) return { kind, network: parts.coin === 0 ? 'mainnet' : 'testnet' }
  const format = parseFormat(request.format)
  return format === null || format.kind !== kind || coinOf(format.network) !== parts.coin ? null : format
}

/** The address of a public key at a path, in the format the request names, or null when the key or the request does not fit. */
export function btcAddressFromKey (publicKey: Uint8Array, request: AddressRequest): string | null {
  const format = formatFor(request)
  if (format === null) return null
  const script = scriptOfKey(publicKey, format.kind)
  return script === null ? null : encodeAddress(script, format.network)
}

/** The browser's own spelling of a Bitcoin address, in the shape an address check takes. */
export const BTC_SPELLING: Pick<CoreCrypto, 'addressFromKey'> = {
  addressFromKey: async (publicKey: Uint8Array, request: AddressRequest) => btcAddressFromKey(publicKey, request)
}
