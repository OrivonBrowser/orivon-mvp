// The Ethereum Crypto of the wallet package, standing in the wallet's tests as an installed Crypto does: the package's own functions of `CRYPTO_RULES_0_2` answer through the proxy the wallet
// uses (`integration-crypto.ts`), and the reads of the chain they make go to the test's own answer, as the package's handle on `ETH_NET_0_1_READONLY` would. No host and no channel: only the
// package's code and the wallet's check of its answers are real.
import type { CodeHandle, IntegrationCallContext, OrivonUse } from '../../../contracts/index.js'
import { createEthRules } from '../../../packages/wallet/eth/provider.js'
import { createChainReader } from '../../../packages/wallet/eth/net.js'
import type { CoreCrypto, CryptoIdentity, CryptoProvider } from '../../../wallet/crypto.js'
import { ETH_REQUIRES } from '../../../wallet/eth/eth-code.js'
import { createIntegrationCrypto } from '../integration-crypto.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'

/** The row the tests give the Ethereum Crypto: the registry's active Crypto of ETH_0_1, as the package's row is once it is installed. */
export const ETH_TEST_CRYPTO_ID = 'builtin:test-installed-ethereum'
export const ETH_TEST_CRYPTO_NAME = 'Orivon Ethereum'

export const ethTestCryptoRow = (): NewBuiltIn => ({ builtIn: true, id: ETH_TEST_CRYPTO_ID, type: 'crypto', key: 'ETH_0_1', name: ETH_TEST_CRYPTO_NAME, provides: ['ETH_0_1'], installedAt: 0 })

/** The offer of that row to the wallet's list of installed Cryptos, as the registry's own read gives it. */
export const ethTestCryptoOffer = (): { readonly id: string, readonly code: string, readonly requires: typeof ETH_REQUIRES } => ({ id: ETH_TEST_CRYPTO_ID, code: 'ETH_0_1', requires: ETH_REQUIRES })

export interface EthPackageOptions {
  /** The answer of the chain to one read: what the node behind `ETH_NET_0_1_READONLY` says. */
  readonly read: (fn: string, args: readonly unknown[]) => unknown
  readonly builtin: Pick<CoreCrypto, 'addressFromKey'>
  readonly by?: Pick<CryptoIdentity, 'id' | 'name'>
  readonly strike?: (reason: string) => void
}

/** The package's Ethereum Crypto as the wallet holds an installed one. One Crypto serves one call, and its reads of the chain are shared for the call as the package shares them, so a test counts what a call asks of the node. */
export function ethPackageCrypto (options: EthPackageOptions): CryptoProvider {
  const rules = createEthRules({ reader: createChainReader(() => 0) })
  // A handle is no promise: asked for `then`, it has none, or awaiting it would call a read that never answers.
  const handle = new Proxy({}, { get: (_target, name) => name === 'then' ? undefined : async (...args: unknown[]) => await Promise.resolve(options.read(String(name), args)) }) as unknown as CodeHandle
  const use = (async () => await Promise.resolve(handle)) as unknown as OrivonUse
  const context = { depth: 1, deadlineAt: Number.POSITIVE_INFINITY, signal: new AbortController().signal, use, progress: () => {}, prove: () => {} } as unknown as IntegrationCallContext
  return createIntegrationCrypto({
    code: 'ETH_0_1',
    by: options.by ?? { id: ETH_TEST_CRYPTO_ID, name: ETH_TEST_CRYPTO_NAME },
    requires: ETH_REQUIRES,
    builtin: options.builtin,
    call: async (fn, args) => await (rules[fn] as (context: IntegrationCallContext, ...given: readonly unknown[]) => unknown)(context, ...args),
    strike: options.strike ?? (() => {})
  })
}
