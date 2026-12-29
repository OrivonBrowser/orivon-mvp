// The row the wallet's tests give an installed Bitcoin Crypto, and the offer of it: no Crypto answers behind them, the tests that need one bring their own.
import { coinRequires } from '../../../wallet/crypto.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'

const BTC_REQUIRES = coinRequires('BTC_0_1')

/** The row the tests give the Bitcoin Crypto: the registry's active Crypto of BTC_0_1, as the package's row is once it is installed. */
export const BTC_TEST_CRYPTO_ID = 'builtin:test-installed-bitcoin'
export const BTC_TEST_CRYPTO_NAME = 'Orivon Bitcoin'

export const btcTestCryptoRow = (): NewBuiltIn => ({ builtIn: true, id: BTC_TEST_CRYPTO_ID, type: 'crypto', key: 'BTC_0_1', name: BTC_TEST_CRYPTO_NAME, provides: ['BTC_0_1'], installedAt: 0 })

/** The offer of that row to the wallet's list of installed Cryptos, as the registry's own read gives it. */
export const btcTestCryptoOffer = (): { readonly id: string, readonly code: string, readonly requires: typeof BTC_REQUIRES } => ({ id: BTC_TEST_CRYPTO_ID, code: 'BTC_0_1', requires: BTC_REQUIRES })
