// The Address lists of the wallet package: one `address-list` integration for each, declared in the manifest of the packet beside the Account. A list is a path template and nothing more
// (`ADDRESS_LIST_0_1`): the browser fills in the index, the person's Account gives the key and the coin's Crypto spells the address, so a list never sees a key or an address. The order
// is the order the rows start in, and the first of each code is its default (the MetaMask path, BIP-84, NIP-06). Imported by the packet (which writes the manifest and the pages) and by
// the page script that answers for a list (`../lists/`); it imports nothing of the browser but the contracts.
import type { AddressListIntegration } from '../../../contracts/index.js'
import { BITCOIN_MARK, ETHEREUM_MARK, LEDGER_MARK, NOSTR_MARK } from './marks.js'

export interface WalletList {
  /** The declaration id: lower-case words, which with the packet's address make the principal and the row. Frozen: a person's choice of list is kept under the row. */
  readonly id: string
  /** What the person reads on the row. */
  readonly name: string
  readonly code: string
  /** The mark the row wears beside its name, a file of the bundle (`marks.ts`): the coin's, or Ledger's for the path Ledger Live derives at. */
  readonly icon: string
  /** The one path the list derives at, with exactly one `{i}`. */
  readonly pathTemplate: string
  /** The spelling of the coin's key the Crypto reads, when the coin has several (`formats` of its coin file). */
  readonly format?: string
  /** The row starts switched off: the list is for a network that holds no value, and the person turns it on to try a wallet against it. */
  readonly startsOff?: true
}

export const WALLET_LISTS: readonly WalletList[] = [
  { id: 'eth-metamask', name: 'Ethereum (MetaMask path)', code: 'ETH_0_1', icon: ETHEREUM_MARK, pathTemplate: "m/44'/60'/0'/0/{i}" },
  { id: 'eth-ledger-live', name: 'Ledger Live path', code: 'ETH_0_1', icon: LEDGER_MARK, pathTemplate: "m/44'/60'/{i}'/0/0" },
  { id: 'eth-legacy', name: 'Legacy path', code: 'ETH_0_1', icon: ETHEREUM_MARK, pathTemplate: "m/44'/60'/0'/{i}" },
  { id: 'btc-bip84', name: 'Bitcoin Native SegWit (bc1q)', code: 'BTC_0_1', icon: BITCOIN_MARK, pathTemplate: "m/84'/0'/0'/0/{i}", format: 'p2wpkh' },
  { id: 'btc-bip86', name: 'Bitcoin Taproot (bc1p)', code: 'BTC_0_1', icon: BITCOIN_MARK, pathTemplate: "m/86'/0'/0'/0/{i}", format: 'p2tr' },
  { id: 'btc-bip84-testnet', name: 'Bitcoin Testnet Native SegWit (tb1q)', code: 'BTC_0_1', icon: BITCOIN_MARK, pathTemplate: "m/84'/1'/0'/0/{i}", format: 'p2wpkh-testnet', startsOff: true },
  { id: 'btc-bip86-testnet', name: 'Bitcoin Testnet Taproot (tb1p)', code: 'BTC_0_1', icon: BITCOIN_MARK, pathTemplate: "m/86'/1'/0'/0/{i}", format: 'p2tr-testnet', startsOff: true },
  { id: 'btc-bip84-regtest', name: 'Bitcoin Regtest Native SegWit (bcrt1q)', code: 'BTC_0_1', icon: BITCOIN_MARK, pathTemplate: "m/84'/1'/0'/0/{i}", format: 'p2wpkh-regtest', startsOff: true },
  { id: 'btc-bip86-regtest', name: 'Bitcoin Regtest Taproot (bcrt1p)', code: 'BTC_0_1', icon: BITCOIN_MARK, pathTemplate: "m/86'/1'/0'/0/{i}", format: 'p2tr-regtest', startsOff: true },
  { id: 'nostr-nip06', name: 'Nostr (NIP-06)', code: 'NOSTR_0_1', icon: NOSTR_MARK, pathTemplate: "m/44'/1237'/{i}'/0/0" }
]

export const LIST_IDS: readonly string[] = WALLET_LISTS.map((list) => list.id)

/** What a list answers to `describe` for the coin `coin`: the one path template it derives at (and the spelling of the coin's key, when it names one) for its own coin, and that it only shows addresses for any other. */
export type ListDescription = { readonly kind: 'derivation', readonly pathTemplate: string, readonly format?: string } | { readonly kind: 'fixed' }

/** The one table both the page of a list (`../lists/answers.ts`) and the packet's listing (`../main/index.ts`) read the description from, so what the first start pins a list under is what its page answers. */
export const describeList = (list: WalletList, coin: unknown): ListDescription => coin === list.code
  ? { kind: 'derivation', pathTemplate: list.pathTemplate, ...(list.format === undefined ? {} : { format: list.format }) }
  : { kind: 'fixed' }

/** The folder the pages of the lists are in, and the one script they all load. */
export const LISTS_FOLDER = 'lists'
export const LISTS_SCRIPT_PATH = '/lists.js'

/** The page of a list, as a path in the bundle: the hidden host of the declaration. The script reads its list from the path it is served at. */
export const listEntry = (id: string): string => `${LISTS_FOLDER}/${id}.html`

const ENTRY_PATH = new RegExp(`^/${LISTS_FOLDER}/([a-z][a-z0-9-]*)\\.html$`)

/** The list a page path (`location.pathname`) is the host of, or undefined for a path that is no list's. */
export function listAt (pathname: string): WalletList | undefined {
  const id = ENTRY_PATH.exec(pathname)?.[1]
  return WALLET_LISTS.find((list) => list.id === id)
}

export const listDeclaration = (list: WalletList): AddressListIntegration => ({ type: 'address-list', id: list.id, name: list.name, hosting: 'page', entry: listEntry(list.id), icon: list.icon, codes: [list.code] })

/** Every list as a declaration, in the order the manifest lists them. */
export const LIST_DECLARATIONS: readonly AddressListIntegration[] = WALLET_LISTS.map(listDeclaration)

/** How the rows of the lists start once the packet is added: the lists for networks that hold no value are off, and every other list starts as any added row does. */
export const LIST_STARTS: Readonly<Record<string, { readonly off: true }>> = Object.fromEntries(
  WALLET_LISTS.filter((list) => list.startsOff === true).map((list) => [list.id, { off: true as const }])
)
