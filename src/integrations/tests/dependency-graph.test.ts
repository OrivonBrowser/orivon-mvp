import { describe, expect, it } from 'vitest'
import type { Integration } from '../../contracts/index.js'
import { satisfiesCode } from '../../broker/policy/standard-code.js'
import { COIN_CODES } from '../../standards/coins/index.js'
import { OFFICIAL_MODULES } from '../../standards/official/index.js'
import { ACCOUNT_CODE, ADDRESS_LIST_CODE, CRYPTO_RULES_CODE, DATA_GATHERING_CODE, FACILITATOR_CODE, INSTALLABLE_CRYPTO_CODES, LINK_PAYMENT_CODE, LISTABLE_CODES, NAMES_CODE, WEB3_SCORE_CODE, declarationNode, entryProvides, entryUses, findCycle, graphNodesOf, hostCodesOf, isWalletDeclaration, providesOf, usesOf } from '../dependency-graph.js'
import type { GraphNode } from '../dependency-graph.js'
import type { IntegrationEntry } from '../registry-model.js'
import { addressListDeclaration, builtIn, cryptoDeclaration, installed, installedId, nodeDeclaration, seeded } from './fixtures.js'

const SHA = 'c'.repeat(64)
const node = (id: string, provides: string[], uses: string[]): GraphNode => ({ id, provides, uses })
const withUses = (declaration: Integration, uses: Array<{ code: string, optional?: boolean }>): Integration =>
  ({ ...declaration, uses: uses.map((use) => ({ ...use, why: 'Needed.' })) }) as Integration

describe('the coins an installed Crypto may answer', () => {
  it('are the coins with a coin file, for a Crypto and for an Address list alike', () => {
    expect(INSTALLABLE_CRYPTO_CODES).toEqual(COIN_CODES)
    expect(LISTABLE_CODES).toEqual(COIN_CODES)
  })

  it('are asked through CRYPTO_RULES_0_2', () => {
    expect(CRYPTO_RULES_CODE).toBe('CRYPTO_RULES_0_2')
    expect(hostCodesOf(cryptoDeclaration('c', ['BTC_0_1']))).toEqual(['CRYPTO_RULES_0_2'])
  })
})

describe('what the wallet asks of a Crypto and an Address list', () => {
  it('asks a Crypto or an Address list for the coins the build runs through the one code of its interface', () => {
    expect(isWalletDeclaration(cryptoDeclaration('c', ['NOSTR_0_1', 'ETH_0_1']))).toBe(true)
    expect(hostCodesOf(cryptoDeclaration('c', ['NOSTR_0_1']))).toEqual([CRYPTO_RULES_CODE])
    expect(isWalletDeclaration(addressListDeclaration('l', ['BTC_0_1']))).toBe(true)
    expect(hostCodesOf(addressListDeclaration('l', ['BTC_0_1']))).toEqual([ADDRESS_LIST_CODE])
  })

  it('leaves a Crypto for any other coin, one that lists none, and every other type to the codes they answer', () => {
    expect(isWalletDeclaration(cryptoDeclaration('c', ['NOSTR_0_1', 'XMR_0_1']))).toBe(false)
    expect(isWalletDeclaration(cryptoDeclaration('c', ['XMR_0_1']))).toBe(false)
    expect(isWalletDeclaration(cryptoDeclaration('c', ['BTC_0_1']))).toBe(true)
    expect(isWalletDeclaration(cryptoDeclaration('c', []))).toBe(false)
    expect(hostCodesOf(cryptoDeclaration('c', ['XMR_0_1']))).toEqual(['XMR_0_1'])
    expect(hostCodesOf(nodeDeclaration('n', ['BTC_NET_0_1']))).toEqual(['BTC_NET_0_1'])
    expect(isWalletDeclaration(nodeDeclaration('n', ['NOSTR_0_1']))).toBe(false)
  })
})

describe('providesOf', () => {
  it('has a link scheme answer the payment-link code only when it opens payments', () => {
    const scheme = { type: 'link-scheme', id: 'links', name: 'Links', schemes: ['magnet'] } as const
    expect(providesOf(scheme)).toEqual([])
    expect(providesOf({ ...scheme, opens: 'payment', entry: 'index.html' })).toEqual([LINK_PAYMENT_CODE])
  })

  it('gives the codes a network node or a crypto integration lists', () => {
    expect(providesOf(nodeDeclaration('n', ['BTC_NET_0_1', 'BTC_PRICE_0_1']))).toEqual(['BTC_NET_0_1', 'BTC_PRICE_0_1'])
    expect(providesOf(cryptoDeclaration('c', ['XMR_0_1']))).toEqual(['XMR_0_1'])
  })

  it('gives a resolver the names code and a score provider the score code', () => {
    expect(providesOf({ type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.sol'] })).toEqual([NAMES_CODE])
    expect(providesOf({ type: 'web3-score', id: 's', name: 'S', address: 'ipfs://bafy' })).toEqual([WEB3_SCORE_CODE])
  })

  it('gives a resolver the names codes it lists, and NAMES_0_1 when it lists none', () => {
    const resolver = { type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.sol'] } as const
    expect(providesOf(resolver)).toEqual([NAMES_CODE])
    expect(providesOf({ ...resolver, codes: ['NAMES_0_3'] })).toEqual(['NAMES_0_3'])
    expect(providesOf({ ...resolver, codes: ['NAMES_0_2'] })).toEqual(['NAMES_0_2'])
    expect(providesOf({ ...resolver, codes: ['NAMES_0_1', 'NAMES_0_2', 'NAMES_0_3'] })).toEqual([NAMES_CODE, 'NAMES_0_2', 'NAMES_0_3'])
    expect(providesOf({ ...resolver, codes: ['NAMES_0_1', 'NAMES_0_3'] })).toEqual([NAMES_CODE, 'NAMES_0_3'])
  })

  it('makes an installed resolver that lists NAMES_0_2 provide it, as the built-in ENS resolver does, and one that lists nothing provide NAMES_0_1', () => {
    const resolver = { type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.sol'] } as const
    const providedBy = (declaration: Integration): readonly string[] => entryProvides(seeded(installed(declaration, '.sol')).find((entry) => !entry.builtIn) as IntegrationEntry)
    expect(providedBy({ ...resolver, codes: ['NAMES_0_2'] })).toEqual(['NAMES_0_2'])
    expect(providedBy(resolver)).toEqual([NAMES_CODE])
    expect(hostCodesOf({ ...resolver, codes: ['NAMES_0_2'] })).toEqual(['NAMES_0_2'])
  })

  it('holds a row that provides NAMES_0_3 to a use of that code and of no other names code, since a code of major 0 serves its own minor alone', () => {
    const resolver = { type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.sol'], codes: ['NAMES_0_3'] } as const
    const [provided] = providesOf(resolver)
    expect(satisfiesCode(provided as string, 'NAMES_0_3')).toBe(true)
    for (const other of ['NAMES_0_1', 'NAMES_0_2']) expect(satisfiesCode(provided as string, other), other).toBe(false)
    expect(satisfiesCode(NAMES_CODE, 'NAMES_0_3')).toBe(false)
  })

  it('gives a resolver that lists the payment code that code beside the lookup code, in the order written', () => {
    const resolver = { type: 'name-resolution', id: 'alt', name: 'Alt', namespaces: ['.alt'] } as const
    expect(providesOf({ ...resolver, codes: ['NAMES_0_1', 'NAMES_PAY_0_1'] })).toEqual([NAMES_CODE, 'NAMES_PAY_0_1'])
    expect(providesOf({ ...resolver, codes: ['NAMES_PAY_0_1', 'NAMES_0_2'] })).toEqual(['NAMES_PAY_0_1', 'NAMES_0_2'])
    const providedBy = (declaration: Integration): readonly string[] => entryProvides(seeded(installed(declaration, '.alt')).find((entry) => !entry.builtIn) as IntegrationEntry)
    expect(providedBy({ ...resolver, codes: ['NAMES_0_1', 'NAMES_PAY_0_1'] })).toEqual([NAMES_CODE, 'NAMES_PAY_0_1'])
    expect(hostCodesOf({ ...resolver, codes: ['NAMES_0_1', 'NAMES_PAY_0_1'] })).toEqual([NAMES_CODE, 'NAMES_PAY_0_1'])
  })

  it('holds a row that provides NAMES_PAY_0_1 to a use of that code and of no names code that looks a name up, and the lookup codes to no use of it', () => {
    const [, provided] = providesOf({ type: 'name-resolution', id: 'alt', name: 'Alt', namespaces: ['.alt'], codes: ['NAMES_0_1', 'NAMES_PAY_0_1'] })
    expect(satisfiesCode(provided as string, 'NAMES_PAY_0_1')).toBe(true)
    for (const other of ['NAMES_0_1', 'NAMES_0_2', 'NAMES_0_3']) expect(satisfiesCode(provided as string, other), other).toBe(false)
    for (const lookup of [NAMES_CODE, 'NAMES_0_2', 'NAMES_0_3']) expect(satisfiesCode(lookup, 'NAMES_PAY_0_1'), lookup).toBe(false)
  })

  it('gives a data gatherer that runs code the code of the gather group, and one that asks a server or runs nothing none', () => {
    const gatherer = { type: 'data-gathering', id: 'arw', name: 'Arweave', records: ['arw'] } as const
    expect(providesOf({ ...gatherer, entry: 'source.html' })).toEqual([DATA_GATHERING_CODE])
    expect(providesOf({ ...gatherer, hosting: 'component', module: 'source.wasm', hash: SHA })).toEqual([DATA_GATHERING_CODE])
    expect(providesOf({ ...gatherer, entry: 'source.html', endpoint: 'https://source.example' })).toEqual([])
    expect(providesOf({ ...gatherer, hosting: 'data' })).toEqual([])
    expect(providesOf(gatherer)).toEqual([])
  })

  it('names the code of the one official module of each of those three kinds', () => {
    const codeOf = (kind: string): string[] => OFFICIAL_MODULES.filter((module) => module.kind === kind).map((module) => module.code)
    // NAMES_0_2 adds a function the browser's own resolver answers, NAMES_0_3 the address records a resolver may answer, NAMES_PAY_0_1 the account a name is paid to and NAMES_OWNER_0_1 the account that controls it; an installed resolver provides the lookup code.
    expect(codeOf('name-resolution')).toEqual([NAMES_CODE, 'NAMES_0_2', 'NAMES_0_3', 'NAMES_PAY_0_1', 'NAMES_OWNER_0_1'])
    expect(codeOf('web3-score')).toEqual([WEB3_SCORE_CODE])
    expect(codeOf('account')).toEqual([ACCOUNT_CODE])
  })

  it('gives a payment facilitator the one code the browser\'s payments ask it through', () => {
    expect(providesOf({ type: 'payment', id: 'p', name: 'P', legs: ['swap:ETH>USDC'] })).toEqual([FACILITATOR_CODE])
  })

  it('gives an Account the one code the wallet asks it through, whatever it declares', () => {
    expect(providesOf({ type: 'account', id: 'l', name: 'L', descriptors: [] })).toEqual([ACCOUNT_CODE])
  })

  it('gives an address list, a standard, a data gatherer and every other type no code', () => {
    const none: Integration[] = [
      addressListDeclaration('a', ['BTC_0_1']),
      { type: 'standard', id: 't', name: 'T', code: 'TRADE_0_1@bisq.eth', module: 't.json', hash: SHA },
      { type: 'data-gathering', id: 'arw', name: 'Arweave', records: ['arw'] },
      { type: 'tunnel', id: 'r', name: 'R', kinds: ['tcp'] },
      { type: 'extension', id: 'e', name: 'E', crx: 'e.crx', hash: SHA },
      { type: 'library', id: 'lib', name: 'Lib', library: 'lib.a@1.0.0', module: 'a.wasm', hash: SHA },
      { type: 'catalogue', id: 'c', name: 'C', feed: 'https://feed.example/a.json' },
      { type: 'dashboard', id: 'd', name: 'D' },
      { type: 'search', id: 's', name: 'S', url: 'https://s.example/?q=%s' },
      { type: 'link-scheme', id: 'm', name: 'M', schemes: ['magnet'] }
    ]
    for (const declaration of none) expect(providesOf(declaration), declaration.type).toEqual([])
  })
})

describe('usesOf', () => {
  it('keeps each use\'s code and whether the integration can do without it', () => {
    const declaration = withUses(nodeDeclaration('n', ['IPFS_0_1']), [{ code: 'ETH_NET_0_1_READONLY' }, { code: 'NAMES_0_1', optional: true }])
    expect(usesOf(declaration)).toEqual([{ code: 'ETH_NET_0_1_READONLY' }, { code: 'NAMES_0_1', optional: true }])
    expect(usesOf(nodeDeclaration('n', ['IPFS_0_1']))).toEqual([])
  })
})

describe('findCycle', () => {
  it('finds nothing in a graph with no cycle', () => {
    expect(findCycle([])).toBeNull()
    expect(findCycle([node('a', ['A_0_1'], ['B_0_1']), node('b', ['B_0_1'], ['C_0_1']), node('c', ['C_0_1'], [])])).toBeNull()
    expect(findCycle([node('a', ['A_0_1'], ['X_0_1']), node('b', ['B_0_1'], ['X_0_1'])])).toBeNull()
  })

  it('names the ids along a cycle, the first repeated at the end', () => {
    const cycle = findCycle([node('a', ['A_0_1'], ['B_0_1']), node('b', ['B_0_1'], ['C_0_1']), node('c', ['C_0_1'], ['A_0_1']), node('d', ['D_0_1'], ['A_0_1'])])
    expect(cycle).toEqual(expect.arrayContaining(['a', 'b', 'c']))
    expect(cycle).toHaveLength(4)
    expect(cycle?.[0]).toBe(cycle?.[3])
  })

  it('finds a node that uses a code it provides itself', () => {
    expect(findCycle([node('a', ['A_0_1'], ['A_0_1'])])).toEqual(['a', 'a'])
  })

  it('serves a use by the version rules of a code: a profile is served by its bare code, and not the other way', () => {
    expect(findCycle([node('a', ['ETH_NET_0_1'], ['NAMES_0_1']), node('b', ['NAMES_0_1'], ['ETH_NET_0_1_READONLY'])])).not.toBeNull()
    expect(findCycle([node('a', ['ETH_NET_0_1_READONLY'], ['NAMES_0_1']), node('b', ['NAMES_0_1'], ['ETH_NET_0_1'])])).toBeNull()
    expect(findCycle([node('a', ['ETH_NET_0_2'], ['NAMES_0_1']), node('b', ['NAMES_0_1'], ['ETH_NET_0_1'])])).toBeNull()
  })
})

describe('the nodes of the registry', () => {
  it('count a built-in\'s own lists, a use the integration can do without, and the pinned declaration of an installed row', () => {
    const entries = seeded(
      builtIn('ens', 'name-resolution', '.eth', { provides: [NAMES_CODE], uses: [{ code: 'ETH_NET_0_1_READONLY' }] }),
      builtIn('helios', 'network-node', 'ETH_NET_0_1_READONLY', { provides: ['ETH_NET_0_1_READONLY'] }),
      installed(withUses(nodeDeclaration('drpc', ['ETH_NET_0_1_READONLY']), [{ code: 'NAMES_0_1', optional: true }]), 'ETH_NET_0_1_READONLY')
    )
    expect(graphNodesOf(entries)).toEqual([
      { id: 'builtin:ens', provides: [NAMES_CODE], uses: ['ETH_NET_0_1_READONLY'] },
      { id: 'builtin:helios', provides: ['ETH_NET_0_1_READONLY'], uses: [] },
      { id: installedId('drpc'), provides: ['ETH_NET_0_1_READONLY'], uses: [NAMES_CODE] }
    ])
  })

  it('make a cycle through a built-in: a node installed that calls the resolver, which calls the node', () => {
    const entries = seeded(builtIn('ens', 'name-resolution', '.eth', { provides: [NAMES_CODE], uses: [{ code: 'ETH_NET_0_1_READONLY' }] }))
    const candidate = declarationNode(installedId('drpc'), withUses(nodeDeclaration('drpc', ['ETH_NET_0_1_READONLY']), [{ code: NAMES_CODE }]))
    expect(findCycle(graphNodesOf(entries))).toBeNull()
    expect(findCycle([...graphNodesOf(entries), candidate])).toEqual(['builtin:ens', installedId('drpc'), 'builtin:ens'])
  })

  it('make one node of an integration installed under two keys', () => {
    const declaration = nodeDeclaration('both', ['BTC_NET_0_1', 'ETH_NET_0_1'])
    const entries = seeded(installed(declaration, 'BTC_NET_0_1'), installed(declaration, 'ETH_NET_0_1'))
    expect(graphNodesOf(entries)).toHaveLength(1)
  })

  it('read the declaration of an installed row and not a list on the row', () => {
    const [row] = seeded(installed(nodeDeclaration('n', ['IPFS_0_1']), 'IPFS_0_1'))
    const tampered = { ...row!, provides: ['TAMPERED_0_1'], uses: [{ code: 'TAMPERED_0_1' }] }
    expect(entryProvides(tampered)).toEqual(['IPFS_0_1'])
    expect(entryUses(tampered)).toEqual([])
  })

  it('do not count an address list as the provider of a crypto code', () => {
    const list = addressListDeclaration('vanity', ['BTC_0_1'])
    const caller = withUses(nodeDeclaration('price', ['BTC_PRICE_0_1']), [{ code: 'BTC_0_1' }])
    const asksNode = withUses(list, [{ code: 'BTC_PRICE_0_1' }])
    const nodes = [declarationNode('list', asksNode), declarationNode('price', caller)]
    expect(findCycle(nodes)).toBeNull()
    expect(findCycle([...nodes, declarationNode('crypto', cryptoDeclaration('btc', ['BTC_0_1']))])).toBeNull()
  })
})
