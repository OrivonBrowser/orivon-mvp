// The Nostr Crypto of the wallet package, standing in the wallet's tests as an installed Crypto does: the package's own functions of `CRYPTO_RULES_0_2` answer through the client the wallet uses
// (`crypto-client.ts`). No host and no channel: only the package's code and the wallet's check of its answers are real.
import type { IntegrationCallContext } from '../../../contracts/index.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { createNostrRules } from '../../../packages/wallet/nostr/provider.js'
import { coinRequires } from '../../../wallet/crypto.js'
import { createCryptoClient } from '../crypto-client.js'
import type { CryptoClient } from '../crypto-client.js'

const NOSTR_REQUIRES = coinRequires('NOSTR_0_1')

/** The row the tests give the Nostr Crypto: the registry's active Crypto of NOSTR_0_1, as the package's row is once it is installed. */
export const NOSTR_TEST_CRYPTO_ID = 'builtin:test-installed-nostr'
export const NOSTR_TEST_CRYPTO_NAME = 'Orivon Nostr'

export const nostrTestCryptoRow = (): NewBuiltIn => ({ builtIn: true, id: NOSTR_TEST_CRYPTO_ID, type: 'crypto', key: 'NOSTR_0_1', name: NOSTR_TEST_CRYPTO_NAME, provides: ['NOSTR_0_1'], installedAt: 0 })

/** The offer of that row to the wallet's list of installed Cryptos, as the registry's own read gives it. */
export const nostrTestCryptoOffer = (): { readonly id: string, readonly code: string, readonly requires: typeof NOSTR_REQUIRES } => ({ id: NOSTR_TEST_CRYPTO_ID, code: 'NOSTR_0_1', requires: NOSTR_REQUIRES })

/** The package's Nostr Crypto as the wallet holds an installed one. */
export function nostrPackageCrypto (): CryptoClient {
  const rules = createNostrRules()
  const context = {} as unknown as IntegrationCallContext
  return createCryptoClient({
    code: 'NOSTR_0_1',
    by: { id: NOSTR_TEST_CRYPTO_ID, name: NOSTR_TEST_CRYPTO_NAME },
    requires: NOSTR_REQUIRES,
    call: async (fn, args) => await (rules[fn] as (context: IntegrationCallContext, ...given: readonly unknown[]) => unknown)(context, ...args),
    strike: () => {}
  })
}
