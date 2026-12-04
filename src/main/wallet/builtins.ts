// What the registry lists for the built-in wallet: the Account, the three Cryptos and the Address lists they derive
// from. The Account is a row of the Account list, as the ones a site offers are. A new row of the Account type answers
// 'Allow in private windows' with no (`allowedInPrivateWindows`), so a private session lists it only when the person turned
// that switch on in a normal window; the Cryptos and the lists are built in and stay registered there.
import type { NewBuiltIn } from '../../integrations/registry-edit.js'
import { COIN_FILES } from '../../standards/coins/index.js'
import { BTC_ADDRESS_LISTS } from '../../wallet/btc/btc-address-lists.js'
import { ETH_ADDRESS_LISTS } from '../../wallet/eth/eth-address-lists.js'
import { nip06List } from '../../wallet/nostr/nostr-crypto.js'
import type { CryptoRequires } from '../../wallet/crypto.js'
import type { DerivationListInfo } from '../../wallet/address-list.js'

export const MNEMONIC_ACCOUNT_ID = 'builtin:orivon-mnemonic'
/** What the person reads on its card and in its page. */
export const MNEMONIC_ACCOUNT_NAME = 'Main account (this computer)'
/** What the Account keeps, in the words of its card and of its row in the Integrations page. */
export const MNEMONIC_ACCOUNT_WORDS = 'Recovery phrase on this computer'

export const ETH_CRYPTO_ID = 'builtin:orivon-ethereum'
export const BTC_CRYPTO_ID = 'builtin:orivon-bitcoin'
export const NOSTR_CRYPTO_ID = 'builtin:orivon-nostr'
/** The names of the three Cryptos' rows, which the sheet gives as the reader of a request the browser's own code read. */
export const ETH_CRYPTO_NAME = 'Orivon Ethereum'
export const BTC_CRYPTO_NAME = 'Orivon Bitcoin'
export const NOSTR_CRYPTO_NAME = 'Orivon Nostr'
/** The providers that answer for the three Cryptos' rows (`../standards/builtin-providers/builtin-connection.ts`). */
export const ETH_WALLET_PROVIDER_ID = 'builtin-eth-wallet'
export const BTC_WALLET_PROVIDER_ID = 'builtin-btc-wallet'
export const NOSTR_WALLET_PROVIDER_ID = 'builtin-nostr-wallet'
/** The browser's own answer for the `series` group of `ETH_0_1`, held beside the Ethereum provider and apart from the person's order of providers. */
export const ETH_SERIES_WALLET_PROVIDER_ID = 'builtin-eth-series-wallet'

/** What a Crypto of each coin with a file needs, by code, as its coin file says: any Crypto of the code, installed or the browser's own, asks for the same keys. */
export const CRYPTO_REQUIRES: Readonly<Record<string, CryptoRequires>> = Object.fromEntries(COIN_FILES.map((file) => [file.code, file.requires]))

export const NIP06_LIST_ID = 'builtin:nostr-nip06'

/** Every list the build ships, in the order a code's rows start in: the first of each code is its default (MetaMask path, BIP-84, NIP-06). */
export const WALLET_LISTS: readonly DerivationListInfo[] = [...ETH_ADDRESS_LISTS, ...BTC_ADDRESS_LISTS, nip06List(NIP06_LIST_ID)]

/** A list for a network that holds no value starts off: the person turns it on to try a wallet against it. */
export const listStartsOff = (list: DerivationListInfo): boolean => list.format?.endsWith('-testnet') === true || list.format?.endsWith('-regtest') === true

export const accountSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: MNEMONIC_ACCOUNT_ID, type: 'account', key: 'account', name: MNEMONIC_ACCOUNT_NAME, note: MNEMONIC_ACCOUNT_WORDS, installedAt: 0 }
]

export const cryptoSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: ETH_CRYPTO_ID, type: 'crypto', key: 'ETH_0_1', name: ETH_CRYPTO_NAME, provides: ['ETH_0_1'], uses: [{ code: 'ETH_NET_0_1_READONLY' }], installedAt: 0 },
  { builtIn: true, id: BTC_CRYPTO_ID, type: 'crypto', key: 'BTC_0_1', name: BTC_CRYPTO_NAME, provides: ['BTC_0_1'], uses: [{ code: 'BTC_NET_0_1_READONLY', optional: true }], installedAt: 0 },
  { builtIn: true, id: NOSTR_CRYPTO_ID, type: 'crypto', key: 'NOSTR_0_1', name: NOSTR_CRYPTO_NAME, provides: ['NOSTR_0_1'], installedAt: 0 }
]

/** The row of the build's own Crypto of a coin, by the id and name the sheet gives as the reader of a request the browser's own code read. */
export function builtinCryptoBy (code: string): { readonly id: string, readonly name: string } {
  const row = cryptoSource().find((entry) => entry.key === code)
  if (row === undefined) throw new Error(`the build holds no Crypto of ${code}`)
  return { id: row.id, name: row.name }
}

/** A list's path as its row reads it: `m/44'/60'/0'/0/{i}` is `m/44'/60'/0'/0/i`. */
export const pathWords = (list: DerivationListInfo): string => list.pathTemplate.replaceAll('{i}', 'i')

export const addressListSource = (): readonly NewBuiltIn[] =>
  WALLET_LISTS.map((list): NewBuiltIn => ({ builtIn: true, id: list.id, type: 'address-list', key: list.code, name: list.label, note: pathWords(list), state: listStartsOff(list) ? 'off' : 'on', installedAt: 0 }))
