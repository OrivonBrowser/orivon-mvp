// CRYPTO_ACCESS_0_1 answered by the browser itself: the standard codes of the cryptocurrencies it has an integration for. A core
// provider (`ProviderBook.add` with `core`), so no integration can answer the code or be asked in the browser's place. It answers
// no code until a cryptocurrency integration has a row that is on, and the list it is given is where those come from.

import { fail } from '../../../broker/errors.js'
import type { CodeProvider } from '../standard-router.js'

export const CRYPTO_ACCESS_PROVIDER_ID = 'builtin-crypto-access'

/** The most codes the module's `supported` answers. */
const MAX_SUPPORTED = 64

const noCodes = (): readonly string[] => []

/** `supported` lists the codes of the cryptocurrencies with an active integration, read at each call. */
export function createCryptoAccessProvider (supported: () => readonly string[] = noCodes): CodeProvider {
  return {
    id: CRYPTO_ACCESS_PROVIDER_ID,
    name: 'Your browser',
    where: 'this computer',
    codes: ['CRYPTO_ACCESS_0_1'],
    async call (_code, fn) {
      if (fn !== 'supported') throw fail('unavailable', 'no provider can answer this call now')
      return supported().slice(0, MAX_SUPPORTED)
    }
  }
}
