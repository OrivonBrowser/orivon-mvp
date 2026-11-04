// The Cryptos the build ships, as far as spelling an address goes: the rule an installed Crypto of the same code is held to. An address
// is a function of a public key and the code, so nothing here reads a network or a keystore.
import type { StandardCode } from '../../contracts/index.js'
import type { CryptoProvider } from '../../wallet/crypto.js'
import { createEthCrypto } from '../../wallet/eth/eth-crypto.js'
import { createNostrCrypto } from '../../wallet/nostr/nostr-crypto.js'

/** The build's Crypto of `code` for addresses, or undefined for a code it ships none for. Ethereum is asked for no read of the chain. */
export function builtinCryptoFor (code: StandardCode): Pick<CryptoProvider, 'addressFromKey'> | undefined {
  if (code === 'ETH_0_1') return createEthCrypto({ net: async () => { throw new Error('an address reads no chain') } })
  if (code === 'NOSTR_0_1') return createNostrCrypto()
  return undefined
}
