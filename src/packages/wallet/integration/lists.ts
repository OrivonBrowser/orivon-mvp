// The Address lists of the wallet package: one `address-list` integration for each, declared in the manifest of the packet beside the Account. A list is a path template and nothing more
// (`hosting: 'data'`): the browser fills in the index, the person's Account gives the key and the coin's Crypto spells the address, so a list never sees a key or an address. The order
// is the order the rows start in, and the first of each code is its default (the MetaMask path, BIP-84, NIP-06). Imported by the packet (which writes the manifest); it imports nothing of the browser but the contracts.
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

/** A list declares its path and runs nothing: the browser reads the path from this declaration, fills in the index, and derives through the person's Account and the coin's Crypto. */
export const listDeclaration = (list: WalletList): AddressListIntegration => ({
  type: 'address-list', id: list.id, name: list.name, hosting: 'data', icon: list.icon, codes: [list.code],
  paths: [{ code: list.code, pathTemplate: list.pathTemplate, ...(list.format === undefined ? {} : { format: list.format }) }]
})

/** Every list as a declaration, in the order the manifest lists them. */
export const LIST_DECLARATIONS: readonly AddressListIntegration[] = WALLET_LISTS.map(listDeclaration)

/** How the rows of the lists start once the packet is added: the lists for networks that hold no value are off, and every other list starts as any added row does. */
export const LIST_STARTS: Readonly<Record<string, { readonly off: true }>> = Object.fromEntries(
  WALLET_LISTS.filter((list) => list.startsOff === true).map((list) => [list.id, { off: true as const }])
)
