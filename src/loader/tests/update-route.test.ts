// The facts an update carries about the integrations a site declares: what is new, what asks for more,
// and what differs at all (`integrationsChangedBetween`), and that `load()` hands them to the result.

import { describe, expect, it } from 'vitest'
import type { Integration, Manifest } from '../../contracts/index.js'
import { createLoader } from '../index.js'
import type { LoadContext, LoadResult } from '../index.js'
import { integrationWideningFrom, integrationsChangedBetween, newCalls } from '../update-route.js'
import { MANIFEST_URL, ORIGIN, PUBLIC_RESOLVER, manifestJson, memoryStorage, stubFetch, utf8 } from './test-helpers.js'

const NO_GRANTS: LoadContext = { grantedPatterns: {}, versionFloor: '0.0.0', acknowledgedRollbackVersion: undefined }

const node: Integration = { type: 'network-node', id: 'node', name: 'Node', codes: ['BTC_NET_0_1'], uses: [{ code: 'BTC_0_1', optional: true, why: 'Sign.' }] }
const dashboard: Integration = { type: 'dashboard', id: 'home', name: 'Home' }

function manifestWith (integrations?: readonly Integration[]): Manifest {
  return { orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: {}, ...(integrations === undefined ? {} : { integrations }) }
}

describe('integrationsChangedBetween', () => {
  it.each([
    ['nothing declared either time', undefined, undefined],
    ['the same declaration', [node], [node]],
    ['a declaration written with its keys in another order', [node], [{ uses: node.uses, codes: ['BTC_NET_0_1'], name: 'Node', id: 'node', type: 'network-node' } as Integration]],
    ['an integration taken away', [node, dashboard], [node]]
  ])('reports nothing for %s', (_label, before, after) => {
    expect(integrationsChangedBetween(manifestWith(before), manifestWith(after))).toBeUndefined()
  })

  it('names an integration under a new id as added, whether or not the site declared any before', () => {
    expect(integrationsChangedBetween(manifestWith(), manifestWith([node]))).toEqual({ added: [{ id: 'node', type: 'network-node' }], widened: [], hashChanged: [] })
    expect(integrationsChangedBetween(manifestWith([node]), manifestWith([node, dashboard]))?.added).toEqual([{ id: 'home', type: 'dashboard' }])
  })

  it('names background execution newly asked for', () => {
    const facts = integrationsChangedBetween(manifestWith([node]), manifestWith([{ ...node, background: true }]))
    expect(facts).toEqual({ added: [], widened: [{ id: 'node', background: true }], hashChanged: ['node'] })
  })

  it('names a code newly used, and an optional one made mandatory', () => {
    const more: Integration = { ...node, uses: [{ code: 'BTC_0_1', why: 'Sign.' }, { code: 'XMR_0_1', optional: true, why: 'Pay.' }] }
    expect(integrationsChangedBetween(manifestWith([node]), manifestWith([more]))?.widened).toEqual([{ id: 'node', uses: ['BTC_0_1', 'XMR_0_1'] }])
  })

  it('does not count a code made optional or dropped as asking for more, but still reports the hash', () => {
    const less: Integration = { ...node, uses: [{ code: 'BTC_0_1', optional: true, why: 'Another reason.' }] }
    expect(integrationsChangedBetween(manifestWith([node]), manifestWith([less]))).toEqual({ added: [], widened: [], hashChanged: ['node'] })
  })

  it('names an integration whose type changed under the same id as added and as a hash change', () => {
    const turned: Integration = { type: 'dashboard', id: 'node', name: 'Node' }
    expect(integrationsChangedBetween(manifestWith([node]), manifestWith([turned]))).toEqual({ added: [{ id: 'node', type: 'dashboard' }], widened: [], hashChanged: ['node'] })
  })

  it('names a device filter an account newly lists', () => {
    const account: Integration = { type: 'account', id: 'ledger', name: 'Ledger', descriptors: [{ algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/{*}'], held: 'device' }, context: { maxPayloadSize: 4096 } }], capabilities: { devices: { hid: [{ vendorId: 0x2c97 }] } } }
    const more: Integration = { ...account, capabilities: { devices: { hid: [{ vendorId: 0x2c97 }, { vendorId: 0x1209 }] } } }
    expect(integrationsChangedBetween(manifestWith([account]), manifestWith([more]))?.widened).toEqual([{ id: 'ledger', capabilities: ['devices.hid'] }])
    expect(integrationsChangedBetween(manifestWith([more]), manifestWith([account]))?.widened).toEqual([])
  })

  it('names the camera an account newly declares, and does not count one it stops declaring', () => {
    const account: Integration = { type: 'account', id: 'signer', name: 'Signer', descriptors: [{ algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/{*}'], held: 'here' }, context: { maxPayloadSize: 4096 } }] }
    const withCamera: Integration = { ...account, capabilities: { media: { camera: true } } }
    expect(integrationsChangedBetween(manifestWith([account]), manifestWith([withCamera]))?.widened).toEqual([{ id: 'signer', capabilities: ['media.camera'] }])
    expect(integrationsChangedBetween(manifestWith([withCamera]), manifestWith([account]))).toEqual({ added: [], widened: [], hashChanged: ['signer'] })
    expect(integrationsChangedBetween(manifestWith([withCamera]), manifestWith([{ ...withCamera, name: 'Signer app' }]))?.widened).toEqual([])
  })

  it('names the camera beside a device filter when an update adds both', () => {
    const account: Integration = { type: 'account', id: 'signer', name: 'Signer', descriptors: [{ algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/{*}'], held: 'device' }, context: { maxPayloadSize: 4096 } }] }
    const both: Integration = { ...account, capabilities: { media: { camera: true }, devices: { hid: [{ vendorId: 0x2c97 }] } } }
    expect(integrationsChangedBetween(manifestWith([account]), manifestWith([both]))?.widened).toEqual([{ id: 'signer', capabilities: expect.arrayContaining(['devices.hid', 'media.camera']) }])
  })

  it('names another hosting', () => {
    const facts = integrationsChangedBetween(manifestWith([node]), manifestWith([{ ...node, hosting: 'data' }]))
    expect(facts?.widened).toEqual([{ id: 'node', hosting: true }])
  })

  it('reports a changed declaration that widens nothing as a hash change alone', () => {
    const facts = integrationsChangedBetween(manifestWith([node]), manifestWith([{ ...node, name: 'Bitcoin node' }]))
    expect(facts).toEqual({ added: [], widened: [], hashChanged: ['node'] })
  })
})

describe('integrationWideningFrom: one declaration, measured against the one the person installed', () => {
  const installed: Integration = { type: 'network-node', id: 'node', name: 'Node', codes: ['IPFS_0_1'], uses: [{ code: 'IPFS_0_1', why: 'Pin.' }] }
  const asked: Integration = { ...installed, background: true, uses: [{ code: 'IPFS_0_1', why: 'Pin.' }, { code: 'ETH_0_1', why: 'Pay.' }] }

  it('lists what the offered declaration asks for beyond the installed one, however many versions of the site went by', () => {
    expect(integrationWideningFrom(installed, asked)).toEqual({ id: 'node', background: true, uses: ['ETH_0_1'] })
  })

  it('still lists it after the site moved to the wider version and a later one only renamed the entry', () => {
    const renamed: Integration = { ...asked, name: 'Renamed' }
    expect(integrationsChangedBetween(manifestWith([asked]), manifestWith([renamed]))?.widened).toEqual([])
    expect(integrationWideningFrom(installed, renamed)).toEqual({ id: 'node', background: true, uses: ['ETH_0_1'] })
  })

  it('names an entry the offered manifest dropped or turned into another type', () => {
    expect(integrationWideningFrom(installed, undefined)).toBe('removed')
    expect(integrationWideningFrom(installed, { type: 'dashboard', id: 'node', name: 'Node' })).toBe('type-changed')
  })

  it('answers null for the same declaration, a reordered one and one that only narrows or renames', () => {
    expect(integrationWideningFrom(installed, installed)).toBeNull()
    expect(integrationWideningFrom(installed, { uses: installed.uses, codes: ['IPFS_0_1'], name: 'Node', id: 'node', type: 'network-node' } as Integration)).toBeNull()
    expect(integrationWideningFrom(asked, installed)).toBeNull()
    expect(integrationWideningFrom(installed, { ...installed, name: 'Renamed' })).toBeNull()
  })
})

describe('a standard whose definition changed under the same code', () => {
  const sha = 'a'.repeat(64)
  const redefined = 'b'.repeat(64)
  const standard: Integration = { type: 'standard', id: 'trade', name: 'Trade', code: 'MYCOIN_0_1@x.eth', module: 'mycoin.json', hash: sha }
  const widenedOf = (before: Integration, after: Integration) => integrationsChangedBetween(manifestWith([before]), manifestWith([after]))?.widened

  it('is a widening the person is asked about, because a grant on its groups takes on the new meaning', () => {
    expect(integrationWideningFrom(standard, { ...standard, hash: redefined })).toEqual({ id: 'trade', definition: true })
  })

  it('is one however the module path moved, and in either direction', () => {
    expect(integrationWideningFrom(standard, { ...standard, module: 'v2/mycoin.json', hash: redefined })).toEqual({ id: 'trade', definition: true })
    expect(integrationWideningFrom({ ...standard, hash: redefined }, standard)).toEqual({ id: 'trade', definition: true })
  })

  it('is carried by the facts of an update beside the hash change', () => {
    const facts = integrationsChangedBetween(manifestWith([standard]), manifestWith([{ ...standard, hash: redefined }]))
    expect(facts).toEqual({ added: [], widened: [{ id: 'trade', definition: true }], hashChanged: ['trade'] })
  })

  it('still shows against the installed declaration after the site moved on to a version that kept the new definition', () => {
    const v2: Integration = { ...standard, hash: redefined }
    expect(widenedOf(v2, { ...v2, name: 'Renamed' })).toEqual([])
    expect(integrationWideningFrom(standard, { ...v2, name: 'Renamed' })).toEqual({ id: 'trade', definition: true })
  })

  it('names the new code beside the definition when both moved', () => {
    expect(integrationWideningFrom(standard, { ...standard, code: 'MYCOIN_0_2@x.eth', hash: redefined })).toEqual({ id: 'trade', provides: ['MYCOIN_0_2@x.eth'], definition: true })
  })

  it('asks nothing for the same definition at another path, a rename, or a declaration written in another order', () => {
    expect(integrationWideningFrom(standard, { ...standard, module: 'v2/mycoin.json' })).toBeNull()
    expect(integrationWideningFrom(standard, { ...standard, name: 'Renamed' })).toBeNull()
    expect(integrationWideningFrom(standard, { hash: sha, module: 'mycoin.json', code: 'MYCOIN_0_1@x.eth', name: 'Trade', id: 'trade', type: 'standard' } as Integration)).toBeNull()
  })

  it('is not read into another type that carries a hash', () => {
    const library: Integration = { type: 'library', id: 'zk', name: 'Zk', library: 'lib.zk-groth16@1.2.0', module: 'zk.wasm', hash: sha }
    expect(integrationWideningFrom(library, { ...library, hash: redefined })).toBeNull()
  })

  it('reaches the person through load(), parsed from the manifest the site served', async () => {
    const declare = (hash: string): unknown => [{ type: 'standard', id: 'trade', name: 'Trade', code: 'MYCOIN_0_1@x.eth', module: 'mycoin.json', hash }]
    const storage = memoryStorage()
    const serve = async (hash: string): Promise<LoadResult> => {
      const routes = { [MANIFEST_URL]: { body: utf8(manifestJson({ integrations: declare(hash) })) }, [`${ORIGIN}/index.html`]: { body: utf8('<!doctype html>') } }
      return await createLoader({ fetch: stubFetch(routes), storage, now: () => 1, resolve: PUBLIC_RESOLVER }).load(ORIGIN, NO_GRANTS)
    }
    expect((await serve(sha)).outcome).toBe('installed')
    const updated = await serve(redefined)
    expect(updated.outcome).toBe('needs-reconsent')
    expect(updated.outcome === 'needs-reconsent' && updated.integrationsChanged).toEqual({ added: [], widened: [{ id: 'trade', definition: true }], hashChanged: ['trade'] })
  })
})

describe('integrationsChangedBetween: what an integration supplies and where it reaches', () => {
  const sha = 'a'.repeat(64)
  const descriptor = (over: { keyList?: string[], held?: 'here' | 'device' | 'elsewhere', transport?: string, capabilities?: string[], mode?: string, scheme?: string, chain?: string } = {}) => ({
    algorithm: { mode: over.mode ?? 'ecdsa', scheme: over.scheme ?? 'secp256k1', capabilities: over.capabilities ?? ['sign'] },
    key: { keyList: over.keyList ?? ["m/44'/60'/0'/0/{0-*}"], held: over.held ?? 'device', ...(over.transport === undefined ? {} : { transport: over.transport }) },
    context: { maxPayloadSize: 4096, ...(over.chain === undefined ? {} : { chain: over.chain }) }
  })
  const account = (...descriptors: ReturnType<typeof descriptor>[]): Integration => ({ type: 'account', id: 'ledger', name: 'Ledger', descriptors } as unknown as Integration)
  const widenedOf = (before: Integration, after: Integration) => integrationsChangedBetween(manifestWith([before]), manifestWith([after]))?.widened

  it.each([
    ['a namespace added', { type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.sol'] }, { type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.sol', '.com'] }, ['.com']],
    ['a network code added', { type: 'network-node', id: 'node', name: 'Node', codes: ['IPFS_0_1'] }, { type: 'network-node', id: 'node', name: 'Node', codes: ['IPFS_0_1', 'ETH_NET_0_1'] }, ['ETH_NET_0_1']],
    ['a crypto code added', { type: 'crypto', id: 'coin', name: 'Coin', codes: ['XMR_0_1'] }, { type: 'crypto', id: 'coin', name: 'Coin', codes: ['XMR_0_1', 'BTC_0_1'] }, ['BTC_0_1']],
    ['an address-list code added', { type: 'address-list', id: 'list', name: 'List', codes: ['BTC_0_1'] }, { type: 'address-list', id: 'list', name: 'List', codes: ['BTC_0_1', 'ETH_0_1'] }, ['ETH_0_1']],
    ['a standard whose code became another', { type: 'standard', id: 'trade', name: 'Trade', code: 'FOO_0_1@x.eth', module: 'trade.json', hash: sha }, { type: 'standard', id: 'trade', name: 'Trade', code: 'IPFS_0_1', module: 'trade.json', hash: sha }, ['IPFS_0_1']],
    ['a scheme added', { type: 'link-scheme', id: 'links', name: 'Links', schemes: ['magnet'] }, { type: 'link-scheme', id: 'links', name: 'Links', schemes: ['magnet', 'https'] }, ['https']],
    ['a protocol scheme added', { type: 'protocol', id: 'pages', name: 'Pages', schemes: ['pages'] }, { type: 'protocol', id: 'pages', name: 'Pages', schemes: ['pages', 'web3'] }, ['web3']],
    ['a tunnel kind added', { type: 'tunnel', id: 'relay', name: 'Relay', kinds: ['tcp'] }, { type: 'tunnel', id: 'relay', name: 'Relay', kinds: ['tcp', 'udp'] }, ['udp']],
    ['a payment leg added', { type: 'payment', id: 'swap', name: 'Swap', legs: ['atomic-swap:BTC>XMR'] }, { type: 'payment', id: 'swap', name: 'Swap', legs: ['atomic-swap:BTC>XMR', 'atomic-swap:XMR>BTC'] }, ['atomic-swap:XMR>BTC']],
    ['a record type added', { type: 'data-gathering', id: 'dg', name: 'Dg', records: ['arw'] }, { type: 'data-gathering', id: 'dg', name: 'Dg', records: ['arw', 'ipfs'] }, ['ipfs']],
    ['a score output added', { type: 'web3-score', id: 'scores', name: 'Scores', address: 'ipfs://bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi', outputs: ['security'] }, { type: 'web3-score', id: 'scores', name: 'Scores', address: 'ipfs://bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi', outputs: ['security', 'identity'] }, ['identity']]
  ] as [string, Integration, Integration, string[]][])('lists what it newly supplies: %s', (_label, before, after, provides) => {
    expect(widenedOf(before, after)).toEqual([{ id: before.id, provides }])
  })

  it('reads an omitted outputs as every output, in both directions', () => {
    const base = { type: 'web3-score', id: 'scores', name: 'Scores', address: 'ipfs://bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi' }
    const some = { ...base, outputs: ['security'] } as Integration
    const all = base as Integration
    expect(widenedOf(some, all)).toEqual([{ id: 'scores', provides: ['every output'] }])
    expect(widenedOf(all, some)).toEqual([])
    expect(widenedOf(all, { ...base, outputs: ['security', 'identity'] } as Integration)).toEqual([])
  })

  it.each([
    ['a namespace dropped', { type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.sol', '.com'] }, { type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.sol'] }],
    ['a protocol scheme dropped', { type: 'protocol', id: 'pages', name: 'Pages', schemes: ['pages', 'web3'] }, { type: 'protocol', id: 'pages', name: 'Pages', schemes: ['pages'] }],
    ['a protocol that now follows names, and one whose loading words changed', { type: 'protocol', id: 'pages', name: 'Pages', schemes: ['pages'], loadingScreen: { title: 'Loading' } }, { type: 'protocol', id: 'pages', name: 'Pages', schemes: ['pages'], followsNames: true, loadingScreen: { title: 'Opening' } }],
    ['the namespaces reordered', { type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.sol', '.com'] }, { type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.com', '.sol'] }],
    ['a network code dropped', { type: 'network-node', id: 'node', name: 'Node', codes: ['IPFS_0_1', 'ETH_NET_0_1'] }, { type: 'network-node', id: 'node', name: 'Node', codes: ['IPFS_0_1'] }]
  ] as [string, Integration, Integration][])('lists nothing supplied for %s', (_label, before, after) => {
    expect(widenedOf(before, after)).toEqual([])
  })

  const dg: Integration = { type: 'data-gathering', id: 'dg', name: 'Dg', records: ['arw'], endpoint: 'https://a.example/' }
  const search: Integration = { type: 'search', id: 'engine', name: 'Engine', url: 'https://a.example/?q=%s', suggest: 'https://a.example/s?q=' }
  const score: Integration = { type: 'web3-score', id: 'scores', name: 'Scores', address: 'ipfs://bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi' }
  const feed: Integration = { type: 'catalogue', id: 'feed', name: 'Feed', feed: 'https://a.example/list.json' }

  it.each([
    ['an endpoint moved', dg, { ...dg, endpoint: 'https://b.example/' }],
    ['an endpoint newly named', { ...dg, endpoint: undefined } as unknown as Integration, dg],
    ['a search url moved', search, { ...search, url: 'https://b.example/?q=%s' }],
    ['a suggest url moved', search, { ...search, suggest: 'https://b.example/s?q=' }],
    ['a score address moved', score, { ...score, address: 'ipfs://bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy' }],
    ['a feed moved', feed, { ...feed, feed: 'https://b.example/list.json' }]
  ] as [string, Integration, Integration][])('flags a reach that changed: %s', (_label, before, after) => {
    expect(widenedOf(before, after)).toEqual([{ id: before.id, reach: true }])
  })

  it('does not flag an endpoint or a suggest url taken away', () => {
    expect(widenedOf(dg, { type: 'data-gathering', id: 'dg', name: 'Dg', records: ['arw'] })).toEqual([])
    expect(widenedOf(search, { type: 'search', id: 'engine', name: 'Engine', url: 'https://a.example/?q=%s' })).toEqual([])
  })

  it.each([
    ['a key path added', account(descriptor()), account(descriptor({ keyList: ["m/44'/60'/0'/0/{0-*}", "m/44'/0'/0'"] }))],
    ['a key held somewhere else', account(descriptor()), account(descriptor({ held: 'here' }))],
    ['a transport named', account(descriptor({ held: 'elsewhere', transport: 'USB_0_1' })), account(descriptor({ held: 'elsewhere', transport: 'BLE_0_1' }))],
    ['a capability added', account(descriptor()), account(descriptor({ capabilities: ['sign', 'export'] }))],
    ['an algorithm scheme changed', account(descriptor()), account(descriptor({ mode: 'eddsa', scheme: 'ed25519' }))],
    ['a chain changed', account(descriptor({ chain: 'ethereum' })), account(descriptor({ chain: 'polygon' }))],
    ['a descriptor added whose keys no old descriptor had', account(descriptor()), account(descriptor(), descriptor({ keyList: ["m/84'/0'/0'"] }))],
    ['two descriptors merged into one that can do both', account(descriptor({ keyList: ['a'], capabilities: ['sign'] }), descriptor({ keyList: ['b'], capabilities: ['export'] })), account(descriptor({ keyList: ['a', 'b'], capabilities: ['sign', 'export'] }))]
  ] as [string, Integration, Integration][])('flags account keys: %s', (_label, before, after) => {
    expect(widenedOf(before, after)).toEqual([{ id: 'ledger', keys: true }])
  })

  it('does not flag account keys that were reordered, narrowed or only described differently', () => {
    const two = account(descriptor({ keyList: ['a'] }), descriptor({ keyList: ['b'], capabilities: ['export'] }))
    expect(widenedOf(two, account(descriptor({ keyList: ['b'], capabilities: ['export'] }), descriptor({ keyList: ['a'] })))).toEqual([])
    expect(widenedOf(account(descriptor({ capabilities: ['sign', 'export'] })), account(descriptor()))).toEqual([])
    expect(widenedOf(two, account(descriptor({ keyList: ['a'] })))).toEqual([])
  })

  it('flags a panel added or changed and not one taken away', () => {
    const plain: Integration = { type: 'dashboard', id: 'home', name: 'Home' }
    expect(widenedOf(plain, { ...plain, panel: 'panel.html' })).toEqual([{ id: 'home', panel: true }])
    expect(widenedOf({ ...plain, panel: 'panel.html' }, { ...plain, panel: 'other.html' })).toEqual([{ id: 'home', panel: true }])
    expect(widenedOf({ ...plain, panel: 'panel.html' }, plain)).toEqual([])
  })
})

describe('integrationsChangedBetween: hosting is compared as it takes effect', () => {
  const data: Integration = { type: 'data-gathering', id: 'dg', name: 'Dg', records: ['arw'], endpoint: 'https://e.example/' }
  const widenedOf = (before: Integration, after: Integration) => integrationsChangedBetween(manifestWith([before]), manifestWith([after]))?.widened

  it('flags a data-only integration that starts running a page without naming a hosting', () => {
    expect(widenedOf(data, { ...data, entry: 'g.html' })).toEqual([{ id: 'dg', hosting: true }])
  })

  it('flags a hosting made explicit when it changes what runs', () => {
    expect(widenedOf(data, { ...data, hosting: 'page', entry: 'g.html' })).toEqual([{ id: 'dg', hosting: true }])
  })

  it('does not flag a default written out, or an explicit default left out', () => {
    expect(widenedOf(node, { ...node, hosting: 'page' })).toEqual([])
    expect(widenedOf({ ...node, hosting: 'page' }, node)).toEqual([])
    expect(widenedOf(data, { ...data, hosting: 'data' })).toEqual([])
  })
})

describe('load() hands an update the integration facts', () => {
  const declared = [{ type: 'dashboard', id: 'home', name: 'Home' }]
  const widened = [{ type: 'dashboard', id: 'home', name: 'Home', background: true }]

  async function load (storage: ReturnType<typeof memoryStorage>, integrations: unknown, page = '<!doctype html>'): Promise<LoadResult> {
    const routes = { [MANIFEST_URL]: { body: utf8(manifestJson({ integrations })) }, [`${ORIGIN}/index.html`]: { body: utf8(page) } }
    return await createLoader({ fetch: stubFetch(routes), storage, now: () => 1, resolve: PUBLIC_RESOLVER }).load(ORIGIN, NO_GRANTS)
  }

  it('carries none on a first install or on an unchanged re-install', async () => {
    const storage = memoryStorage()
    const first = await load(storage, declared)
    expect(first.outcome).toBe('installed')
    expect('integrationsChanged' in first).toBe(false)
    const again = await load(storage, declared)
    expect(again.outcome).toBe('installed')
    expect('integrationsChanged' in again).toBe(false)
  })

  it('carries them on an update that changed only the declaration, which is a changed bundle and so asks again', async () => {
    const storage = memoryStorage()
    await load(storage, declared)
    const updated = await load(storage, widened)
    expect(updated.outcome).toBe('needs-reconsent')
    expect(updated.outcome === 'needs-reconsent' && updated.integrationsChanged).toEqual({ added: [], widened: [{ id: 'home', background: true }], hashChanged: ['home'] })
  })

  it('carries them when the page changed too', async () => {
    const storage = memoryStorage()
    await load(storage, declared)
    const updated = await load(storage, widened, '<!doctype html><!-- changed -->')
    expect(updated.outcome).toBe('needs-reconsent')
    expect(updated.outcome === 'needs-reconsent' && updated.integrationsChanged?.hashChanged).toEqual(['home'])
  })
})

describe('integrationWideningFrom: capabilities and gateways', () => {
  const with_ = (capabilities: Integration['capabilities']): Integration => ({ type: 'dashboard', id: 'home', name: 'Home', ...(capabilities === undefined ? {} : { capabilities }) })
  const resolver = (gateways: readonly { host: string, namespace: string }[] | undefined): Integration => ({ type: 'name-resolution', id: 'names', name: 'Names', namespaces: ['.test'], entry: 'r.html', ...(gateways === undefined ? {} : { gateways }) }) as Integration

  it('lists the kinds that reach further than the accepted declaration, and nothing for a narrower or equal one', () => {
    const accepted = with_({ net: { tcp: { connect: ['a.example:443'] } } })
    expect(integrationWideningFrom(accepted, with_({ net: { tcp: { connect: ['a.example:443', 'b.example:443'] } }, secrets: {} }))).toEqual({ id: 'home', capabilities: ['tcp.connect', 'secrets'] })
    expect(integrationWideningFrom(accepted, with_({ net: { tcp: { connect: ['a.example:443'] } } }))).toBeNull()
    expect(integrationWideningFrom(with_({ net: { tcp: { connect: ['a.example:443', 'b.example:443'] } } }), accepted)).toBeNull()
  })

  it('lists no host for a protocol integration: its link hosts open nothing and are never asked about', () => {
    const protocol = (gateways: readonly { host: string, namespace: string }[] | undefined): Integration => ({ type: 'protocol', id: 'pages', name: 'Pages', schemes: ['pages'], ...(gateways === undefined ? {} : { gateways }) }) as Integration
    expect(integrationWideningFrom(protocol(undefined), protocol([{ host: 'one.example', namespace: 'pages:' }]))).toBeNull()
    expect(integrationWideningFrom(protocol([{ host: 'one.example', namespace: 'pages:' }]), protocol([{ host: 'one.example', namespace: 'pages:' }, { host: 'two.example', namespace: 'pages:' }]))).toBeNull()
  })

  it('lists a gateway host the accepted declaration did not list for that namespace, and nothing for the same hosts, fewer, or a rename', () => {
    const accepted = resolver([{ host: 'one.example', namespace: '.test' }, { host: 'two.example', namespace: '.test' }])
    expect(integrationWideningFrom(accepted, resolver([{ host: 'one.example', namespace: '.test' }, { host: 'three.example', namespace: '.test' }]))).toEqual({ id: 'names', gateways: ['three.example'] })
    expect(integrationWideningFrom(accepted, resolver([{ host: 'one.example', namespace: '.other' }]))).toEqual({ id: 'names', gateways: ['one.example'] })
    expect(integrationWideningFrom(accepted, resolver([{ host: 'one.example', namespace: '.test' }]))).toBeNull()
    expect(integrationWideningFrom(resolver(undefined), resolver([{ host: 'one.example', namespace: '.test' }]))).toEqual({ id: 'names', gateways: ['one.example'] })
  })
})

describe('integrationWideningFrom: the way a name resolver says its names are written', () => {
  type Form = { namespace: string, sign: string, places: string[] }
  const resolver = (writtenAs: Form[] | undefined): Integration => ({ type: 'name-resolution', id: 'names', name: 'Names', namespaces: ['.test', '.other'], entry: 'r.html', ...(writtenAs === undefined ? {} : { writtenAs }) }) as Integration
  const form: Form = { namespace: '.test', sign: '@', places: ['between', 'before'] }

  it('lists what an added form looks like', () => {
    expect(integrationWideningFrom(resolver(undefined), resolver([form]))).toEqual({ id: 'names', writtenAs: ['name@place', '@place'] })
  })

  it.each([
    ['another sign', { ...form, sign: '!' }, ['name!place', '!place']],
    ['another namespace', { ...form, namespace: '.other' }, ['name@place', '@place']],
    ['a place more', { ...form, places: ['between', 'before'] }, undefined],
    ['the same places in another order', { ...form, places: ['before', 'between'] }, undefined],
    ['a place less', { ...form, places: ['between'] }, ['name@place']],
    ['another place', { ...form, places: ['between', 'after'] }, ['name@place', 'place@']]
  ])('judges %s', (_name, next, written) => {
    expect(integrationWideningFrom(resolver([form]), resolver([next]))).toEqual(written === undefined ? null : { id: 'names', writtenAs: written })
  })

  it('asks nothing when the forms are taken away', () => {
    expect(integrationWideningFrom(resolver([form]), resolver(undefined))).toBeNull()
  })
})

describe('an Address list and the way it runs', () => {
  const page: Integration = { type: 'address-list', id: 'mine', name: 'Mine', entry: 'list.html', codes: ['ETH_0_1'] }
  const data: Integration = { type: 'address-list', id: 'mine', name: 'Mine', hosting: 'data', codes: ['ETH_0_1'], paths: [{ code: 'ETH_0_1', pathTemplate: 'm/44\'/60\'/0\'/0/{i}' }] }

  it('asks for nothing more when it moves to data, which runs no code', () => {
    expect(integrationWideningFrom(page, data)).toBeNull()
  })

  it('asks when it moves from data to code that runs', () => {
    expect(integrationWideningFrom(data, page)).toEqual({ id: 'mine', hosting: true })
  })

  it('still asks for a coin it newly supplies in the same move', () => {
    expect(integrationWideningFrom(page, { ...data, codes: ['ETH_0_1', 'BTC_0_1'] })).toEqual({ id: 'mine', provides: ['BTC_0_1'] })
  })
})

describe('an integration that moves between a page and a Worker', () => {
  const page: Integration = { type: 'name-resolution', id: 'names', name: 'Names', namespaces: ['.eth'], entry: 'names.html' }
  const worker: Integration = { ...page, hosting: 'worker', entry: 'names.js' }

  it('asks for nothing more when a page becomes a Worker, which can do less', () => {
    expect(integrationWideningFrom(page, worker)).toBeNull()
  })

  it('asks when a Worker becomes a page or a component', () => {
    expect(integrationWideningFrom(worker, page)).toEqual({ id: 'names', hosting: true })
    expect(integrationWideningFrom(worker, { ...page, hosting: 'component', module: 'names.wasm', hash: 'a'.repeat(64) })).toEqual({ id: 'names', hosting: true })
  })

  it('still asks for what it newly uses in the same move', () => {
    expect(integrationWideningFrom(page, { ...worker, uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'Reads names.' }] })).toMatchObject({ id: 'names', uses: ['ETH_NET_0_1_READONLY'] })
  })
})

describe('integrationWideningFrom: every part of a declaration that lets it do more', () => {
  const resolver: Integration = { type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.sol'] }
  const links: Integration = { type: 'link-scheme', id: 'links', name: 'Links', schemes: ['magnet'] }
  const pages: Integration = { type: 'protocol', id: 'web', name: 'Web', schemes: ['web3'], followsNames: true }
  const row = { record: 'ipfs', note: 'Reads it.' }
  const widened = (before: Integration, after: object) => integrationWideningFrom(before, { ...before, ...after } as Integration)

  it('counts a names code a resolver newly answers, reading a list left out as NAMES_0_1', () => {
    expect(widened(resolver, { codes: ['NAMES_0_1', 'NAMES_PAY_0_1'] })).toEqual({ id: 'sol', provides: ['NAMES_PAY_0_1'] })
    expect(widened(resolver, { codes: ['NAMES_0_1'] })).toBeNull()
  })

  it('counts a link scheme that newly opens payments', () => {
    expect(widened(links, { opens: 'payment' })).toEqual({ id: 'links', provides: ['LINK_PAYMENT_0_1'] })
  })

  it('tells a contract call newly read from one dropped, and neither asks by itself', () => {
    const call = { chainId: 1, namespace: '.sol', address: '0x1', functions: [{ signature: 'a()' }, { signature: 'b()' }] }
    const held = { ...resolver, contracts: [call] } as unknown as Integration
    expect(newCalls(resolver, held)).toBe(true)
    expect(newCalls(held, { ...held, contracts: [{ ...call, functions: [{ signature: 'a()' }] }] } as unknown as Integration)).toBe(false)
    expect(integrationWideningFrom(resolver, held)).toBeNull()
  })

  it('counts what gives a protocol a new say in how sites load', () => {
    expect(widened(pages, { loadRows: [row] })).toEqual({ id: 'web', loading: ['rows'] })
    expect(widened(pages, { identity: 'ipfs' })).toEqual({ id: 'web', loading: ['identity'] })
    expect(widened(pages, { readsEndpoints: ['ipfs'] })).toEqual({ id: 'web', loading: ['endpoints'] })
    expect(widened(pages, { followsNames: undefined })).toEqual({ id: 'web', loading: ['names'] })
    expect(widened({ ...pages, loadRows: [row] } as unknown as Integration, { loadRows: [{ ...row, note: 'Reads it anew.' }] })).toBeNull()
  })
})

describe('a server newly named beside a wildcard', () => {
  const holder = (connect: string[]): Integration => ({ type: 'network-node', id: 'node', name: 'Node', codes: ['IPFS_0_1'], capabilities: { net: { https: { connect } } } }) as Integration

  it('is asked about: a system proxy is given that name, which the wildcard alone never is', () => {
    expect(integrationWideningFrom(holder(['*:443']), holder(['*:443', 'api.example.com:443']))).toEqual({ id: 'node', capabilities: ['https.connect'] })
  })

  it('is not asked about again, nor is dropping one, narrowing its port set or naming an address', () => {
    expect(integrationWideningFrom(holder(['*:443', 'api.example.com:443']), holder(['*:443', 'api.example.com:443']))).toBeNull()
    expect(integrationWideningFrom(holder(['*:443', 'api.example.com:443']), holder(['*:443']))).toBeNull()
    expect(integrationWideningFrom(holder(['*:443', 'api.example.com:*']), holder(['*:443', 'api.example.com:443']))).toBeNull()
    expect(integrationWideningFrom(holder(['*:443']), holder(['*:443', '93.184.216.34:443']))).toBeNull()
  })
})
