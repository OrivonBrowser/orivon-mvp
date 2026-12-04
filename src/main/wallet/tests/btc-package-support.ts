// The Bitcoin Crypto of the wallet package, standing in the wallet's tests as an installed Crypto does: the package's own functions of `CRYPTO_RULES_0_2` answer through the proxy the wallet
// uses (`integration-crypto.ts`), and the reads of the chain they make go to the test's own answer, as the package's handle on `BTC_NET_0_1_READONLY` would. No host and no channel: only the
// package's code and the wallet's check of its answers are real.
import type { CodeHandle, IntegrationCallContext, OrivonUse } from '../../../contracts/index.js'
import { createBtcRules } from '../../../packages/wallet/btc/provider.js'
import { createTransactionReader } from '../../../packages/wallet/btc/net.js'
import type { CoreCrypto, CryptoIdentity, CryptoProvider } from '../../../wallet/crypto.js'
import { BTC_REQUIRES } from '../../../wallet/btc/btc-code.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { createIntegrationCrypto } from '../integration-crypto.js'

/** The row the tests give the Bitcoin Crypto: the registry's active Crypto of BTC_0_1, as the package's row is once it is installed. */
export const BTC_TEST_CRYPTO_ID = 'builtin:test-installed-bitcoin'
export const BTC_TEST_CRYPTO_NAME = 'Orivon Bitcoin'

export const btcTestCryptoRow = (): NewBuiltIn => ({ builtIn: true, id: BTC_TEST_CRYPTO_ID, type: 'crypto', key: 'BTC_0_1', name: BTC_TEST_CRYPTO_NAME, provides: ['BTC_0_1'], installedAt: 0 })

/** The offer of that row to the wallet's list of installed Cryptos, as the registry's own read gives it. */
export const btcTestCryptoOffer = (): { readonly id: string, readonly code: string, readonly requires: typeof BTC_REQUIRES } => ({ id: BTC_TEST_CRYPTO_ID, code: 'BTC_0_1', requires: BTC_REQUIRES })

export interface BtcPackageOptions {
  /** The answer of the chain to one read: what the node behind `BTC_NET_0_1_READONLY` says. */
  readonly read: (fn: string, args: readonly unknown[]) => unknown
  readonly builtin: Pick<CoreCrypto, 'addressFromKey'>
  readonly by?: Pick<CryptoIdentity, 'id' | 'name'>
  readonly strike?: (reason: string) => void
}

/** The package's Bitcoin Crypto as the wallet holds an installed one. */
export function btcPackageCrypto (options: BtcPackageOptions): CryptoProvider {
  const rules = createBtcRules({ reader: createTransactionReader() })
  // A handle is no promise: asked for `then`, it has none, or awaiting it would call a read that never answers.
  const handle = new Proxy({}, { get: (_target, name) => name === 'then' ? undefined : async (...args: unknown[]) => await Promise.resolve(options.read(String(name), args)) }) as unknown as CodeHandle
  const use = (async () => await Promise.resolve(handle)) as unknown as OrivonUse
  const context = { depth: 1, deadlineAt: Number.POSITIVE_INFINITY, signal: new AbortController().signal, use, progress: () => {}, prove: () => {} } as unknown as IntegrationCallContext
  return createIntegrationCrypto({
    code: 'BTC_0_1',
    by: options.by ?? { id: BTC_TEST_CRYPTO_ID, name: BTC_TEST_CRYPTO_NAME },
    requires: BTC_REQUIRES,
    builtin: options.builtin,
    call: async (fn, args) => await (rules[fn] as (context: IntegrationCallContext, ...given: readonly unknown[]) => unknown)(context, ...args),
    strike: options.strike ?? (() => {})
  })
}
