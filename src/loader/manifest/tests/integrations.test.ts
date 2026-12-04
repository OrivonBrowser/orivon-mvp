// `Manifest.integrations`: every type's valid declaration reads back unchanged, a malformed one is refused
// with the field named, and what is skipped (an unknown type, an entry past a bound, a field with too many
// entries) is listed and never loaded.

import { describe, expect, it } from 'vitest'
import { INTEGRATION_LIMITS, INTEGRATION_TYPES, LIMITS } from '../../../contracts/index.js'
import type { Integration } from '../../../contracts/index.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { declarationHashOf, effectiveHosting, readIntegrations } from '../integrations.js'
import { NAMES_CODES } from '../integration-types.js'
import { parseManifest } from '../manifest.js'

const SHA = 'a'.repeat(64)

// One declaration of every type; `satisfies` fails to compile when a member is wrong.
const SAMPLES = {
  account: { type: 'account', id: 'ledger', name: 'Ledger', hosting: 'page', entry: 'host.html', panel: 'panel.html', descriptors: [{ algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } }], hid: [{ vendorId: 0x2c97 }] },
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

// One contract of a name system as a declaration writes it.
const CONTRACT = {
  chainId: 1,
  address: `0x${'11'.repeat(20)}`,
  codeHash: `0x${'22'.repeat(32)}`,
  namespace: '.sol',
  functions: [{ signature: 'give(bytes32,address)', shape: 'give-name', args: [{ role: 'name', as: 'label-bytes32' }, { role: 'account' }], now: { signature: 'holderOf(bytes32)', args: ['name'], returns: 'address' } }]
} as const

const manifestWith = (fields: Record<string, unknown>): string => JSON.stringify({
  orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: {}, ...fields
})

function read (integrations: unknown): { integrations: readonly Integration[] | undefined, ignored: readonly string[] } {
  const result = parseManifest(manifestWith({ integrations }))
  if (!result.ok) throw new Error(result.reason)
  return { integrations: result.manifest.integrations, ignored: result.ignoredIntegrations }
}

function rejection (integrations: unknown): string {
  const result = parseManifest(manifestWith({ integrations }))
  if (result.ok) throw new Error('expected the manifest to be rejected, and it parsed instead')
  return result.reason
}

describe('manifest.integrations: one valid declaration of every type', () => {
  it('has a sample for every type the contract lists', () => {
    expect(Object.keys(SAMPLES).sort()).toEqual([...INTEGRATION_TYPES].sort())
  })

  it.each(Object.entries(SAMPLES))('reads a %s back unchanged', (_type, sample) => {
    expect(read([sample])).toEqual({ integrations: [sample], ignored: [] })
  })

  it.each([['a namespace the internet does not use', '.sol'], ['a delegated top-level domain', '.com'], ['a two-letter label', '.ox'], ['a label with digits and a hyphen', '.web-3']])(
    'reads %s as a namespace: %s', (_label, namespace) => {
      const sample = { ...SAMPLES['name-resolution'], namespaces: [namespace] }
      expect(read([sample])).toEqual({ integrations: [sample], ignored: [] })
    })

  it('reads a star as a namespace, alone or beside the namespaces of one resolver', () => {
    for (const namespaces of [['*'], ['.sol', '*'], ['*', '.com', '.ox']]) {
      const sample = { ...SAMPLES['name-resolution'], namespaces }
      expect(read([sample]), namespaces.join(' ')).toEqual({ integrations: [sample], ignored: [] })
    }
  })

  it.each([[['NAMES_0_3']], [['NAMES_0_2']], [['NAMES_0_1']], [['NAMES_0_1', 'NAMES_0_3']], [['NAMES_0_3', 'NAMES_0_1']], [['NAMES_0_1', 'NAMES_0_2', 'NAMES_0_3']],
    [['NAMES_0_1', 'NAMES_PAY_0_1']], [['NAMES_PAY_0_1', 'NAMES_0_1']], [['NAMES_0_2', 'NAMES_PAY_0_1']], [['NAMES_PAY_0_1', 'NAMES_0_3']], [['NAMES_0_1', 'NAMES_0_2', 'NAMES_0_3', 'NAMES_PAY_0_1']],
    [['NAMES_0_1', 'NAMES_OWNER_0_1']], [['NAMES_OWNER_0_1', 'NAMES_0_2']], [['NAMES_0_3', 'NAMES_OWNER_0_1', 'NAMES_PAY_0_1']], [['NAMES_0_1', 'NAMES_0_2', 'NAMES_0_3', 'NAMES_PAY_0_1', 'NAMES_OWNER_0_1']]])('reads the names codes %j a resolver answers, in the order written', (codes) => {
    const sample = { ...SAMPLES['name-resolution'], codes }
    expect(read([sample])).toEqual({ integrations: [sample], ignored: [] })
  })

  it('lets a resolver list every official names standard and no code that is not one', () => {
    expect([...NAMES_CODES]).toEqual(OFFICIAL_MODULES.filter((module) => module.kind === 'name-resolution').map((module) => module.code))
  })

  it('holds a resolver that lists the payment code to a code beside it that looks a name up, so no row of a namespace answers payments and loads nothing', () => {
    const lookups = NAMES_CODES.filter((code) => code !== 'NAMES_PAY_0_1' && code !== 'NAMES_OWNER_0_1')
    expect(lookups).toEqual(['NAMES_0_1', 'NAMES_0_2', 'NAMES_0_3'])
    for (const lookup of lookups) {
      const sample = { ...SAMPLES['name-resolution'], codes: ['NAMES_PAY_0_1', lookup] }
      expect(read([sample]), lookup).toEqual({ integrations: [sample], ignored: [] })
    }
    expect(rejection([{ ...SAMPLES['name-resolution'], codes: ['NAMES_PAY_0_1'] }])).toContain('lists NAMES_PAY_0_1 without NAMES_0_1, NAMES_0_2 or NAMES_0_3')
    expect(rejection([{ ...SAMPLES['name-resolution'], codes: ['NAMES_PAY_0_1'] }])).toContain('beside it')
  })

  it('holds a resolver that lists the owner code to a code beside it that looks a name up, as it does the payment code, and names the owner code in the refusal', () => {
    for (const lookup of ['NAMES_0_1', 'NAMES_0_2', 'NAMES_0_3']) {
      const sample = { ...SAMPLES['name-resolution'], codes: ['NAMES_OWNER_0_1', lookup] }
      expect(read([sample]), lookup).toEqual({ integrations: [sample], ignored: [] })
    }
    const alone = { ...SAMPLES['name-resolution'], codes: ['NAMES_OWNER_0_1'] }
    expect(rejection([alone])).toContain('lists NAMES_OWNER_0_1 without NAMES_0_1, NAMES_0_2 or NAMES_0_3')
    expect(rejection([alone])).toContain('who controls them')
    expect(rejection([{ ...SAMPLES['name-resolution'], codes: ['NAMES_PAY_0_1', 'NAMES_OWNER_0_1'] }])).toContain('lists NAMES_PAY_0_1 without NAMES_0_1, NAMES_0_2 or NAMES_0_3')
    const pinned = readIntegrations({ integrations: [alone] }, true)
    expect(pinned.integrations ?? []).toEqual([])
    expect(pinned.ignored.join('\n')).toContain('NAMES_OWNER_0_1 without NAMES_0_1')
  })

  it('refuses the payment code alone wherever the declaration is read again, so an entry kept in the registry cannot answer payments for a namespace and load none of its names', () => {
    const alone = { ...SAMPLES['name-resolution'], codes: ['NAMES_PAY_0_1'] }
    const pinned = readIntegrations({ integrations: [alone] }, true)
    expect(pinned.integrations ?? []).toEqual([])
    expect(pinned.ignored.join('\n')).toContain('NAMES_PAY_0_1 without NAMES_0_1')
  })

  it('reads a resolver that lists no codes as one that lists none, so it answers NAMES_0_1 alone', () => {
    const result = read([SAMPLES['name-resolution']])
    expect(result.integrations?.[0]).not.toHaveProperty('codes')
  })

  it('says in its refusal that a star is a namespace too', () => {
    expect(rejection([{ ...SAMPLES['name-resolution'], namespaces: ['sol'] }])).toContain('or "*"')
  })

  it('reads as many as a manifest may declare at once, in order, and the rest in a second manifest', () => {
    const all = Object.values(SAMPLES)
    const first = all.slice(0, INTEGRATION_LIMITS.declarations)
    const rest = all.slice(INTEGRATION_LIMITS.declarations)
    expect(read(first).integrations).toEqual(first)
    expect(read(rest).integrations).toEqual(rest)
  })

  it('leaves the field out of a manifest that has none', () => {
    const result = parseManifest(manifestWith({}))
    expect(result.ok && 'integrations' in result.manifest).toBe(false)
  })
})

describe('manifest.integrations: what is refused', () => {
  const sample = SAMPLES['network-node']
  it.each([
    ['a field that is not an array', 'node', 'integrations must be an array'],
    ['an empty list', [], 'integrations must not be empty'],
    ['an entry that is not an object', [3], 'integrations[0] must be an object'],
    ['an entry with no type', [{ id: 'x', name: 'X' }], 'integrations[0].type is required'],
    ['no id', [{ type: 'dashboard', name: 'X' }], 'integrations[0].id is required'],
    ['no name', [{ type: 'dashboard', id: 'x' }], 'integrations[0].name is required'],
    ['an id with a capital', [{ type: 'dashboard', id: 'Home', name: 'X' }], 'integrations[0].id must be lower-case'],
    ['an id that starts with a digit', [{ type: 'dashboard', id: '1home', name: 'X' }], 'integrations[0].id must be lower-case'],
    ['an id with an underscore', [{ type: 'dashboard', id: 'my_home', name: 'X' }], 'integrations[0].id must be lower-case'],
    ['a name with a control character', [{ type: 'dashboard', id: 'x', name: 'A\u202eB' }], 'integrations[0].name contains an unsafe character'],
    ['background: false', [{ ...sample, background: false }], 'integrations[0].background must be true'],
    ['a repeated id', [SAMPLES.dashboard, SAMPLES.dashboard], 'integrations[1].id repeats an earlier entry'],
    ['a module with no hash', [{ ...sample, hash: undefined }], 'integrations[0].hash is required with module'],
    ['a hash with no module', [{ ...SAMPLES.dashboard, hash: SHA }], 'integrations[0].hash needs the module'],
    ['component hosting with no module', [{ ...SAMPLES.dashboard, hosting: 'component' }], 'integrations[0].module is required'],
    ['an export with no module', [{ ...SAMPLES.dashboard, export: 'a:b' }], 'integrations[0].export needs the module'],
    ['a hash in capitals', [{ ...sample, hash: SHA.toUpperCase() }], 'integrations[0].hash must be 64 lower-case'],
    ['a hash that is too short', [{ ...sample, hash: 'abc' }], 'integrations[0].hash must be 64 lower-case'],
    ['a code that is not a standard code', [{ ...sample, codes: ['btc'] }], 'integrations[0].codes[0] is not a standard code'],
    ['codes listed twice', [{ ...sample, codes: ['BTC_NET_0_1', 'BTC_NET_0_1'] }], 'integrations[0].codes lists "BTC_NET_0_1" twice'],
    ['no codes', [{ type: 'crypto', id: 'x', name: 'X' }], 'integrations[0].codes is required'],
    ['a use with a bad code', [{ ...sample, uses: [{ code: 'nope', why: 'x' }] }], 'integrations[0].uses[0].code is not a standard code'],
    ['a use with no reason', [{ ...sample, uses: [{ code: 'BTC_0_1' }] }], 'integrations[0].uses[0].why is required'],
    ['a use listed twice', [{ ...sample, uses: [{ code: 'BTC_0_1', why: 'a' }, { code: 'BTC_0_1', why: 'b' }] }], 'integrations[0].uses[1].code repeats'],
    ['a library that asks for a grant', [{ ...SAMPLES.library, background: true }], 'is a library, which has no grants'],
    ['a library id without a version', [{ ...SAMPLES.library, library: 'lib.sqlite' }], 'integrations[0].library must be lib.<name>@<semver>'],
    ['an extension with a module', [{ ...SAMPLES.extension, module: 'a.wasm' }], 'is not a member of an extension'],
    ['a standard with an invalid code', [{ ...SAMPLES.standard, code: 'trade' }], 'integrations[0].code is not a standard code'],
    ['a namespace without its dot', [{ ...SAMPLES['name-resolution'], namespaces: ['sol'] }], 'integrations[0].namespaces[0] must be a dot'],
    ['a namespace in capitals', [{ ...SAMPLES['name-resolution'], namespaces: ['.SOL'] }], 'integrations[0].namespaces[0] must be a dot'],
    ['a names code a later version defines', [{ ...SAMPLES['name-resolution'], codes: ['NAMES_0_4'] }], 'integrations[0].codes[0] must be NAMES_0_1, NAMES_0_2, NAMES_0_3, NAMES_PAY_0_1 or NAMES_OWNER_0_1, got "NAMES_0_4"'],
    ['a code that is not a names code', [{ ...SAMPLES['name-resolution'], codes: ['NAMES_0_3', 'BTC_NET_0_1'] }], 'integrations[0].codes[1] must be NAMES_0_1, NAMES_0_2, NAMES_0_3, NAMES_PAY_0_1 or NAMES_OWNER_0_1, got "BTC_NET_0_1"'],
    ['a names code with a profile', [{ ...SAMPLES['name-resolution'], codes: ['NAMES_0_3_READONLY'] }], 'integrations[0].codes[0] must be NAMES_0_1, NAMES_0_2, NAMES_0_3, NAMES_PAY_0_1 or NAMES_OWNER_0_1'],
    ['a names code with a definer', [{ ...SAMPLES['name-resolution'], codes: ['NAMES_0_3@site.example'] }], 'integrations[0].codes[0] must be NAMES_0_1, NAMES_0_2, NAMES_0_3, NAMES_PAY_0_1 or NAMES_OWNER_0_1'],
    ['a names code in lower case', [{ ...SAMPLES['name-resolution'], codes: ['names_0_3'] }], 'integrations[0].codes[0] must be NAMES_0_1, NAMES_0_2, NAMES_0_3, NAMES_PAY_0_1 or NAMES_OWNER_0_1'],
    ['a names code listed twice', [{ ...SAMPLES['name-resolution'], codes: ['NAMES_0_3', 'NAMES_0_3'] }], 'integrations[0].codes lists "NAMES_0_3" twice'],
    ['the payment code listed twice', [{ ...SAMPLES['name-resolution'], codes: ['NAMES_0_1', 'NAMES_PAY_0_1', 'NAMES_PAY_0_1'] }], 'integrations[0].codes lists "NAMES_PAY_0_1" twice'],
    ['the payment code alone', [{ ...SAMPLES['name-resolution'], codes: ['NAMES_PAY_0_1'] }], 'integrations[0].codes lists NAMES_PAY_0_1 without NAMES_0_1, NAMES_0_2 or NAMES_0_3'],
    ['the owner code listed twice', [{ ...SAMPLES['name-resolution'], codes: ['NAMES_0_1', 'NAMES_OWNER_0_1', 'NAMES_OWNER_0_1'] }], 'integrations[0].codes lists "NAMES_OWNER_0_1" twice'],
    ['the owner code alone', [{ ...SAMPLES['name-resolution'], codes: ['NAMES_OWNER_0_1'] }], 'integrations[0].codes lists NAMES_OWNER_0_1 without NAMES_0_1, NAMES_0_2 or NAMES_0_3'],
    ['the owner code with a profile', [{ ...SAMPLES['name-resolution'], codes: ['NAMES_0_1', 'NAMES_OWNER_0_1_READONLY'] }], 'integrations[0].codes[1] must be NAMES_0_1'],
    ['the owner code with a definer', [{ ...SAMPLES['name-resolution'], codes: ['NAMES_0_1', 'NAMES_OWNER_0_1@site.example'] }], 'integrations[0].codes[1] must be NAMES_0_1'],
    ['the payment code with a profile', [{ ...SAMPLES['name-resolution'], codes: ['NAMES_0_1', 'NAMES_PAY_0_1_READONLY'] }], 'integrations[0].codes[1] must be NAMES_0_1'],
    ['the payment code with a definer', [{ ...SAMPLES['name-resolution'], codes: ['NAMES_0_1', 'NAMES_PAY_0_1@site.example'] }], 'integrations[0].codes[1] must be NAMES_0_1'],
    ['the payment code in lower case', [{ ...SAMPLES['name-resolution'], codes: ['NAMES_0_1', 'names_pay_0_1'] }], 'integrations[0].codes[1] must be NAMES_0_1'],
    ['an empty list of names codes', [{ ...SAMPLES['name-resolution'], codes: [] }], 'integrations[0].codes must not be empty when present'],
    ['names codes that are not a list', [{ ...SAMPLES['name-resolution'], codes: 'NAMES_0_3' }], 'integrations[0].codes must be an array'],
    ['a names code that is not text', [{ ...SAMPLES['name-resolution'], codes: [3] }], 'integrations[0].codes[0] must be a string'],
    ['a namespace of two stars', [{ ...SAMPLES['name-resolution'], namespaces: ['**'] }], 'integrations[0].namespaces[0] must be a dot'],
    ['a namespace of a dot and a star', [{ ...SAMPLES['name-resolution'], namespaces: ['.*'] }], 'integrations[0].namespaces[0] must be a dot'],
    ['a namespace of a star and a dot', [{ ...SAMPLES['name-resolution'], namespaces: ['*.'] }], 'integrations[0].namespaces[0] must be a dot'],
    ['a namespace of a star and a label', [{ ...SAMPLES['name-resolution'], namespaces: ['*.com'] }], 'integrations[0].namespaces[0] must be a dot'],
    ['a namespace of a star with a space', [{ ...SAMPLES['name-resolution'], namespaces: ['* '] }], 'integrations[0].namespaces[0] must be a dot'],
    ['an empty namespace', [{ ...SAMPLES['name-resolution'], namespaces: [''] }], 'integrations[0].namespaces[0] must be a dot'],
    ['a bare dot', [{ ...SAMPLES['name-resolution'], namespaces: ['.'] }], 'integrations[0].namespaces[0] must be a dot'],
    ['a namespace with two labels', [{ ...SAMPLES['name-resolution'], namespaces: ['.co.uk'] }], 'integrations[0].namespaces[0] must be a dot'],
    ['a star that is not in a list', [{ ...SAMPLES['name-resolution'], namespaces: '*' }], 'integrations[0].namespaces must be an array'],
    ['an IPFS endpoint with a path', [{ type: 'data-gathering', id: 'g', name: 'G', records: ['ipfs'], endpoint: 'https://ipfs.io/ipfs/' }], 'integrations[0].endpoint must be the address of a server alone'],
    ['an IPFS endpoint on another port', [{ type: 'data-gathering', id: 'g', name: 'G', records: ['ipfs'], endpoint: 'https://ipfs.example:8443' }], 'integrations[0].endpoint must be the address of a server alone on the default port'],
    ['an endpoint that is not https', [{ ...SAMPLES['data-gathering'], endpoint: 'http://a.example' }], 'integrations[0].endpoint must be an https: URL'],
    ['a score address that is a bare word', [{ ...SAMPLES['web3-score'], address: 'scores' }], 'integrations[0].address must be an ipfs:// address, an ENS name or an https: URL'],
    ['a score address that is not a CID', [{ ...SAMPLES['web3-score'], address: 'ipfs://bafy' }], 'integrations[0].address must be an ipfs:// address'],
    ['a score address over http', [{ ...SAMPLES['web3-score'], address: 'http://a.example' }], 'integrations[0].address must be an ipfs:// address'],
    ['a search url without the query', [{ ...SAMPLES.search, url: 'https://a.example/' }], 'integrations[0].url must carry the query exactly once'],
    ['a scheme with a capital', [{ ...SAMPLES['link-scheme'], schemes: ['Magnet'] }], 'is not a valid URI scheme'],
    ['a payment leg with no kind', [{ ...SAMPLES.payment, legs: ['BTC>XMR'] }], 'integrations[0].legs[0] must look like'],
    ['an account with no descriptors', [{ type: 'account', id: 'x', name: 'X' }], 'integrations[0].descriptors is required'],
    ['an account key held elsewhere with no transport', [{ ...SAMPLES.account, descriptors: [{ ...SAMPLES.account.descriptors[0], key: { keyList: ['m/{*}'], held: 'elsewhere' } }] }], 'key.transport is required'],
    ['a payload size of zero', [{ ...SAMPLES.account, descriptors: [{ ...SAMPLES.account.descriptors[0], context: { maxPayloadSize: 0 } }] }], 'maxPayloadSize must be an integer'],
    ['a hid filter with no vendor', [{ ...SAMPLES.account, hid: [{ productId: 1 }] }], 'integrations[0].hid[0].vendorId is required'],
    ['a hid filter repeated', [{ ...SAMPLES.account, hid: [{ vendorId: 1 }, { vendorId: 1 }] }], 'integrations[0].hid[1] repeats an earlier filter'],
    ['more hid filters than a device grant allows', [{ ...SAMPLES.account, hid: Array.from({ length: LIMITS.hidFilters + 1 }, (_, vendorId) => ({ vendorId })) }], 'integrations[0].hid names more than']
  ])('refuses %s', (_label, integrations, reason) => {
    expect(rejection(integrations)).toContain(reason)
  })

  it.each([
    ['a field the type does not have', { ...SAMPLES.dashboard, codes: ['BTC_0_1'] }, 'integrations[0] has an unrecognised field: "codes"'],
    ['a field in a use', { ...SAMPLES['network-node'], uses: [{ code: 'BTC_0_1', why: 'a', all: true }] }, 'integrations[0].uses[0] has an unrecognised field'],
    ['a field in an account section', { ...SAMPLES.account, descriptors: [{ ...SAMPLES.account.descriptors[0], key: { keyList: ['m/{*}'], held: 'device', color: 1 } }] }, 'key has an unrecognised field'],
    ['a hosting this build lacks', { ...SAMPLES['network-node'], hosting: 'cloud' }, 'integrations[0].hosting must be'],
    ['a held value this build lacks', { ...SAMPLES.account, descriptors: [{ ...SAMPLES.account.descriptors[0], key: { keyList: ['m/{*}'], held: 'vault' } }] }, 'key.held must be'],
    ['a tunnel kind this build lacks', { ...SAMPLES.tunnel, kinds: ['sctp'] }, 'integrations[0].kinds[0] must be "tcp" or "udp"'],
    ['a record type this build lacks', { ...SAMPLES['data-gathering'], records: ['gopher'] }, 'is not a record type this Orivon defines'],
    ['a member of a contract this build lacks', { ...SAMPLES['name-resolution'], contracts: [{ ...CONTRACT, proxy: true }] }, 'integrations[0].contracts[0] has an unrecognised field: "proxy"'],
    ['a shape this build lacks', { ...SAMPLES['name-resolution'], contracts: [withFunction({ shape: 'burn-name' })] }, 'integrations[0].contracts[0].functions[0].shape is not one this Orivon reads: "burn-name"']
  ])('skips an entry with %s, and loads the rest', (_label, entry, note) => {
    const result = read([entry, SAMPLES.dashboard])
    expect(result.integrations).toEqual([SAMPLES.dashboard])
    expect(result.ignored).toEqual([expect.stringContaining(note)])
    expect(result.ignored[0]).toMatch(/: skipped$/)
  })

  it.each(['entry', 'module', 'panel', 'runner', 'icon'] as const)('refuses a %s that leaves the bundle or names a URL', (key) => {
    const base = { ...SAMPLES['network-node'] }
    for (const bad of ['../outside.html', '/root.html', 'a/../../b.html', '..%2Fb.html', 'https://evil.example/a.html', 'C:\\a.html', 'a//b.html']) {
      expect(rejection([{ ...base, [key]: bad }]), `${key}: ${bad}`).toContain(`integrations[0].${key}`)
    }
  })

  it('refuses an AI agent that names no panel, in words that say why, and one whose panel leaves the bundle', () => {
    const { panel: _panel, ...pageless } = SAMPLES['ai-agent']
    expect(rejection([pageless])).toContain('integrations[0].panel is required: an AI agent the person cannot open has nothing to be asked through')
    for (const bad of ['../outside.html', '/root.html', 'https://evil.example/panel.html']) {
      expect(rejection([{ ...SAMPLES['ai-agent'], panel: bad }]), bad).toContain('integrations[0].panel')
    }
    expect(read([SAMPLES['ai-agent']]).integrations?.[0]).toMatchObject({ type: 'ai-agent', entry: 'agent.html', panel: 'panel.html' })
  })

  it('keeps an icon path inside the bundle in the declaration, without noting it', () => {
    const result = read([{ ...SAMPLES.dashboard, icon: 'icon.png' }])
    expect(result.integrations).toEqual([{ ...SAMPLES.dashboard, icon: 'icon.png' }])
    expect(result.ignored).toEqual([])
  })

  it('reads an icon for every type, so a stored declaration and a fresh one agree', () => {
    for (const sample of Object.values(SAMPLES)) expect(read([{ ...sample, icon: 'art/icon.webp' }]).integrations?.[0]).toMatchObject({ icon: 'art/icon.webp' })
  })

  it('refuses a crx path that leaves the bundle', () => {
    expect(rejection([{ ...SAMPLES.extension, crx: '../a.crx' }])).toContain('integrations[0].crx')
  })

  it('accepts a path in a folder of the bundle', () => {
    expect(read([{ ...SAMPLES.dashboard, entry: 'dashboard/home page.html' }]).integrations?.[0]).toMatchObject({ entry: 'dashboard/home page.html' })
  })
})

describe('manifest.integrations: a protocol', () => {
  const protocol = SAMPLES.protocol
  const scheme = (length: number): string => `s${'a'.repeat(length - 1)}`
  const screen = (title: string, detail?: string): unknown => ({ ...protocol, loadingScreen: detail === undefined ? { title } : { title, detail } })
  const schemesOf = (count: number): string[] => Array.from({ length: count }, (_, index) => `s${String(index)}`)

  it('is hosted as a page unless it says otherwise, and reads without the optional members', () => {
    const { followsNames: _follows, loadingScreen: _screen, hosting: _hosting, ...bare } = protocol
    const read1 = read([bare]).integrations?.[0]
    expect(read1).toEqual(bare)
    expect(effectiveHosting(read1 as Integration)).toBe('page')
    expect(effectiveHosting({ ...bare, hosting: 'component', module: 'p.wasm', hash: SHA } as Integration)).toBe('component')
  })

  it('holds a scheme to a letter then lower-case letters and digits, 31 characters at most', () => {
    expect(read([{ ...protocol, schemes: [scheme(31)] }]).integrations?.[0]).toMatchObject({ schemes: [scheme(31)] })
    expect(read([{ ...protocol, schemes: ['a'] }]).integrations).toHaveLength(1)
    expect(rejection([{ ...protocol, schemes: [scheme(32)] }])).toContain('integrations[0].schemes[0]')
    for (const bad of ['Web3', '3web', 'web-3', 'web_3', 'web3:', 'we b', '', 'caf\u00e9']) {
      expect(rejection([{ ...protocol, schemes: [bad] }]), bad).toContain('integrations[0].schemes[0]')
    }
  })

  it('needs at least one scheme, lists none twice and takes as many as every list may hold', () => {
    const { schemes: _schemes, ...none } = protocol
    expect(rejection([none])).toContain('integrations[0].schemes is required')
    expect(rejection([{ ...protocol, schemes: [] }])).toContain('integrations[0].schemes')
    expect(rejection([{ ...protocol, schemes: ['web3', 'web3'] }])).toContain('integrations[0].schemes lists "web3" twice')
    expect(read([{ ...protocol, schemes: schemesOf(32) }]).integrations?.[0]).toMatchObject({ schemes: schemesOf(32) })
    expect(rejection([{ ...protocol, schemes: schemesOf(33) }])).toContain('integrations[0].schemes')
  })

  it('takes followsNames only as true', () => {
    expect(read([{ ...protocol, followsNames: true }]).integrations?.[0]).toMatchObject({ followsNames: true })
    for (const bad of [false, 'true', 1, null]) {
      expect(rejection([{ ...protocol, followsNames: bad }]), String(bad)).toContain('integrations[0].followsNames must be true')
    }
  })

  it('holds the loading words to 1-48 and 1-140 characters, the detail optional', () => {
    expect(read([screen('t'.repeat(48), 'd'.repeat(140))]).integrations?.[0]).toMatchObject({ loadingScreen: { title: 't'.repeat(48), detail: 'd'.repeat(140) } })
    expect(read([screen('t')]).integrations?.[0]).toMatchObject({ loadingScreen: { title: 't' } })
    expect(rejection([screen('t'.repeat(49))])).toContain('integrations[0].loadingScreen.title must be 1-48 characters')
    expect(rejection([screen('')])).toContain('integrations[0].loadingScreen.title')
    expect(rejection([screen('Loading', 'd'.repeat(141))])).toContain('integrations[0].loadingScreen.detail must be 1-140 characters')
    expect(rejection([screen('Loading', '')])).toContain('integrations[0].loadingScreen.detail')
    expect(rejection([{ ...protocol, loadingScreen: { detail: 'Only a detail' } }])).toContain('integrations[0].loadingScreen.title is required')
    expect(rejection([{ ...protocol, loadingScreen: 'Loading' }])).toContain('integrations[0].loadingScreen must be an object')
  })

  it('refuses loading words with a control, format or bidi character, which could reorder or hide what a person reads', () => {
    for (const bad of ['a\u0007b', 'a\u202eb', 'a\u200bb', 'a\u2066b', 'a\ufeffb', 'a\nb']) {
      expect(rejection([screen(bad)]), `title ${JSON.stringify(bad)}`).toContain('integrations[0].loadingScreen.title contains an unsafe character')
      expect(rejection([screen('Loading', bad)]), `detail ${JSON.stringify(bad)}`).toContain('integrations[0].loadingScreen.detail contains an unsafe character')
    }
  })

  it('skips an entry that carries a member this Orivon does not know, here or inside the loading words, and loads the rest', () => {
    for (const entry of [{ ...protocol, mirrors: ['a'] }, { ...protocol, loadingScreen: { title: 'Loading', icon: 'x.png' } }]) {
      const result = read([entry, SAMPLES.dashboard])
      expect(result.integrations).toEqual([SAMPLES.dashboard])
      expect(result.ignored).toEqual([expect.stringMatching(/unrecognised field.*: skipped$/)])
    }
  })

  it('does not read a member of another type', () => {
    const result = read([{ ...protocol, namespaces: ['.sol'] }, SAMPLES.dashboard])
    expect(result.integrations).toEqual([SAMPLES.dashboard])
    expect(result.ignored[0]).toContain('"namespaces"')
  })
})

describe('manifest.integrations: the servers a protocol reaches', () => {
  const protocol = SAMPLES.protocol
  const need = { server: 'rpc.mainnet.ethstorage.io:9545', optional: true, why: 'Fetches the files kept in EthStorage.' }
  const withNet = (net: unknown): unknown => ({ ...protocol, net })

  it('reads a list of needs back unchanged, each needed unless it says it is optional', () => {
    const net = [need, { server: 'a.example:443', why: 'The index.' }]
    expect(read([withNet(net)]).integrations?.[0]).toMatchObject({ net })
  })

  it('reads a declaration with none as none, so the protocol keeps the reach of its type', () => {
    expect((read([protocol]).integrations?.[0] as { net?: unknown }).net).toBeUndefined()
  })

  it('reads an empty list as an empty list, which is not the same as none: the protocol reaches no server', () => {
    expect(read([withNet([])]).integrations?.[0]).toMatchObject({ net: [] })
  })

  it('names one lower-case host name and one port, the way a grant of it is named', () => {
    for (const server of ['a.example:1', 'a.example:65535', 'rpc-1.sub.example.io:9545', 'xn--bcher-kva.example:443', `${'a'.repeat(63)}.example:443`]) {
      expect(read([withNet([{ ...need, server }])]).integrations, server).toHaveLength(1)
    }
    const refused = ['*:443', '*.example.io:443', 'example', 'a.example', 'a.example:', ':443', 'a.example:0', 'a.example:65536', 'a.example:0443', 'a.example:443-444', 'a.example:*', 'A.example:443', 'a.example.:443', '-a.example:443', 'a-.example:443', 'a..example:443', '1.2.3.4:443', '[::1]:443', 'a.example:443 ', ' a.example:443', 'a.example:443/path', 'https://a.example:443', 'user@a.example:443', 'b\u00fccher.example:443', 'a_b.example:443', `${'a'.repeat(64)}.example:443`, `${'a'.repeat(60)}.${'b'.repeat(60)}.example:443`]
    for (const server of refused) expect(rejection([withNet([{ ...need, server }])]), server).toContain('integrations[0].net[0].server')
  })

  it('holds a need to a server, an optional flag that is true or false, and a why of one to 160 characters', () => {
    expect(rejection([withNet([{ optional: true, why: 'x' }])])).toContain('integrations[0].net[0].server is required')
    expect(rejection([withNet([{ server: need.server }])])).toContain('integrations[0].net[0].why is required')
    expect(rejection([withNet([{ ...need, why: '' }])])).toContain('integrations[0].net[0].why')
    expect(read([withNet([{ ...need, why: 'w'.repeat(160) }])]).integrations).toHaveLength(1)
    expect(rejection([withNet([{ ...need, why: 'w'.repeat(161) }])])).toContain('integrations[0].net[0].why')
    for (const bad of ['yes', 1, null]) expect(rejection([withNet([{ ...need, optional: bad }])]), String(bad)).toContain('integrations[0].net[0].optional must be true or false')
    expect(read([withNet([{ ...need, optional: false }])]).integrations).toHaveLength(1)
    for (const bad of ['a\u0007b', 'a\u202eb', 'a\nb']) expect(rejection([withNet([{ ...need, why: bad }])]), JSON.stringify(bad)).toContain('integrations[0].net[0].why contains an unsafe character')
  })

  it('takes at most eight needs and none twice, and a value that is not a list is refused', () => {
    const many = (count: number): unknown[] => Array.from({ length: count }, (_, index) => ({ server: `s${String(index)}.example:443`, why: 'x' }))
    expect(read([withNet(many(8))]).integrations?.[0]).toMatchObject({ net: many(8) })
    expect(rejection([withNet(many(9))])).toContain('integrations[0].net')
    expect(rejection([withNet([need, need])])).toContain('integrations[0].net[1].server repeats an earlier need')
    for (const bad of ['a.example:443', { server: need.server, why: 'x' }, 7]) expect(rejection([withNet(bad)]), JSON.stringify(bad)).toContain('integrations[0].net must be an array')
    expect(rejection([withNet(['a.example:443'])])).toContain('integrations[0].net[0] must be an object')
  })

  it('skips an entry whose need carries a member this Orivon does not know, and loads the rest', () => {
    const result = read([withNet([{ ...need, ports: [1] }]), SAMPLES.dashboard])
    expect(result.integrations).toEqual([SAMPLES.dashboard])
    expect(result.ignored).toEqual([expect.stringMatching(/unrecognised field.*: skipped$/)])
  })

  it('is no member of a type that runs no code of its own to reach the network', () => {
    for (const type of ['account', 'ai-agent', 'crypto', 'name-resolution', 'web3-score', 'dashboard'] as const) {
      const result = read([{ ...SAMPLES[type], net: [need] }, SAMPLES.crypto])
      expect(result.integrations, type).toEqual([SAMPLES.crypto])
      expect(result.ignored[0], type).toContain('"net"')
    }
  })

  it('changes the hash of the declaration, which the record of what was accepted pins', () => {
    expect(declarationHashOf(withNet([need]) as Integration)).not.toBe(declarationHashOf(protocol))
  })
})

describe('manifest.integrations: the servers a network node, a tunnel and data gathering reach', () => {
  const EGRESS = ['network-node', 'tunnel', 'data-gathering', 'protocol'] as const
  const need = { server: 'api.example.org:443', why: 'Answers the reads.' }
  const second = { server: 'mirror.example.net:443', optional: true, why: 'Answers when the first does not.' }
  // The data gatherer of the sample gives an endpoint alone, which runs no code; a `net` needs the page that holds the sockets.
  const sample = (type: typeof EGRESS[number]): Record<string, unknown> =>
    type === 'data-gathering' ? { ...SAMPLES[type], hosting: 'page', entry: 'host.html' } : { ...SAMPLES[type] }
  const withNet = (type: typeof EGRESS[number], net: unknown): unknown => ({ ...sample(type), net })

  it.each(EGRESS)('reads a list of needs on a %s back unchanged', (type) => {
    expect(read([withNet(type, [need, second])]).integrations?.[0]).toMatchObject({ net: [need, second] })
  })

  it.each(EGRESS)('reads a %s with no list as none and with an empty list as an empty list', (type) => {
    expect((read([sample(type)]).integrations?.[0] as { net?: unknown }).net).toBeUndefined()
    expect(read([withNet(type, [])]).integrations?.[0]).toMatchObject({ net: [] })
  })

  it.each(EGRESS)('holds the list of a %s to the bounds of a protocol\'s', (type) => {
    const many = (count: number): unknown[] => Array.from({ length: count }, (_, index) => ({ server: `s${String(index)}.example:443`, why: 'x' }))
    expect(read([withNet(type, many(8))]).integrations).toHaveLength(1)
    expect(rejection([withNet(type, many(9))])).toContain('integrations[0].net')
    expect(rejection([withNet(type, [need, need])])).toContain('integrations[0].net[1].server repeats an earlier need')
    expect(rejection([withNet(type, [{ ...need, server: '1.2.3.4:443' }])])).toContain('integrations[0].net[0].server')
    expect(rejection([withNet(type, [{ ...need, server: '*.example.org:443' }])])).toContain('integrations[0].net[0].server')
    expect(rejection([withNet(type, [{ ...need, why: 'w'.repeat(161) }])])).toContain('integrations[0].net[0].why')
    expect(rejection([withNet(type, [{ ...need, optional: 'yes' }])])).toContain('integrations[0].net[0].optional must be true or false')
    expect(rejection([withNet(type, 'api.example.org:443')])).toContain('integrations[0].net must be an array')
    const skipped = read([withNet(type, [{ ...need, ports: [1] }]), SAMPLES.dashboard])
    expect(skipped.integrations).toEqual([SAMPLES.dashboard])
    expect(skipped.ignored[0]).toMatch(/unrecognised field.*: skipped$/)
  })

  it.each(EGRESS)('changes the hash of the declaration of a %s', (type) => {
    expect(declarationHashOf(withNet(type, [need]) as Integration)).not.toBe(declarationHashOf(sample(type) as unknown as Integration))
  })

  it('refuses a list on a data gatherer that gives an endpoint alone, which has no sockets to narrow', () => {
    expect(rejection([{ ...SAMPLES['data-gathering'], net: [need] }])).toContain('integrations[0].net names servers an entry that runs no code cannot reach')
    expect(rejection([{ ...SAMPLES['data-gathering'], net: [] }])).toContain('integrations[0].net')
    expect(rejection([{ ...SAMPLES['network-node'], hosting: 'data', net: [need] }])).toContain('integrations[0].net')
  })

  it('takes a list on an entry hosted as a component', () => {
    const node = { ...SAMPLES['network-node'], net: [need] }
    expect(read([node]).integrations?.[0]).toMatchObject({ hosting: 'component', net: [need] })
  })
})

describe('manifest.integrations: what is skipped and listed', () => {
  it('skips an entry of a type this Orivon does not know and loads the rest', () => {
    const result = read([{ type: 'teleporter', id: 'x', name: 'X', beam: 9 }, SAMPLES.dashboard])
    expect(result.integrations).toEqual([SAMPLES.dashboard])
    expect(result.ignored).toHaveLength(1)
    expect(result.ignored[0]).toContain('integrations[0]')
    expect(result.ignored[0]).toContain('"teleporter"')
  })

  it('leaves the field out when every entry is skipped', () => {
    const result = read([{ type: 'teleporter', id: 'x', name: 'X' }])
    expect(result.integrations).toBeUndefined()
    expect(result.ignored).toHaveLength(1)
  })

  it('skips an entry whose id is past its bound, and loads the rest', () => {
    const long = 'a'.repeat(INTEGRATION_LIMITS.idLength + 1)
    const result = read([{ ...SAMPLES.dashboard, id: long }, SAMPLES.crypto])
    expect(result.integrations).toEqual([SAMPLES.crypto])
    expect(result.ignored[0]).toContain('id is 41 characters')
  })

  it('keeps an entry whose id is exactly at its bound', () => {
    const exact = 'a'.repeat(INTEGRATION_LIMITS.idLength)
    expect(read([{ ...SAMPLES.dashboard, id: exact }]).integrations?.[0]?.id).toBe(exact)
  })

  it('skips an entry whose name is past its bound, and loads the rest', () => {
    const result = read([{ ...SAMPLES.dashboard, name: 'n'.repeat(INTEGRATION_LIMITS.nameLength + 1) }, SAMPLES.crypto])
    expect(result.integrations).toEqual([SAMPLES.crypto])
    expect(result.ignored[0]).toContain('name is 61 characters')
  })

  it('keeps an entry whose name is exactly at its bound', () => {
    const exact = 'n'.repeat(INTEGRATION_LIMITS.nameLength)
    expect(read([{ ...SAMPLES.dashboard, name: exact }]).integrations?.[0]?.name).toBe(exact)
  })

  it('does not count a skipped entry\'s id against a later entry using it', () => {
    const long = 'a'.repeat(INTEGRATION_LIMITS.idLength + 1)
    expect(read([{ ...SAMPLES.dashboard, id: long }, { ...SAMPLES.dashboard, id: 'home' }]).integrations).toHaveLength(1)
  })

  it('skips a link scheme handler whose id is the one the browser gives the row of an app a person chose, and loads the rest', () => {
    const result = read([{ ...SAMPLES['link-scheme'], id: 'links-magnet', schemes: ['magnet'] }, SAMPLES['link-scheme']])
    expect(result.integrations).toEqual([SAMPLES['link-scheme']])
    expect(result.ignored).toEqual([expect.stringContaining('integrations[0]')])
    expect(result.ignored[0]).toContain('links-')
    expect(result.ignored[0]).toMatch(/: skipped$/)
  })

  it('keeps that id on other types, and on a manifest an earlier build pinned', () => {
    expect(read([{ ...SAMPLES.dashboard, id: 'links-home' }]).integrations?.[0]?.id).toBe('links-home')
    const pinned = parseManifest(manifestWith({ integrations: [{ ...SAMPLES['link-scheme'], id: 'links-magnet', schemes: ['magnet'] }] }), { pinned: true })
    if (!pinned.ok) throw new Error(pinned.reason)
    expect(pinned.manifest.integrations?.[0]?.id).toBe('links-magnet')
  })

  it('accepts exactly the most declarations allowed', () => {
    const entries = Array.from({ length: INTEGRATION_LIMITS.declarations }, (_, index) => ({ type: 'dashboard', id: `home-${String(index)}`, name: 'Home' }))
    expect(read(entries).integrations).toHaveLength(INTEGRATION_LIMITS.declarations)
  })

  it('ignores the whole field when it has more declarations than allowed', () => {
    const entries = Array.from({ length: INTEGRATION_LIMITS.declarations + 1 }, (_, index) => ({ type: 'dashboard', id: `home-${String(index)}`, name: 'Home' }))
    const result = read(entries)
    expect(result.integrations).toBeUndefined()
    expect(result.ignored).toEqual([expect.stringContaining('the whole field is ignored')])
  })

  it('does not look inside the entries of a field it ignores', () => {
    const entries = Array.from({ length: INTEGRATION_LIMITS.declarations + 1 }, () => 'not even an object')
    expect(read(entries).integrations).toBeUndefined()
  })
})

describe('declarationHashOf', () => {
  it('is 64 lower-case hexadecimal digits', () => {
    expect(declarationHashOf(SAMPLES.crypto)).toMatch(/^[0-9a-f]{64}$/)
  })

  it('does not change with the order of keys, at any depth', () => {
    const shuffled = { codes: ['BTC_NET_0_1'], uses: [{ why: 'Sign.', optional: true, code: 'BTC_0_1' }], name: 'Node', id: 'node', type: 'network-node' } as Integration
    const ordered = { type: 'network-node', id: 'node', name: 'Node', codes: ['BTC_NET_0_1'], uses: [{ code: 'BTC_0_1', optional: true, why: 'Sign.' }] } as Integration
    expect(declarationHashOf(shuffled)).toBe(declarationHashOf(ordered))
  })

  it('is the same for a declaration parsed from a manifest and one written by hand', () => {
    const parsed = read([SAMPLES.account]).integrations?.[0]
    expect(parsed).toBeDefined()
    expect(declarationHashOf(parsed as Integration)).toBe(declarationHashOf(SAMPLES.account))
  })

  it('changes with any member, and with the order of a list', () => {
    const base = declarationHashOf(SAMPLES.crypto)
    expect(declarationHashOf({ ...SAMPLES.crypto, name: 'Monero 2' })).not.toBe(base)
    expect(declarationHashOf({ ...SAMPLES.crypto, codes: ['XMR_0_1', 'BTC_0_1'] })).not.toBe(declarationHashOf({ ...SAMPLES.crypto, codes: ['BTC_0_1', 'XMR_0_1'] }))
  })

  it('changes with the icon, which is part of what the site declared', () => {
    expect(declarationHashOf({ ...SAMPLES.crypto, icon: 'a.png' })).not.toBe(declarationHashOf(SAMPLES.crypto))
    expect(declarationHashOf({ ...SAMPLES.crypto, icon: 'a.png' })).not.toBe(declarationHashOf({ ...SAMPLES.crypto, icon: 'b.png' }))
  })
})

/** `CONTRACT` with its one function changed, or its other members. */
function withFunction (over: Record<string, unknown>): Record<string, unknown> {
  return { ...CONTRACT, functions: [{ ...CONTRACT.functions[0], ...over }] }
}
const resolverWith = (contracts: unknown): Record<string, unknown> => ({ ...SAMPLES['name-resolution'], contracts })
const PROXIED = { ...CONTRACT, implementation: { address: `0x${'33'.repeat(20)}`, codeHash: `0x${'44'.repeat(32)}` } }

describe('manifest.integrations: the contracts a name resolver declares', () => {
  it('reads them back unchanged, with an implementation, a key and a value, and with no argument at all', () => {
    const setter = { signature: 'set(bytes32,string,string)', shape: 'set-record', args: [{ role: 'name', as: 'label-bytes32' }, { role: 'key' }, { role: 'value', as: 'text' }], now: { signature: 'record(bytes32,string)', args: ['name', 'key'], returns: 'text' } }
    const clearer = { signature: 'unset()', shape: 'clear-primary', args: [], now: { signature: 'primaryOf(address)', args: ['signer'], returns: 'name-string' } }
    const unwrap = { signature: 'unwrap(uint256)', shape: 'unwrap', args: [{ role: 'token' }], nameOf: { signature: 'nameOf(uint256)', args: ['token'], returns: 'dns-name' } }
    const entry = resolverWith([PROXIED, { ...CONTRACT, address: `0x${'55'.repeat(20)}`, functions: [setter, clearer, unwrap, { signature: 'ready(bytes32)', shape: 'prepare-wrap', args: [{ role: 'account' }] }] }])
    expect(read([entry])).toEqual({ integrations: [entry], ignored: [] })
  })

  it('reads every shape, every part and every way of reading a name or a value', () => {
    const shapes = ['claim-name', 'give-name', 'set-record', 'clear-record', 'set-manager', 'clear-manager', 'set-primary', 'clear-primary', 'prepare-wrap', 'wrap', 'unwrap']
    for (const shape of shapes) expect(read([resolverWith([withFunction({ shape })])]).integrations, shape).toHaveLength(1)
    for (const role of ['key', 'account', 'token']) expect(read([resolverWith([withFunction({ args: [{ role }] })])]).integrations, role).toHaveLength(1)
    for (const as of ['label-bytes32', 'dns-name', 'name-string']) expect(read([resolverWith([withFunction({ args: [{ role: 'name', as }] })])]).integrations, as).toHaveLength(1)
    for (const as of ['address', 'text', 'contenthash', 'bytes32']) expect(read([resolverWith([withFunction({ args: [{ role: 'value', as }] })])]).integrations, as).toHaveLength(1)
    for (const returns of ['address', 'text', 'contenthash', 'bytes32', 'label-bytes32', 'dns-name', 'name-string']) {
      expect(read([resolverWith([withFunction({ now: { signature: 'a(bytes32)', args: ['name'], returns } })])]).integrations, returns).toHaveLength(1)
    }
  })

  it('leaves how many contracts and functions an install takes to the install, so its refusal says so in words', () => {
    const five = ['11', '22', '33', '44', '55'].map((byte) => ({ ...CONTRACT, address: `0x${byte.repeat(20)}` }))
    expect(read([resolverWith(five)]).integrations).toHaveLength(1)
    const many = Array.from({ length: 20 }, (_, index) => ({ ...CONTRACT.functions[0], signature: `f${String(index)}(bytes32)` }))
    expect(read([resolverWith([{ ...CONTRACT, functions: many }])]).integrations).toHaveLength(1)
  })

  it('declares the same hash whatever order the members came in, and the same as a declaration written by hand', () => {
    const parsed = read([resolverWith([PROXIED])]).integrations?.[0] as Integration
    const shuffled = { contracts: [{ functions: PROXIED.functions, implementation: { codeHash: PROXIED.implementation.codeHash, address: PROXIED.implementation.address }, namespace: '.sol', codeHash: PROXIED.codeHash, address: PROXIED.address, chainId: 1 }], namespaces: ['.sol'], name: 'Solana names', id: 'sol', type: 'name-resolution' } as Integration
    expect(declarationHashOf(parsed)).toBe(declarationHashOf(resolverWith([PROXIED]) as unknown as Integration))
    expect(declarationHashOf(read([shuffled]).integrations?.[0] as Integration)).toBe(declarationHashOf(parsed))
  })

  it.each([
    ['contracts that are not a list', 'yes', 'integrations[0].contracts must be an array'],
    ['contracts that are null', null, 'integrations[0].contracts must be an array'],
    ['an empty list of contracts', [], 'integrations[0].contracts must not be empty when present'],
    ['more contracts than a manifest may carry', Array.from({ length: 33 }, () => CONTRACT), 'integrations[0].contracts has 33 entries'],
    ['a contract that is not an object', ['x'], 'integrations[0].contracts[0] must be an object'],
    ['a chain that is not a whole number', [{ ...CONTRACT, chainId: 1.5 }], 'integrations[0].contracts[0].chainId must be a whole number from 1'],
    ['a chain of zero', [{ ...CONTRACT, chainId: 0 }], 'chainId must be a whole number from 1'],
    ['a chain written as text', [{ ...CONTRACT, chainId: '1' }], 'chainId must be a whole number from 1'],
    ['an address in capitals', [{ ...CONTRACT, address: `0x${'AB'.repeat(20)}` }], 'integrations[0].contracts[0].address must be 0x and 40 lower-case hexadecimal digits'],
    ['an address that is too short', [{ ...CONTRACT, address: `0x${'11'.repeat(19)}` }], 'address must be 0x and 40 lower-case hexadecimal digits'],
    ['an address without its 0x', [{ ...CONTRACT, address: '11'.repeat(20) }], 'address must be 0x and 40 lower-case hexadecimal digits'],
    ['an address that is not text', [{ ...CONTRACT, address: 17 }], 'address must be 0x and 40 lower-case hexadecimal digits'],
    ['a code hash in capitals', [{ ...CONTRACT, codeHash: `0x${'AB'.repeat(32)}` }], 'codeHash must be 0x and 64 lower-case hexadecimal digits'],
    ['a code hash of the address\'s length', [{ ...CONTRACT, codeHash: `0x${'22'.repeat(20)}` }], 'codeHash must be 0x and 64 lower-case hexadecimal digits'],
    ['a code hash missing', [{ ...CONTRACT, codeHash: undefined }], 'codeHash must be 0x and 64 lower-case hexadecimal digits'],
    ['an implementation with no code hash', [{ ...CONTRACT, implementation: { address: `0x${'33'.repeat(20)}` } }], 'implementation.codeHash must be 0x and 64 lower-case hexadecimal digits'],
    ['an implementation address in capitals', [{ ...CONTRACT, implementation: { address: `0x${'3A'.repeat(20)}`, codeHash: `0x${'44'.repeat(32)}` } }], 'implementation.address must be 0x and 40 lower-case hexadecimal digits'],
    ['an implementation that is not an object', [{ ...CONTRACT, implementation: 'x' }], 'implementation must be an object'],
    ['every ending', [{ ...CONTRACT, namespace: '*' }], 'namespace must be a dot and a lower-case label'],
    ['an ending with no dot', [{ ...CONTRACT, namespace: 'sol' }], 'namespace must be a dot and a lower-case label'],
    ['an ending in capitals', [{ ...CONTRACT, namespace: '.SOL' }], 'namespace must be a dot and a lower-case label'],
    ['an ending that is not ASCII', [{ ...CONTRACT, namespace: '.s\u00f6l' }], 'namespace must be a dot and a lower-case label'],
    ['functions that are not a list', [{ ...CONTRACT, functions: {} }], 'functions must be an array'],
    ['functions missing', [{ ...CONTRACT, functions: undefined }], 'functions is required'],
    ['more functions than a manifest may carry', [{ ...CONTRACT, functions: Array.from({ length: 33 }, () => CONTRACT.functions[0]) }], 'functions has 33 entries'],
    ['a function that is not an object', [{ ...CONTRACT, functions: [3] }], 'functions[0] must be an object'],
    ['a signature with a space', [withFunction({ signature: 'give(bytes32, address)' })], 'functions[0].signature must be a function signature of at most 256 visible characters'],
    ['a signature with a control character', [withFunction({ signature: 'give(bytes32)\n' })], 'functions[0].signature must be a function signature'],
    ['a signature that is too long', [withFunction({ signature: `g(${'a'.repeat(300)})` })], 'functions[0].signature must be a function signature'],
    ['a signature that is not text', [withFunction({ signature: ['give()'] })], 'functions[0].signature must be a function signature'],
    ['a shape that is not text', [withFunction({ shape: 7 })], 'functions[0].shape must be a string'],
    ['arguments that are not a list', [withFunction({ args: 'name' })], 'functions[0].args must be an array'],
    ['an argument that is not an object', [withFunction({ args: ['name'] })], 'functions[0].args[0] must be an object'],
    ['an argument with no part', [withFunction({ args: [{ as: 'label-bytes32' }] })], 'functions[0].args[0].role must be a string'],
    ['a name with no way to read it', [withFunction({ args: [{ role: 'name' }] })], 'functions[0].args[0].as must be a string'],
    ['a value with no way to read it', [withFunction({ args: [{ role: 'value' }] })], 'functions[0].args[0].as must be a string'],
    ['a way to read an argument that has none', [withFunction({ args: [{ role: 'key', as: 'text' }] })], 'functions[0].args[0].as only goes with the parts "name" and "value"'],
    ['more arguments than a function can have', [withFunction({ args: Array.from({ length: 9 }, () => ({ role: 'key' })) })], 'functions[0].args has 9 entries'],
    ['a read that is not an object', [withFunction({ now: 'holderOf' })], 'functions[0].now must be an object'],
    ['a read with no signature', [withFunction({ now: { args: ['name'], returns: 'address' } })], 'functions[0].now.signature must be a function signature'],
    ['a read with arguments that are not a list', [withFunction({ now: { signature: 'a(bytes32)', args: 'name', returns: 'address' } })], 'functions[0].now.args must be an array'],
    ['a read argument that is not text', [withFunction({ now: { signature: 'a(bytes32)', args: [1], returns: 'address' } })], 'functions[0].now.args[0] must be a string'],
    ['a read that returns nothing', [withFunction({ now: { signature: 'a(bytes32)', args: ['name'] } })], 'functions[0].now.returns must be a string']
  ])('refuses %s', (_label, contracts, reason) => {
    expect(rejection([resolverWith(contracts)])).toContain(reason)
  })

  it.each([
    ['a member of a contract this build lacks', [{ ...CONTRACT, proxy: true }]],
    ['a member of an implementation this build lacks', [{ ...CONTRACT, implementation: { ...PROXIED.implementation, kind: 'beacon' } }]],
    ['a member of a function this build lacks', [withFunction({ gas: 1 })]],
    ['a member of an argument this build lacks', [withFunction({ args: [{ role: 'key', max: 8 }] })]],
    ['a member of a read this build lacks', [withFunction({ now: { signature: 'a(bytes32)', args: ['name'], returns: 'address', block: 'latest' } })]],
    ['a shape this build lacks', [withFunction({ shape: 'burn-name' })]],
    ['a part this build lacks', [withFunction({ args: [{ role: 'deadline' }] })]],
    ['a way to read a name this build lacks', [withFunction({ args: [{ role: 'name', as: 'namehash' }] })]],
    ['a way to read a value this build lacks', [withFunction({ args: [{ role: 'value', as: 'bytes' }] })]],
    ['a read argument this build lacks', [withFunction({ now: { signature: 'a(bytes32)', args: ['block'], returns: 'address' } })]],
    ['an answer a read cannot be read as', [withFunction({ now: { signature: 'a(bytes32)', args: ['name'], returns: 'uint256' } })]]
  ])('skips the entry, and loads the rest, for %s', (_label, contracts) => {
    const result = read([resolverWith(contracts), SAMPLES.dashboard])
    expect(result.integrations).toEqual([SAMPLES.dashboard])
    expect(result.ignored).toHaveLength(1)
    expect(result.ignored[0]).toMatch(/^integrations\[0\]\.contracts\[0\].*: skipped$/)
  })

  it('drops a declaration it refuses from a manifest an earlier build pinned, rather than the manifest', () => {
    const pinned = parseManifest(manifestWith({ integrations: [resolverWith([{ ...CONTRACT, address: 'nope' }]), SAMPLES.dashboard] }), { pinned: true })
    if (!pinned.ok) throw new Error(pinned.reason)
    expect(pinned.manifest.integrations).toEqual([SAMPLES.dashboard])
    expect(pinned.ignoredIntegrations).toEqual([expect.stringContaining('integrations[0].contracts[0].address must be 0x and 40 lower-case hexadecimal digits')])
  })
})

