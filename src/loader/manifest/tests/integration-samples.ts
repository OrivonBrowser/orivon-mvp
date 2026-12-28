// One valid declaration of every integration type, shared by the specs that read declarations: `satisfies` fails to compile when a member is wrong.
import type { Integration } from '../../../contracts/index.js'

export const SHA = 'a'.repeat(64)

export const SAMPLES = {
  account: { type: 'account', id: 'ledger', name: 'Ledger', hosting: 'page', entry: 'host.html', panel: 'panel.html', descriptors: [{ algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } }], capabilities: { devices: { hid: [{ vendorId: 0x2c97 }] } } },
  crypto: { type: 'crypto', id: 'monero', name: 'Monero', codes: ['XMR_0_1'] },
  'address-list': { type: 'address-list', id: 'vanity', name: 'Vanity', codes: ['BTC_0_1'] },
  payment: { type: 'payment', id: 'swap', name: 'Swap', legs: ['atomic-swap:BTC>XMR'] },
  'network-node': { type: 'network-node', id: 'node', name: 'Node', hosting: 'component', module: 'node.wasm', hash: SHA, export: 'orivon:integration/provider', codes: ['BTC_NET_0_1', 'BTC_PRICE_0_1'], local: true, runner: 'runner.html', background: true, onTheFly: true, uses: [{ code: 'TRADE_0_1@bisq.eth', optional: true, why: 'Sign.' }] },
  tunnel: { type: 'tunnel', id: 'relay', name: 'Relay', kinds: ['tcp', 'udp'] },
  'name-resolution': { type: 'name-resolution', id: 'sol', name: 'Solana names', namespaces: ['.sol'] },
  'data-gathering': { type: 'data-gathering', id: 'arweave', name: 'Arweave', records: ['arw'], endpoint: 'https://arweave.example' },
  'web3-score': { type: 'web3-score', id: 'scores', name: 'Scores', address: 'ipfs://bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi', outputs: ['security'] },
  extension: { type: 'extension', id: 'blocker', name: 'Blocker', crx: 'blocker.crx', hash: SHA },
  library: { type: 'library', id: 'sqlite', name: 'SQLite', library: 'lib.sqlite@3.46.0', module: 'sqlite3.wasm', hash: SHA },
  standard: { type: 'standard', id: 'trade', name: 'Trade', code: 'TRADE_0_1@bisq.eth', module: 'trade.json', hash: SHA },
  catalogue: { type: 'catalogue', id: 'feed', name: 'Feed', feed: 'https://feed.example/list.json' },
  dashboard: { type: 'dashboard', id: 'home', name: 'Home', entry: 'home.html' },
  search: { type: 'search', id: 'engine', name: 'Engine', url: 'https://search.example/?q=%s', suggest: 'https://search.example/suggest?q=' },
  'link-scheme': { type: 'link-scheme', id: 'magnets', name: 'Magnets', schemes: ['magnet', 'nostr'] },
  'ai-agent': { type: 'ai-agent', id: 'helper', name: 'Helper', hosting: 'page', entry: 'agent.html', panel: 'panel.html', uses: [{ code: 'LLM_0_1', why: 'Answers with the model you chose.' }] },
  protocol: { type: 'protocol', id: 'pages', name: 'Pages', hosting: 'page', entry: 'host.html', schemes: ['pages', 'pages2'], followsNames: true, loadingScreen: { title: 'Loading', detail: 'Every answer is the integration\'s.' }, uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'Reads what an address names.' }] }
} as const satisfies Record<Integration['type'], Integration>
