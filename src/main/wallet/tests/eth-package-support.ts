// The row the wallet's tests give an installed Ethereum Crypto, and the offer of it: no Crypto answers behind them, the tests that need one bring their own.
import { coinRequires } from '../../../wallet/crypto.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'

const ETH_REQUIRES = coinRequires('ETH_0_1')

/** The row the tests give the Ethereum Crypto: the registry's active Crypto of ETH_0_1, as the package's row is once it is installed. */
export const ETH_TEST_CRYPTO_ID = 'builtin:test-installed-ethereum'
export const ETH_TEST_CRYPTO_NAME = 'Orivon Ethereum'

export const ethTestCryptoRow = (): NewBuiltIn => ({ builtIn: true, id: ETH_TEST_CRYPTO_ID, type: 'crypto', key: 'ETH_0_1', name: ETH_TEST_CRYPTO_NAME, provides: ['ETH_0_1'], installedAt: 0 })

/** The offer of that row to the wallet's list of installed Cryptos, as the registry's own read gives it. */
export const ethTestCryptoOffer = (): { readonly id: string, readonly code: string, readonly requires: typeof ETH_REQUIRES } => ({ id: ETH_TEST_CRYPTO_ID, code: 'ETH_0_1', requires: ETH_REQUIRES })
