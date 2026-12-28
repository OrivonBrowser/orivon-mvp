// How the wallet package declares itself: an `account` integration, a `crypto` integration, a `link-scheme` one that reads payment links, the `payment` one of `../transfer/declaration.ts` and the `address-list` integrations of `lists.ts` in the manifest of one bundle, served as the origin of the packet's address. Each is declared exactly
// as a site that offers one declares itself, and the browser reads the declarations the way it reads any other; what the package adds is the files it carries. Imported by the packet (which writes
// the manifest), by the hosts and by the panel (which read the ids and the entry paths). It imports nothing of the browser but the contracts and, through its Cryptos' asset lists, their coin tables.
import type { AccountDescriptor, AccountIntegration, CryptoIntegration, LinkSchemeIntegration } from '../../../contracts/index.js'
import { MAX_SIGN_PAYLOAD_BYTES } from '../account/limits.js'
import { BTC_ASSETS } from '../btc/money/assets.js'
import { ETH_ASSETS, ETH_VIEW_ASSETS } from '../eth/money/assets.js'
import { BITCOIN_DOOR, ETHEREUM_DOOR, NOSTR_DOOR, WEBLN_DOOR } from './doors.js'
import { LIST_DECLARATIONS } from './lists.js'
import { BITCOIN_MARK, ETHEREUM_MARK, NOSTR_MARK, ORIVON_MARK } from './marks.js'
import { TRANSFER_DECLARATION } from '../transfer/declaration.js'

/** The folder of the package under `src/packages/`, which with `orivon.` in front is the package's name and the manifest's `id`. */
export const WALLET_NAME = 'wallet'
export const WALLET_PACKAGE_ID = `orivon.${WALLET_NAME}`
/** The name "Add from a site..." takes, and the one the packet is published under. */
export const WALLET_ADDRESS = `${WALLET_NAME}.orivon.eth`
export const WALLET_VERSION = '1.0.0'
export const WALLET_TITLE = 'Orivon Wallet'

/** The declaration id of the Account. Frozen: the principal it makes, `integration:https://<address>#account`, is what the Account's sealed phrases are bound to. */
export const ACCOUNT_DECLARATION_ID = 'account'
export const ACCOUNT_NAME = 'Orivon Wallet'
export const HOST_ENTRY = 'index.html'
export const HOST_SCRIPT_PATH = '/host.js'
export const PANEL_ENTRY = 'panel.html'
export const PANEL_SCRIPT_PATH = '/panel.js'

const KEY_LIST = ['m/{*}']

/** Every key an account holds, under both schemes the coins use. No chain or network is named: the keys serve them all, and they never leave the Account's host. */
export const ACCOUNT_DESCRIPTORS: readonly AccountDescriptor[] = [
  { algorithm: { mode: 'hd-wallet', scheme: 'secp256k1-ecdsa', capabilities: ['sign'] }, key: { keyList: KEY_LIST, held: 'here' }, context: { maxPayloadSize: MAX_SIGN_PAYLOAD_BYTES } },
  { algorithm: { mode: 'hd-wallet', scheme: 'secp256k1-schnorr', capabilities: ['sign', 'nip44-v2'] }, key: { keyList: KEY_LIST, held: 'here' }, context: { maxPayloadSize: MAX_SIGN_PAYLOAD_BYTES } }
]

/** The Account: a page host that keeps the keys, a panel that is its setup, and `secrets` to seal what it keeps. It declares no network, no devices and no camera. */
export const ACCOUNT_DECLARATION: AccountIntegration = {
  type: 'account',
  id: ACCOUNT_DECLARATION_ID,
  name: ACCOUNT_NAME,
  icon: ORIVON_MARK,
  hosting: 'page',
  entry: HOST_ENTRY,
  panel: PANEL_ENTRY,
  descriptors: ACCOUNT_DESCRIPTORS,
  capabilities: { secrets: {} }
}

/** The declaration id of the Ethereum Crypto, and what the person reads of it. */
export const ETH_CRYPTO_DECLARATION_ID = 'crypto-eth'
export const ETH_CRYPTO_NAME = 'Orivon Ethereum'
export const ETH_HOST_SCRIPT_PATH = '/eth-host.js'
export const ETH_HOST_ENTRY = 'eth-host.js'
/** The code the Ethereum Crypto reads the chain through: the read functions alone, so it can move no coin. */
export const ETH_READ_CODE = 'ETH_NET_0_1_READONLY'
/** The code the browser sends a signed transaction through: the one function the read code lacks. No Crypto uses it: beside an Account, a code that can send is what keeps its panel from being drawn (`main/integration-host/account-panel.ts`). */
export const ETH_SEND_CODE = 'ETH_NET_0_1'
/** The code a payment of the Sepolia test network is sent through. */
export const SEPOLIA_CODE = 'SEPOLIA_NET_0_1'
/** The codes the test networks are read through: the read functions alone. */
export const SEPOLIA_READ_CODE = 'SEPOLIA_NET_0_1_READONLY'
export const HOODI_READ_CODE = 'HOODI_NET_0_1_READONLY'

/** The Ethereum Crypto: a Worker that builds the requests an Account signs for ETH_0_1, reads them for the person, and reads, builds and follows payments of its assets. It declares no network of its own and sends nothing: `sends` names the nodes the browser sends a signed payment through. */
export const ETH_CRYPTO_DECLARATION: CryptoIntegration = {
  type: 'crypto',
  id: ETH_CRYPTO_DECLARATION_ID,
  name: ETH_CRYPTO_NAME,
  icon: ETHEREUM_MARK,
  hosting: 'worker',
  entry: ETH_HOST_ENTRY,
  codes: ['ETH_0_1'],
  page: [ETHEREUM_DOOR],
  assets: [...ETH_ASSETS, ...ETH_VIEW_ASSETS],
  uses: [
    { code: ETH_READ_CODE, why: 'Reads the chain, the next nonce, the gas and the fees of a transaction you are asked to sign, from your Ethereum nodes.' },
    { code: SEPOLIA_READ_CODE, optional: true, why: 'Reads the Sepolia test network, from your Sepolia nodes.' },
    { code: HOODI_READ_CODE, optional: true, why: 'Reads what your addresses hold on the Hoodi test network, from your Hoodi nodes.' },
    { code: 'ETH_PRICE_0_1', optional: true, why: 'Shows what your ether is worth in dollars.' }
  ],
  sends: [
    { code: 'ETH_0_1', node: ETH_SEND_CODE, fn: 'sendRawTransaction', takes: 'bytes' },
    { code: 'ETH_0_1', node: SEPOLIA_CODE, fn: 'sendRawTransaction', takes: 'bytes', assets: ETH_ASSETS.flatMap((each) => each.test === true ? [each.asset] : []) }
  ]
}

/** The declaration id of the Bitcoin Crypto, and what the person reads of it. */
export const BTC_CRYPTO_DECLARATION_ID = 'crypto-btc'
export const BTC_CRYPTO_NAME = 'Orivon Bitcoin'
export const BTC_HOST_SCRIPT_PATH = '/btc-host.js'
export const BTC_HOST_ENTRY = 'btc-host.js'
/** The code the Bitcoin Crypto reads the chain through: the read functions alone, so it can move no coin. */
export const BTC_READ_CODE = 'BTC_NET_0_1_READONLY'
/** The code the browser sends a signed Bitcoin transaction through. No Crypto uses it, as none uses `ETH_SEND_CODE`. */
export const BTC_SEND_CODE = 'BTC_NET_0_1'
/** The code the dollar figure of a holding is read from. */
export const BTC_PRICE_CODE = 'BTC_PRICE_0_1'

/** The Bitcoin Crypto: a Worker that builds the requests an Account signs for BTC_0_1, reads them for the person, and reads, builds and follows payments. It declares no network of its own, each code it uses is one it does without, and it sends nothing (`sends`). */
export const BTC_CRYPTO_DECLARATION: CryptoIntegration = {
  type: 'crypto',
  id: BTC_CRYPTO_DECLARATION_ID,
  name: BTC_CRYPTO_NAME,
  icon: BITCOIN_MARK,
  hosting: 'worker',
  entry: BTC_HOST_ENTRY,
  codes: ['BTC_0_1'],
  page: [BITCOIN_DOOR, WEBLN_DOOR],
  assets: BTC_ASSETS,
  uses: [
    { code: BTC_READ_CODE, optional: true, why: 'Reads your coins, the fee rate and the transactions a payment spends from, from your Bitcoin nodes.' },
    { code: BTC_PRICE_CODE, optional: true, why: 'Shows what your bitcoin is worth in dollars.' }
  ],
  sends: [{ code: 'BTC_0_1', node: BTC_SEND_CODE, fn: 'broadcastTransaction', takes: 'bytes' }]
}

/** The declaration id of the Nostr Crypto, and what the person reads of it. */
export const NOSTR_CRYPTO_DECLARATION_ID = 'crypto-nostr'
export const NOSTR_CRYPTO_NAME = 'Orivon Nostr'
export const NOSTR_HOST_SCRIPT_PATH = '/nostr-host.js'
export const NOSTR_HOST_ENTRY = 'nostr-host.js'

/** The Nostr Crypto: a Worker that builds the requests an Account signs for NOSTR_0_1 and reads them for the person. It declares no network and no grant: it reads nothing but the request it is given. */
export const NOSTR_CRYPTO_DECLARATION: CryptoIntegration = {
  type: 'crypto',
  id: NOSTR_CRYPTO_DECLARATION_ID,
  name: NOSTR_CRYPTO_NAME,
  icon: NOSTR_MARK,
  hosting: 'worker',
  entry: NOSTR_HOST_ENTRY,
  codes: ['NOSTR_0_1'],
  page: [NOSTR_DOOR]
}

/** The declaration id of the row that reads `bitcoin:` links as payments, and its script. */
export const LINKS_DECLARATION_ID = 'bitcoin-links'
export const LINKS_NAME = 'Orivon Bitcoin payment links'
export const LINKS_SCRIPT_PATH = '/links.js'
export const LINKS_ENTRY = 'links.js'

/** The links row: a Worker that reads the links of its scheme as the person follows them. It asks nothing of the person but the grant its type carries, holds no key and signs nothing: the browser opens the payment sheet. */
export const LINKS_DECLARATION: LinkSchemeIntegration = {
  type: 'link-scheme',
  id: LINKS_DECLARATION_ID,
  name: LINKS_NAME,
  icon: ORIVON_MARK,
  schemes: ['bitcoin'],
  opens: 'payment',
  hosting: 'worker',
  entry: LINKS_ENTRY
}

/** The manifest of the bundle: `assets` lists every file but the entry and the manifest, as a site's does. */
export function walletManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: WALLET_PACKAGE_ID,
    name: WALLET_TITLE,
    version: WALLET_VERSION,
    entry: HOST_ENTRY,
    assets: paths.filter((path) => path !== HOST_ENTRY),
    capabilities: {},
    package: { summary: 'Keeps recovery phrases here, signs when you confirm, builds Ethereum, Bitcoin and Nostr requests, reads bitcoin: links.' },
    integrations: [ACCOUNT_DECLARATION, ETH_CRYPTO_DECLARATION, BTC_CRYPTO_DECLARATION, NOSTR_CRYPTO_DECLARATION, LINKS_DECLARATION, ...LIST_DECLARATIONS, TRANSFER_DECLARATION]
  }, null, 2)
}
