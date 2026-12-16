// What the registry lists for the built-in wallet: the Cryptos the browser keeps. The Account and the Address lists are no built-in rows: an Account is an integration the person has installed,
// and the Address lists the Cryptos derive from are declarations of a package; the build lists that package as it lists any packet.
import type { NewBuiltIn } from '../../integrations/registry-edit.js'
import { COIN_CODES, COIN_FILES } from '../../standards/coins/index.js'
import type { CryptoRequires } from '../../wallet/crypto.js'

/** The id of the provider the wallet answers a Crypto of `code` with: the first word of the code, in lower case, between `builtin-` and `-wallet`. */
export const walletProviderIdOf = (code: string): string => `builtin-${code.slice(0, code.indexOf('_')).toLowerCase()}-wallet`
/** The browser's own answer for the `series` group of `ETH_0_1`, held beside the provider of that code and apart from the person's order of providers. */
export const ETH_SERIES_WALLET_PROVIDER_ID = 'builtin-eth-series-wallet'

/** The wallet's provider of each Crypto code: it answers a site for the active Crypto of the code, the build's or an installed one's, and is the provider of every row of a Crypto of that code. The codes are the coins with a file. */
export const WALLET_PROVIDER_BY_CODE: Readonly<Record<string, string>> = Object.fromEntries(COIN_CODES.map((code) => [code, walletProviderIdOf(code)]))

/** What a Crypto of each coin with a file needs, by code, as its coin file says: any Crypto of the code, installed or the browser's own, asks for the same keys. */
export const CRYPTO_REQUIRES: Readonly<Record<string, CryptoRequires>> = Object.fromEntries(COIN_FILES.map((file) => [file.code, file.requires]))

/** The Cryptos the build keeps as rows of its own: none, since every Crypto of a coin is an installed row of the wallet package. */
export const cryptoSource = (): readonly NewBuiltIn[] => []

/** The row of the build's own Crypto of a coin, by the id and name the sheet gives as the reader of a request the browser's own code read. */
export function builtinCryptoBy (code: string): { readonly id: string, readonly name: string } {
  const row = cryptoSource().find((entry) => entry.key === code)
  if (row === undefined) throw new Error(`the build holds no Crypto of ${code}`)
  return { id: row.id, name: row.name }
}
