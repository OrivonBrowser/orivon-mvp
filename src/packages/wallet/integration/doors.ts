// The names pages find the wallet's coins under (`page` of each Crypto declaration): data the browser draws into a page, with no code of the Crypto in it. What each call of these names
// does is the Crypto's `page` function; `asks` lists the requests that put a question to the person, `codes` the nodes a
// request may read and send through as the page, under the page's own grants, and `quiet` holds what the browser answers a site that holds nothing of the coin, which are the
// answers `page` gives a site that is connected to nothing (`../tests/doors-quiet.test.ts`).
import type { PageDoor, PageDoorError, QuietAnswer, QuietRead } from '../../../contracts/index.js'

/** The end of a request that asks and that the Crypto could not read, for a site that holds nothing: the browser lets no other words of the Crypto reach such a site. */
const CHECK_PARAMETERS = 'The request was refused: check its parameters.'

/** `names` as requests that all end with `error`. */
const ending = (error: PageDoorError, ...names: readonly string[]): Readonly<Record<string, QuietAnswer>> => Object.fromEntries(names.map((name) => [name, { error }]))

const CHAIN: QuietRead = { code: 'ETH_NET_0_1_READONLY', fn: 'chainId', as: '0x-hex' }
const NO_ACCOUNTS = { accounts: [] }

/** `window.ethereum`, announced as EIP-6963 says. A request is `request({ method, params })`, so `asks` names the methods inside it. */
export const ETHEREUM_DOOR: PageDoor = {
  name: 'ethereum',
  title: 'Orivon',
  methods: ['request'],
  events: ['accountsChanged', 'chainChanged', 'networkChanged', 'connect', 'disconnect', 'message'],
  values: {
    chainId: { read: 'eth_chainId', event: 'chainChanged' },
    networkVersion: { read: 'net_version', event: 'networkChanged' },
    selectedAddress: { read: 'eth_accounts', also: ['eth_requestAccounts'], clears: ['wallet_revokePermissions'], event: 'accountsChanged', first: true }
  },
  connection: { says: 'isConnected', value: 'chainId', up: 'connect', down: 'disconnect' },
  // What a page written for an injected provider of old calls, each over `request`.
  older: {
    enable: 'eth_requestAccounts',
    send: true,
    now: {
      eth_accounts: { list: 'selectedAddress' },
      eth_coinbase: { value: 'selectedAddress' },
      net_version: { value: 'networkVersion' },
      eth_uninstallFilter: { answer: true, sends: true }
    },
    resolves: { '_metamask.isUnlocked': true }
  },
  initialized: true,
  failure: 'throws',
  announce: { event: 'eip6963:announceProvider', asks: 'eip6963:requestProvider', rdns: 'org.orivon' },
  asks: ['eth_requestAccounts', 'wallet_requestPermissions'],
  codes: ['ETH_NET_0_1_READONLY', 'ETH_NET_0_1'],
  declined: { code: 4001, message: 'User rejected the request.' },
  absent: { code: 4900, message: 'The provider is disconnected.' },
  quiet: {
    answers: {
      eth_accounts: { value: [], told: NO_ACCOUNTS },
      wallet_getPermissions: { value: [], told: NO_ACCOUNTS },
      wallet_revokePermissions: { value: null, disconnects: true },
      eth_chainId: { read: CHAIN, told: 'chain' },
      net_version: { read: { ...CHAIN, as: 'decimal' }, told: 'chain' },
      wallet_switchEthereumChain: { read: CHAIN, named: 'chainId', value: null, error: { code: 4902, message: 'Unrecognized chain ID. Try adding the chain using wallet_addEthereumChain first.' } },
      eth_syncing: { value: false },
      eth_mining: { value: false },
      eth_hashrate: { value: '0x0' },
      net_listening: { value: true },
      web3_clientVersion: { value: 'Orivon' },
      eth_coinbase: { value: null },
      ...ending({ code: 4200, message: 'The Provider does not support the requested method.' }, 'eth_sign', 'eth_signTransaction', 'eth_getEncryptionPublicKey', 'eth_decrypt', 'eth_getBlockReceipts', 'eth_blobBaseFee', 'wallet_watchAsset', 'eth_subscribe'),
      wallet_addEthereumChain: { read: CHAIN, named: 'chainId', value: null, error: { code: 4200, message: 'The Provider does not support the requested method.' } },
      ...ending(
        { code: 4100, message: 'The requested method and/or account has not been authorized by the user.' },
        'personal_sign', 'eth_signTypedData_v4', 'eth_signTypedData', 'eth_signTypedData_v3', 'eth_sendTransaction', 'wallet_getCapabilities', 'wallet_sendCalls', 'eth_blockNumber', 'eth_gasPrice', 'eth_maxPriorityFeePerGas', 'eth_getBalance',
        'eth_getTransactionCount', 'eth_getCode', 'eth_call', 'eth_estimateGas', 'eth_getTransactionReceipt', 'eth_getTransactionByHash', 'eth_getLogs', 'eth_getBlockByNumber', 'eth_feeHistory',
        'eth_getBlockByHash', 'eth_getStorageAt', 'eth_getProof', 'eth_getBlockTransactionCountByNumber', 'eth_getBlockTransactionCountByHash', 'eth_getUncleCountByBlockNumber', 'eth_getUncleCountByBlockHash',
        'eth_getTransactionByBlockNumberAndIndex', 'eth_getTransactionByBlockHashAndIndex', 'web3_sha3', 'personal_ecRecover', 'eth_sendRawTransaction', 'eth_newFilter', 'eth_newBlockFilter',
        'eth_newPendingTransactionFilter', 'eth_createAccessList', 'eth_getFilterChanges', 'eth_getFilterLogs', 'eth_uninstallFilter'
      ),
      ...ending({ code: 5730, message: 'This batch id is not known.' }, 'wallet_getCallsStatus', 'wallet_showCallsStatus'),
      ...ending({ code: -32602, message: 'Expected a single, non-array, object argument.' }, 'request')
    },
    unknown: { code: -32601, message: 'The method does not exist or is not available.' },
    malformed: { code: -32602, message: CHECK_PARAMETERS },
    left: { events: [{ name: 'accountsChanged', value: [] }], told: NO_ACCOUNTS }
  }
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
  absent: { code: -32603, message: 'The wallet cannot answer now.' },
  quiet: {
    answers: {
      getInfo: { value: { version: '1.5.0', platform: 'web', name: 'Orivon', methods: ['getInfo', 'getAddresses', 'getAccounts', 'wallet_connect', 'wallet_disconnect', 'getBalance', 'signMessage', 'signPsbt', 'sendTransfer'], supports: ['wbip004'] } },
      wallet_disconnect: { value: null, disconnects: true },
      ...ending({ code: -32002, message: 'The site is not connected to this wallet.' }, 'getBalance', 'signMessage', 'signPsbt', 'sendTransfer'),
      ...ending({ code: -32600, message: 'A method name is required.' }, 'request')
    },
    unknown: { code: -32601, message: 'Method not supported' },
    malformed: { code: -32602, message: CHECK_PARAMETERS }
  }
}

/** `window.nostr` (NIP-07). */
export const NOSTR_DOOR: PageDoor = {
  name: 'nostr',
  title: 'Orivon',
  methods: ['getPublicKey', 'signEvent', 'getRelays', 'nip44.encrypt', 'nip44.decrypt', 'nip04.encrypt', 'nip04.decrypt'],
  failure: 'throws',
  asks: ['getPublicKey', 'signEvent', 'nip44.encrypt', 'nip44.decrypt'],
  declined: { code: 'denied', message: 'User rejected the request.' },
  absent: { code: 'unavailable', message: 'The Orivon wallet cannot answer now.' },
  quiet: {
    answers: {
      getRelays: { value: {} },
      ...ending({ code: 'unavailable', message: 'NIP-04 is not supported: its messages are not authenticated. Use NIP-44.' }, 'nip04.encrypt', 'nip04.decrypt')
    },
    malformed: { code: 'invalid', message: CHECK_PARAMETERS }
  }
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
  absent: { code: -32000, message: 'not supported' },
  quiet: {
    answers: { enable: {} },
    malformed: { code: -32000, message: 'This invoice cannot be paid here: it is not a valid BOLT 11 invoice, it has expired, it is for another network, or it names no amount of whole satoshis.' }
  }
}
