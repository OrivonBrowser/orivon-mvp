// The browser's second opinion on how an address is spelled: the rule an installed Crypto of the same code is held to, so that the person's sites keep the
// address they have whichever Crypto is active. An address is a function of a public key and the code, so nothing here reads a network or a keystore.
import type { StandardCode } from '../../contracts/index.js'
import { createBtcCrypto } from '../../wallet/btc/btc-crypto.js'
import type { CoreCrypto } from '../../wallet/crypto.js'
import { createEthCrypto } from '../../wallet/eth/eth-crypto.js'
import { createNostrCrypto } from '../../wallet/nostr/nostr-crypto.js'

const NO_CHAIN = async (): Promise<never> => { throw new Error('an address reads no chain') }

/** The browser's own spelling of `code`, or undefined for a code it holds none for. No read of a chain is asked of it. */
export function builtinCryptoFor (code: StandardCode): Pick<CoreCrypto, 'addressFromKey'> | undefined {
  if (code === 'ETH_0_1') return createEthCrypto({ net: NO_CHAIN })
  if (code === 'BTC_0_1') return createBtcCrypto({ publicKey: async () => null, getTransaction: NO_CHAIN })
  if (code === 'NOSTR_0_1') return createNostrCrypto()
  return undefined
}
