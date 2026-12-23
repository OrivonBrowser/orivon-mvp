// The members a Crypto declaration adds beside its codes, `page`, `assets` and `sends`: read and kept as written, and refused or skipped by the rule of the rest of the manifest.

import { describe, expect, it } from 'vitest'
import type { CoinAsset, CryptoIntegration, PageDoor, SignedSend } from '../../../contracts/index.js'
import { parseManifest } from '../manifest.js'

const DOOR: PageDoor = {
  name: 'ethereum', title: 'Orivon', methods: ['request', 'nip44.encrypt'], constants: { isConnected: true }, events: ['accountsChanged'], failure: 'json-rpc',
  announce: { event: 'eip6963:announceProvider', asks: 'eip6963:requestProvider', rdns: 'eth.orivon' },
  asks: ['eth_requestAccounts'], declined: { code: 4001, message: 'The request was declined' }, absent: { code: 'absent', message: 'No account' }
}
const ASSET: CoinAsset = { code: 'ETH_0_1', asset: 'USDC@sepolia', title: 'USD Coin', decimals: 6, test: true, coinType: 60 }
const CRYPTO: CryptoIntegration = { type: 'crypto', id: 'coin', name: 'Coin', codes: ['ETH_0_1'], page: [DOOR], assets: [ASSET] }

const SEND: SignedSend = { code: 'ETH_0_1', node: 'SEPOLIA_NET_0_1', fn: 'sendRawTransaction', takes: 'bytes', assets: ['USDC@sepolia'] }

const parse = (entry: unknown): ReturnType<typeof parseManifest> => parseManifest(JSON.stringify({
  orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: {}, integrations: [entry]
}))
const read = (entry: unknown): { entry: unknown, ignored: readonly string[] } => {
  const result = parse(entry)
  if (!result.ok) throw new Error(result.reason)
  return { entry: result.manifest.integrations?.[0], ignored: result.ignoredIntegrations }
}
const door = (over: object): unknown => ({ ...CRYPTO, page: [{ ...DOOR, ...over }] })
const asset = (over: object): unknown => ({ ...CRYPTO, assets: [{ ...ASSET, ...over }] })

describe('manifest.integrations: a Crypto names its doors and its assets', () => {
  it('keeps a door whose requests need no Account, and refuses one that says it any other way', () => {
    expect(read(door({ accountless: true })).entry).toMatchObject({ page: [{ accountless: true }] })
    expect(parse(door({ accountless: false })).ok).toBe(false)
  })

  it('keeps both as written, and a declaration without them reads as before', () => {
    expect(read(CRYPTO)).toEqual({ entry: CRYPTO, ignored: [] })
    const { page, assets, ...plain } = CRYPTO
    expect(read(plain).entry).toEqual(plain)
    expect(read(door({ name: 'OrivonProviders.BitcoinProvider', announce: { list: 'bitcoin_providers' } })).ignored).toEqual([])
  })

  it.each([
    ['a door name that reaches a prototype', door({ name: '__proto__' })],
    ['a method that reaches a prototype', door({ methods: ['a.constructor'] })],
    ['a method of three parts', door({ methods: ['a.b.c'] })],
    ['a name with a quote', door({ name: 'ethereum";alert(1)' })],
    ['a method that is also an object', door({ methods: ['nip44', 'nip44.encrypt'] })],
    ['a method a door with events is given', door({ methods: ['on'] })],
    ['a constant that is also a method', door({ constants: { request: 1 } })],
    ['a constant that is an object', door({ constants: { a: {} } })],
    ['no method', door({ methods: [] })],
    ['33 methods', door({ methods: Array.from({ length: 33 }, (_, at) => `m${String(at)}`) })],
    ['another way to fail', door({ failure: 'silent' })],
    ['a code that is a fraction', door({ declined: { code: 1.5, message: 'no' } })],
    ['an rdns that is one word', door({ announce: { event: 'a', asks: 'b', rdns: 'orivon' } })],
    ['five doors', { ...CRYPTO, page: ['a', 'b', 'c', 'd', 'e'].map((name) => ({ ...DOOR, name })) }],
    ['the same door twice', { ...CRYPTO, page: [DOOR, DOOR] }],
    ['a symbol with a space', asset({ asset: 'US DC' })],
    ['decimals that are not whole', asset({ decimals: 1.5 })],
    ['test that is false', asset({ test: false })],
    ['a code that is no code', asset({ code: 'ETH' })],
    ['the same asset twice', { ...CRYPTO, assets: [ASSET, ASSET] }],
    ['65 assets', { ...CRYPTO, assets: Array.from({ length: 65 }, (_, at) => ({ ...ASSET, asset: `A${String(at)}` })) }]
  ])('refuses %s', (_label, entry) => {
    expect(parse(entry).ok).toBe(false)
  })

  it('skips the entry whose door or asset has a member this build does not have', () => {
    for (const entry of [door({ script: 'door.js' }), asset({ price: 1 })]) {
      const result = read(entry)
      expect(result.entry).toBeUndefined()
      expect(result.ignored).toHaveLength(1)
    }
  })
})

describe('manifest.integrations: a Crypto names where its signed transactions go', () => {
  const sends = (...over: object[]): unknown => ({ ...CRYPTO, sends: over.map((each) => ({ ...SEND, ...each })) })
  const { assets: _named, ...REST } = SEND

  it('keeps the entries as written, and the codes of a door', () => {
    for (const declaration of [sends({}), { ...CRYPTO, sends: [REST, SEND] }, sends({ takes: 'hex' }), sends({ takes: '0x-hex' }), door({ codes: ['ETH_NET_0_1', 'ETH_NET_0_1_READONLY'] })]) {
      expect(read(declaration)).toEqual({ entry: declaration, ignored: [] })
    }
  })

  it.each([
    ['a coin the declaration does not answer', sends({ code: 'BTC_0_1' })],
    ['nodes that are no code', sends({ node: 'https://node.example' })],
    ['a function that is no name', sends({ fn: 'a.b' })],
    ['no form of the bytes', sends({ takes: undefined })],
    ['another form of the bytes', sends({ takes: 'base64' })],
    ['an asset the declaration does not list', sends({ assets: ['USDC'] })],
    ['an empty list of assets', sends({ assets: [] })],
    ['the same asset twice', sends({}, { node: 'ETH_NET_0_1' })],
    ['two ways for the payments no entry names', { ...CRYPTO, sends: [REST, { ...REST, node: 'ETH_NET_0_1' }] }],
    ['no entry', sends()],
    ['nine entries', sends(...Array.from({ length: 9 }, () => ({})))],
    ['a door code that is none', door({ codes: ['nodes'] })],
    ['a door code twice', door({ codes: ['ETH_NET_0_1', 'ETH_NET_0_1'] })],
    ['nine door codes', door({ codes: Array.from({ length: 9 }, (_, at) => `NET${String(at)}_0_1`) })]
  ])('refuses %s', (_what, declaration) => {
    expect(parse(declaration).ok).toBe(false)
  })

  it('skips the entry whose way out has a member this build does not have', () => {
    expect(read(sends({ relay: 'https://x.example' })).entry).toBeUndefined()
  })
})
