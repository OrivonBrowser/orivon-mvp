import { describe, expect, it, vi } from 'vitest'
import { eitherWords, listWords, NO_WORDS, ProfileState, profileWordsOf } from '../settings/profile-words.js'
import type { OrivonInternal } from '../shared/bridge.js'
import type { IntegrationRow, Snapshot } from '../integrations/types.js'

// The words Settings uses for the services a profile holds are read from its rows, so a profile that holds other rows reads other words. The rows here are fixtures
// that name no service Orivon ships, but for the three codes a connected site is given addresses for (`WALLET_CONNECT_CODES`), whose rows carry made-up names.

const row = (id: string, type: string, name: string, key: string, extra: Partial<IntegrationRow> = {}): IntegrationRow => ({
  id, key, type: type as IntegrationRow['type'], name, builtIn: false, state: 'on', order: 0, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra
})
const snapshot = (rows: readonly IntegrationRow[]): Snapshot => ({ rows, groups: [], gaps: [] })

const LOAD = [
  row('builtin:load-owner', 'data-gathering', 'Site Owner Default', 'contenthash', { builtIn: true, order: 1 }),
  row('https://alpha.example#alpha', 'data-gathering', "Alpha's node", 'alpha', { order: 2 }),
  row('https://beta.example#beta', 'data-gathering', 'Beta reader', 'beta', { order: 3, state: 'ask' }),
  row('https://alpha.example#gate', 'data-gathering', 'Alpha gateways', 'alpha', { order: 4, state: 'off' }),
  row('builtin:load-https', 'data-gathering', 'HTTPS', 'https', { builtIn: true, order: 5 }),
  row('builtin:load-http', 'data-gathering', 'HTTP', 'http', { builtIn: true, order: 6, state: 'off' })
]

describe('the words of a profile', () => {
  it('are none for a profile that holds no row', () => {
    expect(profileWordsOf(snapshot([]))).toEqual({ ...NO_WORDS, names: {} })
  })

  it('give the names of the rows of each type, in the registry\'s order and each once, leaving out the rows that are no integration of their own', () => {
    const words = profileWordsOf(snapshot([
      row('a', 'network-node', 'First node', 'N_0_1'),
      row('b', 'network-node', 'Second node', 'N_0_1'),
      row('c', 'network-node', 'First node', 'M_0_1'),
      row('d', 'name-resolution', 'Orivon', '.alpha', { engine: true }),
      row('e', 'name-resolution', 'Found', '.found', { found: { carrier: { kind: 'proxy' } } as never }),
      row('f', 'name-resolution', 'Pending', '.pending', { pending: { held: true } as never }),
      row('g', 'tunnel', 'A tunnel', 'tunnel')
    ]))
    expect(words.names).toEqual({ 'network-node': ['First node', 'Second node'], tunnel: ['A tunnel'] })
  })

  it('name the Crypto rows that are on and answer a code a site is connected to without asking, when an Address list derives it, so a Crypto that is no coin is not named', () => {
    const words = profileWordsOf(snapshot([
      row('c1', 'crypto', 'Coin Alpha', 'ETH_0_1'),
      row('c2', 'crypto', 'Coin Beta', 'BTC_0_1'),
      row('c3', 'crypto', 'Vault', 'VAULT_0_1'),
      row('l1', 'address-list', 'Alpha path', 'ETH_0_1'),
      row('l2', 'address-list', 'Beta path', 'BTC_0_1'),
      row('l3', 'address-list', 'Beta other path', 'BTC_0_1'),
      row('l4', 'address-list', 'Vault path', 'VAULT_0_1')
    ]))
    expect(words.coins).toEqual(['Coin Alpha', 'Coin Beta'])
  })

  it('leave out a coin that the connection does not give an address for, whatever Crypto and Address list an installed standard adds for it', () => {
    const words = profileWordsOf(snapshot([
      row('c1', 'crypto', 'Coin Alpha', 'ETH_0_1'),
      row('c2', 'crypto', 'Coin Gamma', 'GAMMA_0_1'),
      row('c3', 'crypto', 'Coin Delta', 'DELTA_0_1'),
      row('l1', 'address-list', 'Alpha path', 'ETH_0_1'),
      row('l2', 'address-list', 'Gamma path', 'GAMMA_0_1'),
      row('l3', 'address-list', 'Delta path', 'DELTA_0_1')
    ]))
    expect(words.coins).toEqual(['Coin Alpha'])
  })

  it('leave out a Crypto row, or an Address list, that is off or that Orivon turned off', () => {
    const words = profileWordsOf(snapshot([
      row('c1', 'crypto', 'Coin Alpha', 'ETH_0_1', { state: 'off' }),
      row('c2', 'crypto', 'Coin Beta', 'BTC_0_1', { turnedOff: 'It was withdrawn.' }),
      row('c3', 'crypto', 'Coin Nostr', 'NOSTR_0_1'),
      row('c4', 'crypto', 'Coin Plain', 'ETH_0_1'),
      row('l1', 'address-list', 'Alpha path', 'ETH_0_1', { state: 'off' }),
      row('l2', 'address-list', 'Beta path', 'BTC_0_1'),
      row('l3', 'address-list', 'Nostr path', 'NOSTR_0_1')
    ]))
    expect(words.coins).toEqual(['Coin Nostr'])
  })

  it('give the domains the name resolvers resolve, as written and each once, and none for the engine row, a found domain, a resolver not added or one Orivon turned off', () => {
    const words = profileWordsOf(snapshot([
      row('r7', 'name-resolution', 'Withdrawn names', '.epsilon', { turnedOff: 'It was withdrawn.' }),
      row('r1', 'name-resolution', 'Alpha names', '.alpha'),
      row('r2', 'name-resolution', 'Beta names', '.beta'),
      row('r3', 'name-resolution', 'Second beta names', '.beta'),
      row('r4', 'name-resolution', 'Every other name', '*'),
      row('r5', 'name-resolution', 'Orivon', '.gamma', { engine: true }),
      row('r6', 'name-resolution', 'Not added', '.delta', { pending: { held: false } as never })
    ]))
    expect(words.domains).toEqual(['.alpha', '.beta'])
  })

  it('give the schemes the link handlers open', () => {
    const group = { type: 'link-scheme', key: 'alpha', kind: 'additive', keepsDefault: false, heading: null, empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in' } as const
    const words = profileWordsOf({ rows: [], gaps: [], groups: [group, { ...group, key: 'beta' }, { ...group, type: 'tunnel', key: 'gamma' }] })
    expect(words.schemes).toEqual(['alpha', 'beta'])
  })

  it('give the codes the standards define', () => {
    const words = profileWordsOf(snapshot([row('s1', 'standard', 'Alpha standard', 'ALPHA_0_1', { code: 'ALPHA_0_1' }), row('s2', 'standard', 'No code', 'X')]))
    expect(words.codes).toEqual(['ALPHA_0_1'])
  })

  it('give the sources of the load order that load sites and the record types they load, the first that is on or asks leading', () => {
    const { loading } = profileWordsOf(snapshot(LOAD))
    expect(loading.names).toEqual(["Alpha's node", 'Beta reader', 'Alpha gateways', 'HTTPS', 'HTTP'])
    expect(loading.records).toEqual(['ALPHA', 'BETA', 'HTTPS'])
  })
})

describe('the phrases of a list of words', () => {
  it('join one, two and more with "and" and "or"', () => {
    expect([listWords([]), listWords(['a']), listWords(['a', 'b']), listWords(['a', 'b', 'c'])]).toEqual(['', 'a', 'a and b', 'a, b and c'])
    expect([eitherWords([]), eitherWords(['a']), eitherWords(['a', 'b']), eitherWords(['a', 'b', 'c'])]).toEqual(['', 'a', 'a or b', 'a, b or c'])
  })
})

describe('the profile as the page holds it', () => {
  function bridgeOf (lists: Array<Snapshot | 'fail' | 'not a list'>): { bridge: OrivonInternal, reads: () => number } {
    let read = 0
    const bridge = {
      request: vi.fn(async () => {
        const next = lists[Math.min(read, lists.length - 1)]
        read += 1
        if (next === 'fail') throw new Error('main said no')
        return await Promise.resolve(next === 'not a list' ? { nothing: true } : next)
      })
    } as unknown as OrivonInternal
    return { bridge, reads: () => read }
  }

  it('is read when asked, and the page is told when a word changed', async () => {
    const { bridge } = bridgeOf([snapshot([row('a', 'tunnel', 'First', 'k')]), snapshot([row('a', 'tunnel', 'Second', 'k')])])
    const changed = vi.fn()
    const state = new ProfileState(bridge, changed)
    expect(state.words).toBe(NO_WORDS)
    await state.read()
    expect(state.words.names['tunnel']).toEqual(['First'])
    expect(changed).toHaveBeenCalledTimes(1)
    await state.read()
    expect(state.words.names['tunnel']).toEqual(['Second'])
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it('does not tell the page of a read that leaves every word as it was', async () => {
    const { bridge } = bridgeOf([snapshot([row('a', 'tunnel', 'First', 'k')]), snapshot([row('a', 'tunnel', 'First', 'k', { health: { status: 'failing', reason: 'x' } as never })])])
    const changed = vi.fn()
    const state = new ProfileState(bridge, changed)
    await state.read()
    await state.read()
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('keeps the words it had when a read fails or answers with no list', async () => {
    const { bridge } = bridgeOf([snapshot([row('a', 'tunnel', 'First', 'k')]), 'fail', 'not a list'])
    const state = new ProfileState(bridge)
    await state.read()
    await state.read()
    await state.read()
    expect(state.words.names['tunnel']).toEqual(['First'])
  })

  it('folds a read asked while one runs into one more read', async () => {
    const { bridge, reads } = bridgeOf([snapshot([])])
    const state = new ProfileState(bridge)
    await Promise.all([state.read(), state.read(), state.read()])
    expect(reads()).toBe(2)
  })
})
