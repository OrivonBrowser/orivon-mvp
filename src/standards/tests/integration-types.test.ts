import { describe, expect, it } from 'vitest'
import { INTEGRATION_LIMITS, INTEGRATION_TYPES } from '../../contracts/index.js'
import type { Integration, IntegrationType, Manifest } from '../../contracts/index.js'
import { parseStandardCode } from '../../broker/policy/standard-code.js'
import { MODULE_KINDS } from '../module-format.js'

const SHA = 'a'.repeat(64)

// One declaration of every type; `satisfies` fails to compile when a type has none or a member is wrong.
const SAMPLES = {
  account: { type: 'account', id: 'ledger', name: 'Ledger', hosting: 'page', entry: 'host.html', panel: 'panel.html', descriptors: [{ algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { maxPayloadSize: 4096 } }], capabilities: { devices: { hid: [{ vendorId: 0x2c97 }] } } },
  crypto: { type: 'crypto', id: 'monero', name: 'Monero', codes: ['XMR_0_1'] },
  'address-list': { type: 'address-list', id: 'vanity', name: 'Vanity', codes: ['BTC_0_1'] },
  payment: { type: 'payment', id: 'swap', name: 'Swap', legs: ['atomic-swap:BTC>XMR'] },
  'network-node': { type: 'network-node', id: 'node', name: 'Node', hosting: 'component', module: 'node.wasm', hash: SHA, export: 'orivon:integration/provider', codes: ['BTC_NET_0_1', 'BTC_PRICE_0_1'], local: true, runner: 'runner.html', background: true, onTheFly: true, uses: [{ code: 'TRADE_0_1@bisq.eth', optional: true, why: 'Sign.' }] },
  tunnel: { type: 'tunnel', id: 'relay', name: 'Relay', kinds: ['tcp', 'udp'] },
  'name-resolution': { type: 'name-resolution', id: 'sol', name: 'Solana names', namespaces: ['.sol'] },
  'data-gathering': { type: 'data-gathering', id: 'arweave', name: 'Arweave', records: ['arw'], endpoint: 'https://arweave.example' },
  'web3-score': { type: 'web3-score', id: 'scores', name: 'Scores', address: 'ipfs://bafy', outputs: ['security'] },
  extension: { type: 'extension', id: 'blocker', name: 'Blocker', crx: 'blocker.crx', hash: SHA },
  library: { type: 'library', id: 'sqlite', name: 'SQLite', library: 'lib.sqlite@3.46.0', module: 'sqlite3.wasm', hash: SHA },
  standard: { type: 'standard', id: 'trade', name: 'Trade', code: 'TRADE_0_1@bisq.eth', module: 'trade.json', hash: SHA },
  catalogue: { type: 'catalogue', id: 'feed', name: 'Feed', feed: 'https://feed.example/list.json' },
  dashboard: { type: 'dashboard', id: 'home', name: 'Home', entry: 'home.html' },
  search: { type: 'search', id: 'engine', name: 'Engine', url: 'https://search.example/?q=%s', suggest: 'https://search.example/s?q=%s' },
  'link-scheme': { type: 'link-scheme', id: 'magnet', name: 'Magnet', schemes: ['magnet'] },
  'ai-agent': { type: 'ai-agent', id: 'helper', name: 'Helper', hosting: 'page', entry: 'agent.html', panel: 'panel.html', uses: [{ code: 'LLM_0_1', why: 'Answers with the model you chose.' }, { code: 'WEB_FETCH_0_1', optional: true, why: 'Reads a page you point it at.' }] },
  protocol: { type: 'protocol', id: 'pages', name: 'Pages', hosting: 'page', entry: 'host.html', schemes: ['pages'], followsNames: true, loadingScreen: { title: 'Loading', detail: 'Every answer is the integration\'s.' }, uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'Reads what an address names.' }] }
} as const satisfies { [K in IntegrationType]: Extract<Integration, { type: K }> }

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
// Fails to compile when a union member's `type` is missing from INTEGRATION_TYPES, or the reverse.
const sameTypes: Same<Integration['type'], IntegrationType> = true

describe('the integration types', () => {
  it('are the types of the samples, each declared once', () => {
    expect(sameTypes).toBe(true)
    expect([...INTEGRATION_TYPES].sort()).toEqual(Object.keys(SAMPLES).sort())
    expect(new Set(INTEGRATION_TYPES).size).toBe(18)
  })

  it('include every kind of a Standard boundary module except core', () => {
    for (const kind of MODULE_KINDS) {
      if (kind === 'core') continue
      expect(INTEGRATION_TYPES, kind).toContain(kind)
    }
    expect(INTEGRATION_TYPES).not.toContain('core')
  })

  it('declare codes the standard-code grammar accepts', () => {
    const codes: string[] = []
    for (const sample of Object.values(SAMPLES) as Integration[]) {
      if ('codes' in sample) codes.push(...sample.codes)
      if ('code' in sample) codes.push(sample.code)
      for (const use of sample.uses ?? []) codes.push(use.code)
    }
    expect(codes.length).toBeGreaterThan(5)
    for (const code of codes) expect(parseStandardCode(code), code).not.toBeNull()
  })

  it('are carried by a manifest beside the codes it pre-declares and the widgets it offers', () => {
    const manifest = {
      orivonApiVersion: 0,
      id: 'org.example.site',
      name: 'Site',
      version: '1.0.0',
      entry: 'index.html',
      capabilities: {},
      integrations: Object.values(SAMPLES).slice(0, INTEGRATION_LIMITS.declarations),
      standards: ['BTC_NET_0_1_READONLY', 'TRADE_0_1@bisq.eth'],
      widgets: [{ id: 'price', name: 'Price', entry: 'price.html', minWidth: 200, minHeight: 100 }]
    } satisfies Manifest
    expect(manifest.integrations.length).toBeLessThanOrEqual(INTEGRATION_LIMITS.declarations)
    for (const code of manifest.standards) expect(parseStandardCode(code), code).not.toBeNull()
  })
})
