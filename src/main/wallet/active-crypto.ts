// The Crypto that answers a call of a coin the build ships no Crypto of in core: the installed one the registry has active for the code. An installed Crypto answers for the wallet as every
// one does (`integration-crypto.ts`), held to the browser's own spelling of an address; with none active the call is unavailable, as a call of a code with no provider is.
import { fail } from '../../broker/errors.js'
import type { StandardCode } from '../../contracts/index.js'
import type { CryptoProvider } from '../../wallet/crypto.js'
import type { ProviderContext } from '../standards/standard-router.js'
import { builtinCryptoFor } from './builtin-cryptos.js'
import type { InstalledCryptos } from './installed-cryptos.js'

export function activeCrypto (cryptos: Pick<InstalledCryptos, 'cryptoFor'> | undefined, code: StandardCode, serving: ProviderContext): CryptoProvider {
  const spelling = builtinCryptoFor(code)
  const crypto = spelling === undefined ? undefined : cryptos?.cryptoFor(code, spelling, serving)
  if (crypto === undefined) throw fail('unavailable', 'no provider can answer this call now')
  return crypto
}
