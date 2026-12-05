// What the registry lists for the built-in wallet: the Cryptos the browser keeps. The Account and the Address lists are no built-in rows: an Account is an integration the person has installed,
// and the Address lists the Cryptos derive from are declarations of a package; the build lists that package as it lists any packet.
import type { NewBuiltIn } from '../../integrations/registry-edit.js'
import { COIN_FILES } from '../../standards/coins/index.js'
import type { CryptoRequires } from '../../wallet/crypto.js'

export const BTC_CRYPTO_ID = 'builtin:orivon-bitcoin'
export const NOSTR_CRYPTO_ID = 'builtin:orivon-nostr'
/** The names of the browser's own Cryptos' rows, which the sheet gives as the reader of a request the browser's own code read. */
export const BTC_CRYPTO_NAME = 'Orivon Bitcoin'
export const NOSTR_CRYPTO_NAME = 'Orivon Nostr'
/** The providers that answer for the browser's own Cryptos' rows (`../standards/builtin-providers/builtin-connection.ts`). */
export const ETH_WALLET_PROVIDER_ID = 'builtin-eth-wallet'
export const BTC_WALLET_PROVIDER_ID = 'builtin-btc-wallet'
export const NOSTR_WALLET_PROVIDER_ID = 'builtin-nostr-wallet'
/** The browser's own answer for the `series` group of `ETH_0_1`, held beside the Ethereum provider and apart from the person's order of providers. */
export const ETH_SERIES_WALLET_PROVIDER_ID = 'builtin-eth-series-wallet'

/** What a Crypto of each coin with a file needs, by code, as its coin file says: any Crypto of the code, installed or the browser's own, asks for the same keys. */
export const CRYPTO_REQUIRES: Readonly<Record<string, CryptoRequires>> = Object.fromEntries(COIN_FILES.map((file) => [file.code, file.requires]))

export const cryptoSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: BTC_CRYPTO_ID, type: 'crypto', key: 'BTC_0_1', name: BTC_CRYPTO_NAME, provides: ['BTC_0_1'], uses: [{ code: 'BTC_NET_0_1_READONLY', optional: true }], installedAt: 0 },
  { builtIn: true, id: NOSTR_CRYPTO_ID, type: 'crypto', key: 'NOSTR_0_1', name: NOSTR_CRYPTO_NAME, provides: ['NOSTR_0_1'], installedAt: 0 }
]

/** The row of the build's own Crypto of a coin, by the id and name the sheet gives as the reader of a request the browser's own code read. */
export function builtinCryptoBy (code: string): { readonly id: string, readonly name: string } {
  const row = cryptoSource().find((entry) => entry.key === code)
  if (row === undefined) throw new Error(`the build holds no Crypto of ${code}`)
  return { id: row.id, name: row.name }
}
