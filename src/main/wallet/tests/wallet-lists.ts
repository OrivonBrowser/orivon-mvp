// The Address lists a core test runs the wallet with. Core holds no list of its own: the build's lists are the declarations of a package, installed as any Address list is, so a test of the
// triage, the wallet service or a site's address is given these as rows of the registry and as the lists the wallet reads from them. They stand for the lists of a build (the ones its
// first rows are) and are only data: a path template, the format a Bitcoin key is spelled by, and whether the row starts off.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import type { DerivationListInfo } from '../../../wallet/address-list.js'

const list = (id: string, code: string, label: string, pathTemplate: string, format?: string): DerivationListInfo => ({ id: `builtin:${id}`, code, label, kind: 'derivation', pathTemplate, ...(format === undefined ? {} : { format }) })

/** In the order the rows start in: the first of each code is its default. */
export const TEST_LISTS: readonly DerivationListInfo[] = [
  list('eth-metamask', 'ETH_0_1', 'Ethereum (MetaMask path)', "m/44'/60'/0'/0/{i}"),
  list('eth-ledger-live', 'ETH_0_1', 'Ledger Live path', "m/44'/60'/{i}'/0/0"),
  list('eth-legacy', 'ETH_0_1', 'Legacy path', "m/44'/60'/0'/{i}"),
  list('btc-bip84', 'BTC_0_1', 'Bitcoin Native SegWit (bc1q)', "m/84'/0'/0'/0/{i}", 'p2wpkh'),
  list('btc-bip86', 'BTC_0_1', 'Bitcoin Taproot (bc1p)', "m/86'/0'/0'/0/{i}", 'p2tr'),
  list('btc-bip84-testnet', 'BTC_0_1', 'Bitcoin Testnet Native SegWit (tb1q)', "m/84'/1'/0'/0/{i}", 'p2wpkh-testnet'),
  list('btc-bip86-testnet', 'BTC_0_1', 'Bitcoin Testnet Taproot (tb1p)', "m/86'/1'/0'/0/{i}", 'p2tr-testnet'),
  list('btc-bip84-regtest', 'BTC_0_1', 'Bitcoin Regtest Native SegWit (bcrt1q)', "m/84'/1'/0'/0/{i}", 'p2wpkh-regtest'),
  list('btc-bip86-regtest', 'BTC_0_1', 'Bitcoin Regtest Taproot (bcrt1p)', "m/86'/1'/0'/0/{i}", 'p2tr-regtest'),
  list('nostr-nip06', 'NOSTR_0_1', 'Nostr (NIP-06)', "m/44'/1237'/{i}'/0/0")
]

/** A list for a network that holds no value starts off, as the package declares it. */
const startsOff = (entry: DerivationListInfo): boolean => entry.format?.endsWith('-testnet') === true || entry.format?.endsWith('-regtest') === true

/** The registry rows of the lists, as the registry holds an Address list's rows. */
export const testListRows = (): readonly NewBuiltIn[] =>
  TEST_LISTS.map((entry): NewBuiltIn => ({ builtIn: true, id: entry.id, type: 'address-list', key: entry.code, name: entry.label, state: startsOff(entry) ? 'off' : 'on', installedAt: 0 }))

/** What `createWalletService` takes as `installed`: the lists the wallet reads, and no installed Crypto. */
export const withTestLists = { installed: async () => ({ cryptos: [], lists: TEST_LISTS }) } as const
