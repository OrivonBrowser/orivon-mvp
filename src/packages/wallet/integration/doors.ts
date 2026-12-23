// The names pages find the wallet's coins under (`page` of each Crypto declaration): data the browser draws into a page, with no code of the Crypto in it. What each call of these names
// does is the Crypto's `page` function; `asks` lists the requests that put a question to the person, and `codes` the nodes a request may read and send through as the page, under the page's own grants.
import type { PageDoor } from '../../../contracts/index.js'

/** `window.ethereum`, announced as EIP-6963 says. A request is `request({ method, params })`, so `asks` names the methods inside it. */
export const ETHEREUM_DOOR: PageDoor = {
  name: 'ethereum',
  title: 'Orivon',
  methods: ['request'],
  constants: { isConnected: true },
  events: ['accountsChanged', 'chainChanged', 'connect', 'disconnect'],
  failure: 'throws',
  announce: { event: 'eip6963:announceProvider', asks: 'eip6963:requestProvider', rdns: 'org.orivon' },
  asks: ['eth_requestAccounts', 'wallet_requestPermissions'],
  codes: ['ETH_NET_0_1_READONLY', 'ETH_NET_0_1'],
  declined: { code: 4001, message: 'User rejected the request.' },
  absent: { code: 4900, message: 'The provider is disconnected.' }
}

/** The Bitcoin provider of sats-connect, listed in `window.btc_providers` (WBIP-004). A request is `request(method, params)`, so `asks` names the first argument. */
export const BITCOIN_DOOR: PageDoor = {
  name: 'OrivonProviders.BitcoinProvider',
  title: 'Orivon',
  methods: ['request'],
  events: ['accountChange'],
  failure: 'json-rpc',
  announce: { list: 'btc_providers' },
  asks: ['getAddresses', 'getAccounts', 'wallet_connect'],
  codes: ['BTC_NET_0_1_READONLY', 'BTC_NET_0_1'],
  declined: { code: -32000, message: 'User rejected the request.' },
  absent: { code: -32603, message: 'The wallet cannot answer now.' }
}

/** `window.nostr` (NIP-07). */
export const NOSTR_DOOR: PageDoor = {
  name: 'nostr',
  title: 'Orivon',
  methods: ['getPublicKey', 'signEvent', 'getRelays', 'nip44.encrypt', 'nip44.decrypt', 'nip04.encrypt', 'nip04.decrypt'],
  failure: 'throws',
  asks: ['getPublicKey', 'signEvent', 'nip44.encrypt', 'nip44.decrypt'],
  declined: { code: 'denied', message: 'User rejected the request.' },
  absent: { code: 'unavailable', message: 'The Orivon wallet cannot answer now.' }
}

/** `window.webln`: one working method, `sendPayment`, which the person confirms on the payment sheet. It needs no Account of this coin: any way the person can pay the invoice does. */
export const WEBLN_DOOR: PageDoor = {
  name: 'webln',
  title: 'Orivon',
  methods: ['enable', 'sendPayment', 'getInfo', 'keysend', 'makeInvoice', 'signMessage', 'verifyMessage', 'lnurl'],
  failure: 'throws',
  asks: ['sendPayment'],
  accountless: true,
  declined: { code: -32000, message: 'The payment was not made.' },
  absent: { code: -32000, message: 'not supported' }
}
