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
const CRYPTO: CryptoIntegration = { type: 'crypto', id: 'coin', name: 'Orivon Coin', codes: ['ETH_0_1'], page: [DOOR], assets: [ASSET] }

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
    expect(read(door({ name: 'OrivonProviders.BitcoinProvider', announce: undefined })).ignored).toEqual([])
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
    ['a title that is another name than the Crypto\'s', door({ title: 'MetaMask' })],
    ['a title that is part of a word of the Crypto\'s name', door({ title: 'Oriv' })],
    ['17 methods', door({ methods: Array.from({ length: 17 }, (_, at) => `m${String(at)}`) })],
    ['another way to fail', door({ failure: 'silent' })],
    ['a code that is a fraction', door({ declined: { code: 1.5, message: 'no' } })],
    ['an rdns that is one word', door({ announce: { event: 'a', asks: 'b', rdns: 'orivon' } })],
    ['five doors', { ...CRYPTO, page: ['A', 'B', 'C', 'D', 'E'].map((name) => ({ ...DOOR, name: `CoinProviders.${name}` })) }],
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

  describe('what a door answers a site that holds nothing', () => {
    const read = { code: 'ETH_NET_0_1_READONLY', fn: 'chainId', as: '0x-hex' }
    const error = { code: 4902, message: 'Another chain.' }
    const quiet = {
      answers: { a: { value: [], told: { accounts: [] } }, b: { error }, f: { value: null, disconnects: true }, c: { read, told: 'chain' }, d: { read, named: 'chainId', value: null, error }, 'e.f': {} },
      unknown: error, malformed: error, left: { events: [{ name: 'accountsChanged', value: [] }], told: { accounts: [] } }
    }

    it('is kept as written', () => {
      expect(parse(door({ quiet }))).toMatchObject({ ok: true, ignoredIntegrations: [], manifest: { integrations: [{ page: [{ quiet }] }] } })
    })

    it.each([
      ['an answer to a request that asks', { answers: { eth_requestAccounts: { value: [] } } }],
      ['65 answers', { answers: Object.fromEntries(Array.from({ length: 65 }, (_, at) => [`r${String(at)}`, {}])) }],
      ['a request that reaches a prototype', { answers: { constructor: {} } }],
      ['a value that reaches a prototype', { answers: { a: { value: { constructor: 1 } } } }],
      ['a value too long to be one', { answers: { a: { value: 'x'.repeat(5_000) } } }],
      ['an error that disconnects', { answers: { a: { error, disconnects: true } } }],
      ['a value and an error', { answers: { a: { value: 1, error } } }],
      ['a read written another way', { answers: { a: { read: { ...read, as: 'bytes' } } } }],
      ['a read with a value and no name', { answers: { a: { read, value: 1 } } }],
      ['a named number with no error', { answers: { a: { read, named: 'chainId', value: null } } }],
      ['an event the door has not', { left: { events: [{ name: 'other', value: 1 }], told: {} } }],
      ['more than 16,384 characters of it', { answers: Object.fromEntries(Array.from({ length: 5 }, (_, at) => [`r${String(at)}`, { value: 'x'.repeat(4_000) }])) }],
      ['words that are not there', { malformed: { code: 1 } }]
    ])('is refused with %s', (_label, given) => {
      expect(parse(door({ quiet: given })).ok).toBe(false)
    })
  })

  describe('the names of a page\'s window a door may take', () => {
    const named = (codes: readonly string[], name: string, over: object = {}): unknown => ({ ...CRYPTO, codes, assets: undefined, page: [{ ...DOOR, name, ...over }] })

    it.each([
      [['ETH_0_1'], 'ethereum'],
      [['NOSTR_0_1'], 'nostr'],
      [['BTC_0_1'], 'webln'],
      [['ETH_0_1', 'NOSTR_0_1'], 'nostr'],
      [['BTC_0_1'], 'OrivonProviders.BitcoinProvider'],
      [['SOL_0_1'], 'CoinProviders.SolanaProvider']
    ])('a Crypto of %j may be found under %s', (codes, name) => {
      expect(read(named(codes, name)).ignored).toEqual([])
    })

    it.each([
      ['a name the pages of the web use for something else', ['NOSTR_0_1'], 'dataLayer'],
      ['a name that breaks the scripts that look for it', ['NOSTR_0_1'], 'exports'],
      ['the name of another coin', ['NOSTR_0_1'], 'ethereum'],
      ['a member of an object that is no list of providers', ['NOSTR_0_1'], 'dataLayer.push'],
      ['a member of a bare Providers', ['NOSTR_0_1'], 'Providers.Coin'],
      ['a one-word name, of a coin with no file', ['SOL_0_1'], 'solana']
    ])('refuses %s', (_label, codes, name) => {
      expect(parse(named(codes, name)).ok).toBe(false)
    })

    it('adds an entry to no list but the coin\'s own, and dispatches no event but an announcement and hears none but its question', () => {
      const announced = (codes: readonly string[], announce: object): boolean => parse(named(codes, 'CoinProviders.Coin', { announce })).ok
      expect(announced(['BTC_0_1'], { list: 'btc_providers' })).toBe(true)
      for (const list of ['module', 'dataLayer', 'btc_providers']) expect(announced(['NOSTR_0_1'], { list }), list).toBe(false)
      const rdns = 'eth.orivon'
      expect(announced(['ETH_0_1'], { event: 'eip6963:announceProvider', asks: 'eip6963:requestProvider', rdns })).toBe(true)
      for (const [event, asks] of [['message', 'load'], ['eip6963:announceProvider', 'click'], ['eip6963:requestProvider', 'eip6963:requestProvider'], ['a:announceProvider', 'b:requestProvider']]) {
        expect(announced(['ETH_0_1'], { event, asks, rdns }), `${String(event)} ${String(asks)}`).toBe(false)
      }
    })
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

describe('the members of a door a page of an older kind reads', () => {
  const values = { chainId: { read: 'eth_chainId', event: 'accountsChanged' }, account: { read: 'eth_accounts', first: true } }
  const connection = { says: 'isConnected', value: 'chainId', up: 'accountsChanged', down: 'accountsChanged' }
  const older = { enable: 'eth_requestAccounts', send: true, now: { eth_accounts: { list: 'account' }, x: { answer: true, sends: true } }, resolves: { '_metamask.isUnlocked': true } }
  const whole = { methods: ['request'], constants: undefined, failure: 'throws', values, connection, older, initialized: true }

  it('are kept as written', () => {
    expect(read(door(whole))).toMatchObject({ ignored: [], entry: { page: [{ values, connection, older, initialized: true }] } })
  })

  it.each([
    ['a value that reaches a prototype', { values: { constructor: { read: 'a' } } }],
    ['a value read by a request that asks', { values: { a: { read: 'eth_requestAccounts' } }, connection: undefined, older: undefined }],
    ['a value of an event the door lacks', { values: { a: { read: 'a', event: 'other' } }, connection: undefined, older: undefined }],
    ['a connection to a value there is none of', { connection: { ...connection, value: 'other' } }],
    ['a list of a value that is no list', { older: { send: true, now: { a: { list: 'chainId' } } } }],
    ['an answer at once without send', { older: { now: older.now } }],
    ['two members of one name', { older: { ...older, resolves: { send: true } } }],
    ['a door without request', { methods: ['other'] }],
    ['a value named like an emitter member', { values: { ...values, once: { read: 'a' } } }],
    ['initialized that is false', { initialized: false }]
  ])('refuses %s', (_label, over) => {
    expect(parse(door({ ...whole, ...over })).ok).toBe(false)
  })
})
