import { describe, expect, it } from 'vitest'
import { CLAIMED_SCHEME_NOTE, defaultHealth, expectedKeys, headingFor, pageList } from '../page-rows.js'
import type { ModuleFacts } from '../page-rows.js'
import type { IntegrationHealth } from '../../../integrations/health.js'
import { askEachTimeRow } from '../builtins/link-schemes.js'
import type { Integration } from '../../../contracts/index.js'
import { addWidget } from '../../../integrations/registry-edit.js'
import { IPFS_DECLARATION } from '../../../packages/ipfs/integration/declaration.js'
import { engineRowOf } from '../../../integrations/engine-order.js'
import { OTHER_ORIGIN, ORIGIN, builtIn, cryptoDeclaration, grantFor, installed, nodeDeclaration, resolverDeclaration, seeded } from './support.js'

const MODULES: readonly ModuleFacts[] = [
  { code: 'ETH_NET_0_1', title: 'Ethereum network', kind: 'network-node', profiles: { READONLY: ['read'] } },
  { code: 'IPFS_0_1', title: 'IPFS', kind: 'network-node' },
  { code: 'NAMES_0_1', title: 'Names', kind: 'name-resolution' },
  { code: 'INTERNAL_0_1', title: 'Inside', kind: 'network-node', browserOnly: true },
  { code: 'CORE_0_1', title: 'Core', kind: 'network-node', coreAnswered: true }
]

describe('headingFor', () => {
  it('names a code by the title of its module and keeps the code', () => {
    expect(headingFor('network-node', 'ETH_NET_0_1_READONLY', MODULES)).toBe('Ethereum network · ETH_NET_0_1_READONLY')
    expect(headingFor('network-node', 'IPFS_0_1', MODULES)).toBe('IPFS · IPFS_0_1')
  })

  it('gives a code no module defines as the code alone', () => {
    expect(headingFor('network-node', 'MYCOIN_0_1@x.eth', MODULES)).toBe('MYCOIN_0_1@x.eth')
    expect(headingFor('crypto', 'not a code', MODULES)).toBe('not a code')
  })

  it('says in words what a namespace, a record type, a scheme and a tunnel scope are', () => {
    expect(headingFor('name-resolution', '.eth', MODULES)).toBe('Names ending .eth')
    expect(headingFor('data-gathering', 'ipfs', MODULES)).toBe('Records of type ipfs')
    expect(headingFor('link-scheme', 'bitcoin', MODULES)).toBe('bitcoin: links')
    expect(headingFor('tunnel', 'browser', MODULES)).toBe('The whole browser')
    expect(headingFor('tunnel', 'https://site.example', MODULES)).toBe('Only site.example')
  })

  it('has no heading over a type with one list', () => {
    expect(headingFor('web3-score', 'web3-score', MODULES)).toBeNull()
    expect(headingFor('extension', 'extension', MODULES)).toBeNull()
  })
})

describe('expectedKeys', () => {
  it('lists the code of each module of the type and each of its profiles, and leaves out what only the browser answers', () => {
    expect(expectedKeys('network-node', MODULES)).toEqual(['ETH_NET_0_1', 'ETH_NET_0_1_READONLY', 'IPFS_0_1'])
  })

  it('lists nothing for a type whose key is not a code', () => {
    expect(expectedKeys('name-resolution', MODULES)).toEqual([])
  })

  // The browser carries no IPFS or Swarm source: the packages that serve them declare their rows, and a record type is listed from the rows the registry holds (`carried-modes.test.ts`).
  it('lists the record types a site can be loaded from for the sources of the load order the browser carries or a page can bring', () => {
    expect(expectedKeys('data-gathering', MODULES)).toEqual(['arw', 'magnet', 'https', 'http'])
  })
})

describe('pageList', () => {
  const entries = seeded(
    builtIn('ipfs-node', 'network-node', 'IPFS_0_1'),
    builtIn('ens', 'name-resolution', '.eth'),
    installed(nodeDeclaration('mynode', ['IPFS_0_1']), 'IPFS_0_1', OTHER_ORIGIN)
  )

  it('draws each row of a group in its order, with who offered it', () => {
    const { rows } = pageList(entries, MODULES)
    expect(rows.filter((row) => row.type === 'network-node').map((row) => [row.name, row.order, row.builtIn, row.site])).toEqual([
      ['IPFS-NODE', 0, true, undefined],
      ['MYNODE', 1, false, 'other.example']
    ])
  })

  describe('the group of .eth, in which Orivon\'s own ENS resolver is first by default and nothing more', () => {
    const ens = builtIn('ens', 'name-resolution', '.eth', { name: "Orivon's ENS resolver" })
    const stored = seeded(ens, engineRowOf('.eth'), installed(resolverDeclaration('a', ['.eth']), '.eth'), installed(resolverDeclaration('b', ['.eth']), '.eth'), installed(resolverDeclaration('sol', ['.sol']), '.sol'))

    it('pins no row, and draws the rows in the order the registry holds, ENS wherever the person put it', () => {
      const { groups, rows } = pageList(stored, MODULES)
      expect(groups.find((group) => group.type === 'name-resolution' && group.key === '.eth')).not.toHaveProperty('pinnedFirst')
      expect(rows.every((row) => row.note === undefined)).toBe(true)
      const lower = stored.map((entry) => entry.id === 'builtin:ens' ? { ...entry, order: 3 } : entry.key === '.eth' ? { ...entry, order: entry.order - 1 } : entry)
      expect(pageList(lower, MODULES).rows.filter((row) => row.key === '.eth').map((row) => [row.name, row.order])).toEqual([['A', 0], ['B', 1], ['Orivon', 2], ["Orivon's ENS resolver", 3]])
    })
  })

  describe('the engine row and the group of every other name', () => {
    const stored = seeded(engineRowOf('.com'), engineRowOf('*'), engineRowOf('.orv'), installed(resolverDeclaration('a', ['.orv']), '.orv'), installed(resolverDeclaration('com', ['.com']), '.com'))

    it('marks the engine row, which no integration is, and the groups whose names the internet\'s DNS answers', () => {
      const { groups, rows } = pageList(stored, MODULES)
      expect(rows.filter((row) => row.engine === true).map((row) => row.id).sort()).toEqual(['builtin:chromium', 'builtin:chromium-com', 'builtin:chromium-orv'])
      expect(rows.filter((row) => row.builtIn && row.engine !== true)).toEqual([])
      expect(groups.filter((group) => group.type === 'name-resolution').map((group) => [group.key, group.engineFirst === true]).sort()).toEqual([['*', true], ['.com', true], ['.orv', false]])
    })

    it('lists the group of * after the groups of the other namespaces, wherever the registry holds its engine row', () => {
      const first = seeded(engineRowOf('*'), builtIn('ipfs-node', 'network-node', 'IPFS_0_1'), engineRowOf('.eth'), installed(resolverDeclaration('sol', ['.sol']), '.sol'))
      const { groups } = pageList(first, MODULES)
      expect(groups.filter((group) => group.type === 'name-resolution').map((group) => group.key)).toEqual(['.eth', '.sol', '*'])
    })

    it('draws the group of * under the heading Every other name', () => {
      expect(headingFor('name-resolution', '*', MODULES)).toBe('Every other name')
      expect(headingFor('name-resolution', '.com', MODULES)).toBe('Names ending .com')
      expect(pageList(stored, MODULES).groups.find((group) => group.key === '*')).toMatchObject({ heading: 'Every other name', kind: 'ordered' })
    })

    it('puts the integration above the engine in a group of a namespace DNS does not answer, and below it in one it does', () => {
      const { rows } = pageList(stored, MODULES)
      const order = (key: string): string[] => rows.filter((row) => row.key === key).sort((a, b) => a.order - b.order).map((row) => row.name)
      expect(order('.orv')).toEqual(['A', 'Orivon'])
      expect(order('.com')).toEqual(['Orivon', 'COM'])
    })
  })

  it('lists a record type no source gathers as an empty group of the load order, and one a source gathers as held', () => {
    const gathering = seeded(
      builtIn('load-ipfs-node', 'data-gathering', 'ipfs'),
      installed({ type: 'data-gathering', id: 'swarm-reader', name: 'Swarm', records: ['bzz'], entry: 'reader.html' }, 'bzz', 'https://swarm.orivon.eth'),
      builtIn('load-https', 'data-gathering', 'https'),
      builtIn('load-http', 'data-gathering', 'http')
    )
    const { groups } = pageList(gathering, MODULES)
    const order = groups.filter((group) => group.type === 'data-gathering')
    expect(order.filter((group) => group.empty).map((group) => group.key)).toEqual(['arw', 'magnet'])
    expect(order.filter((group) => !group.empty).map((group) => group.key)).toEqual(['ipfs', 'bzz', 'https', 'http'])
  })

  it('keeps the place of a record type no source gathers out of every group, and sends it as a gap at its place in the list', () => {
    const list = seeded(
      builtIn('load-ipfs-node', 'data-gathering', 'ipfs', { position: 0 }),
      builtIn('load-https', 'data-gathering', 'https', { position: 1 }),
      builtIn('no-source-arw', 'data-gathering', 'arw', { state: 'off', placeholder: true, position: 1 }),
      builtIn('no-source-magnet', 'data-gathering', 'magnet', { state: 'off', placeholder: true })
    )
    const { rows, groups, gaps } = pageList(list, MODULES)
    expect(rows.map((row) => row.id)).toEqual(['builtin:load-ipfs-node', 'builtin:load-https'])
    expect(gaps).toEqual([{ id: 'builtin:no-source-arw', key: 'arw', order: 1 }, { id: 'builtin:no-source-magnet', key: 'magnet', order: 3 }])
    const emptied = (key: string): boolean | undefined => groups.find((group) => group.type === 'data-gathering' && group.key === key)?.empty
    expect([emptied('arw'), emptied('magnet'), emptied('ipfs'), emptied('https')]).toEqual([true, true, false, false])
    expect(groups.find((group) => group.key === 'arw')).toMatchObject({ canGoBack: false })
  })

  it('lists a code the browser knows and no row answers as an empty group', () => {
    const { groups } = pageList(entries, MODULES)
    const empty = groups.filter((group) => group.empty && group.type === 'network-node').map((group) => group.key)
    expect(empty).toEqual(['ETH_NET_0_1', 'ETH_NET_0_1_READONLY'])
    expect(groups.find((group) => group.key === 'IPFS_0_1')).toMatchObject({ empty: false, heading: 'IPFS · IPFS_0_1', kind: 'ordered' })
  })

  describe('lists the rows that serve a code, under the code', () => {
    const modules: readonly ModuleFacts[] = [
      { code: 'ETH_NET_0_1', title: 'Ethereum network', kind: 'network-node', profiles: { READONLY: ['read'] } },
      { code: 'ETH_PRICE_0_1', title: 'Ether price', kind: 'network-node' },
      { code: 'BTC_PRICE_0_1', title: 'Bitcoin price', kind: 'network-node' },
      { code: 'BTC_NET_0_1', title: 'Bitcoin network', kind: 'network-node', profiles: { READONLY: ['read'] } }
    ]
    const helios = builtIn('helios', 'network-node', 'ETH_NET_0_1_READONLY', { name: 'Helios', provides: ['ETH_NET_0_1_READONLY', 'ETH_NET_0_1'] })
    const chainlink = builtIn('chainlink', 'network-node', 'ETH_PRICE_0_1', { name: 'Chainlink prices', provides: ['ETH_PRICE_0_1', 'BTC_PRICE_0_1'], uses: [{ code: 'ETH_NET_0_1_READONLY' }] })
    const btcnode = builtIn('btcnode', 'network-node', 'BTC_NET_0_1', { name: 'Bitcoin node', provides: ['BTC_NET_0_1'] })
    const servedBy = (list: ReturnType<typeof pageList>, key: string): unknown => list.groups.find((group) => group.key === key)?.servedBy

    it('names the row stored under another key, for ETH_NET_0_1 and for BTC_PRICE_0_1, and keeps the module off the key it is stored under', () => {
      const list = pageList(seeded(helios, chainlink), modules)
      expect(list.groups.find((group) => group.key === 'ETH_NET_0_1')).toMatchObject({ empty: false, servedBy: [{ id: 'builtin:helios', key: 'ETH_NET_0_1_READONLY' }] })
      expect(list.groups.find((group) => group.key === 'BTC_PRICE_0_1')).toMatchObject({ empty: false, servedBy: [{ id: 'builtin:chainlink', key: 'ETH_PRICE_0_1' }] })
      expect(servedBy(list, 'ETH_NET_0_1_READONLY')).toEqual([])
      expect(servedBy(list, 'ETH_PRICE_0_1')).toEqual([])
      expect(list.rows.find((row) => row.id === 'builtin:chainlink')).not.toHaveProperty('note')
    })

    it('serves a read of a profile by a node of the module that states no profile, as the router does', () => {
      const list = pageList(seeded(btcnode), modules)
      expect(list.groups.find((group) => group.key === 'BTC_NET_0_1_READONLY')).toMatchObject({ empty: false, servedBy: [{ id: 'builtin:btcnode', key: 'BTC_NET_0_1' }] })
      expect(servedBy(list, 'BTC_NET_0_1')).toEqual([])
    })

    it('lists a serving row beside the rows a group has of its own, once for each integration', () => {
      const own = nodeDeclaration('mynode', ['ETH_NET_0_1'])
      const list = pageList(seeded(helios, installed(own, 'ETH_NET_0_1', OTHER_ORIGIN)), modules)
      expect(servedBy(list, 'ETH_NET_0_1')).toEqual([{ id: 'builtin:helios', key: 'ETH_NET_0_1_READONLY' }])
      expect(servedBy(list, 'ETH_NET_0_1_READONLY')).toEqual([{ id: `${OTHER_ORIGIN}#mynode`, key: 'ETH_NET_0_1' }])
    })

    it('does not list a node as serving a key it has a row of, however many keys it is stored under', () => {
      const both = nodeDeclaration('both', ['ETH_PRICE_0_1', 'BTC_PRICE_0_1'])
      const list = pageList(seeded(installed(both, 'ETH_PRICE_0_1', OTHER_ORIGIN), installed(both, 'BTC_PRICE_0_1', OTHER_ORIGIN)), modules)
      expect(servedBy(list, 'ETH_PRICE_0_1')).toEqual([])
      expect(servedBy(list, 'BTC_PRICE_0_1')).toEqual([])
    })

    it('serves nothing from a row that is off or that Orivon turned off', () => {
      const rows = seeded(helios, chainlink)
      const off = rows.map((entry) => ({ ...entry, state: 'off' as const }))
      expect(pageList(off, modules).groups.find((group) => group.key === 'BTC_PRICE_0_1')).toMatchObject({ empty: true, servedBy: [] })
      const revoked = pageList(rows, modules, defaultHealth, (entry) => entry.id === 'builtin:chainlink' ? 'It sent addresses away.' : undefined)
      expect(revoked.groups.find((group) => group.key === 'BTC_PRICE_0_1')).toMatchObject({ empty: true, servedBy: [] })
      expect(revoked.groups.find((group) => group.key === 'ETH_NET_0_1')).toMatchObject({ empty: false })
    })

    it('leaves a code nothing serves as an empty group', () => {
      const list = pageList(seeded(chainlink), modules)
      expect(list.groups.find((group) => group.key === 'BTC_NET_0_1_READONLY')).toMatchObject({ empty: true, servedBy: [] })
    })
  })

  it('words the keys of an installed Account from its descriptors, and leaves a built-in its own words', () => {
    const ledger: Integration = {
      type: 'account', id: 'ledger', name: 'Ledger',
      descriptors: [{ algorithm: { mode: 'asymmetric', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ["m/44'/60'/0'/0/{0-*}"], held: 'device' }, context: { maxPayloadSize: 1024 } }]
    }
    const rows = pageList(seeded(builtIn('mine', 'account', 'account', { note: 'Recovery phrase on this computer' }), installed(ledger, 'account')), MODULES).rows
    expect(rows.map((row) => row.note)).toEqual(['Recovery phrase on this computer', 'Hardware device'])
    expect(pageList(seeded(installed(cryptoDeclaration('coin'), 'XMR_0_1')), MODULES).rows[0]).not.toHaveProperty('note')
  })

  describe('says what each row uses', () => {
    const READ = 'ETH_NET_0_1_READONLY'
    const helios = builtIn('helios', 'network-node', READ, { name: 'Helios', provides: [READ, 'ETH_NET_0_1'] })
    const spare = builtIn('spare', 'network-node', READ, { name: 'Spare', provides: [READ] })
    const wallet: Integration = { ...cryptoDeclaration('wallet', ['XMR_0_1']), uses: [{ code: READ, why: 'reads balances' }, { code: 'BTC_NET_0_1_READONLY', optional: true, why: 'reads bitcoin' }] }
    const usesOf = (list: ReturnType<typeof pageList>, id: string): unknown => list.rows.find((row) => row.id === id)?.uses

    it('sends the declared code, whether it can be done without, and the browser-wide order as who answers, for a built-in', () => {
      const ens = builtIn('ens', 'name-resolution', '.eth', { uses: [{ code: READ }] })
      const list = pageList(seeded(helios, ens), MODULES)
      expect(usesOf(list, 'builtin:ens')).toEqual([{ code: READ, optional: false, via: { kind: 'browser' }, answered: true }])
      expect(list.rows.find((row) => row.id === 'builtin:helios')).not.toHaveProperty('uses')
    })

    it('sends a code nobody answers as unanswered, optional or not', () => {
      const list = pageList(seeded(installed(wallet, 'XMR_0_1')), MODULES)
      expect(usesOf(list, `${ORIGIN}#wallet`)).toEqual([
        { code: READ, optional: false, via: { kind: 'browser' }, answered: false },
        { code: 'BTC_NET_0_1_READONLY', optional: true, via: { kind: 'browser' }, answered: false }
      ])
    })

    it('names the integration chosen for the row alone, from the record of its grants, and the one that is no longer answering', () => {
      const rows = seeded(helios, spare, installed(wallet, 'XMR_0_1'))
      const id = `${ORIGIN}#wallet`
      const named = grantFor(wallet, ORIGIN, { providerOverrides: { [READ]: 'builtin:spare' } })
      const source: Parameters<typeof pageList>[4] = { grantOf: (row) => row.id === id ? named : undefined }
      expect(usesOf(pageList(rows, MODULES, defaultHealth, undefined, source), id)).toMatchObject([{ code: READ, via: { kind: 'integration', id: 'builtin:spare', name: 'Spare' }, answered: true }, { code: 'BTC_NET_0_1_READONLY' }])
      const off = rows.map((row) => row.id === 'builtin:spare' ? { ...row, state: 'off' as const } : row)
      expect(usesOf(pageList(off, MODULES, defaultHealth, undefined, source), id)).toMatchObject([{ code: READ, via: { kind: 'browser' }, answered: true, notAnswering: 'Spare' }, { code: 'BTC_NET_0_1_READONLY' }])
    })

    it('sends a code nothing that works answers as unanswered, with the node that is on but cannot answer left out', () => {
      const ens = builtIn('ens', 'name-resolution', '.eth', { uses: [{ code: READ }] })
      const source: Parameters<typeof pageList>[4] = { grantOf: () => undefined, browser: { serves: (row) => row.id !== 'builtin:helios' } }
      expect(usesOf(pageList(seeded(helios, ens), MODULES, defaultHealth, undefined, source), 'builtin:ens')).toEqual([{ code: READ, optional: false, via: { kind: 'browser' }, answered: false }])
    })

    it('sends a use the row does without as spared, only while another family of its uses is answered whole', () => {
      const pay = builtIn('pay', 'payment', 'payment', { uses: [{ code: READ, family: 'ethereum' }, { code: 'BTC_NET_0_1_READONLY', family: 'bitcoin' }] })
      expect(usesOf(pageList(seeded(helios, pay), MODULES), 'builtin:pay')).toEqual([
        { code: READ, optional: false, via: { kind: 'browser' }, answered: true },
        { code: 'BTC_NET_0_1_READONLY', optional: false, via: { kind: 'browser' }, answered: false, spared: true }
      ])
      expect(usesOf(pageList(seeded(pay), MODULES), 'builtin:pay')).toEqual([
        { code: READ, optional: false, via: { kind: 'browser' }, answered: false },
        { code: 'BTC_NET_0_1_READONLY', optional: false, via: { kind: 'browser' }, answered: false }
      ])
    })
  })

  it('sends the mark of a built-in row, and none for an installed one', () => {
    const rows = pageList(seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1_READONLY', { icon: 'helios' }), builtIn('plain', 'network-node', 'IPFS_0_1'), installed(nodeDeclaration('drpc', ['ETH_NET_0_1_READONLY']), 'ETH_NET_0_1_READONLY')), MODULES).rows
    expect(rows.map((row) => row.icon)).toEqual(['helios', undefined, undefined])
    expect(rows[1]).not.toHaveProperty('icon')
  })

  it('sends what a search row is to the address bar, on a row of the search type alone', () => {
    const web3 = builtIn('search-web3-x', 'search', 'search', { hosted: { origin: 'https://search.orivon.invalid', declaration: { type: 'search', id: 'x', name: 'X', url: 'ipfs://x.eth/?q=%s', mode: 'web3' }, declarationHash: 'a'.repeat(64) } })
    // The address is sent once the address bar can open its scheme, which a row of the package that serves it claims; with no row claiming it none is sent.
    const rows = pageList(seeded(web3, builtIn('plain', 'network-node', 'IPFS_0_1'), installed(IPFS_DECLARATION, 'ipfs')), MODULES).rows
    expect(rows.find((row) => row.type === 'search')?.search).toEqual({ mode: 'web3', engine: 'builtin:search-web3-x', address: 'ipfs://x.eth/?q=%s' })
    expect(rows.find((row) => row.type === 'network-node')).not.toHaveProperty('search')
    expect(pageList(seeded(web3), MODULES).rows.find((row) => row.type === 'search')?.search).toEqual({ mode: 'web3', engine: 'builtin:search-web3-x' })
  })

  it('does not send a mark an installed row somehow holds', () => {
    const smuggled = seeded(installed(cryptoDeclaration('coin'), 'XMR_0_1')).map((entry) => ({ ...entry, icon: 'helios' }))
    expect(smuggled).toHaveLength(1)
    expect(pageList(smuggled, MODULES).rows[0]).not.toHaveProperty('icon')
  })

  it('offers the way back only when the group is not at the built-in already', () => {
    const before = pageList(entries, MODULES).groups.find((group) => group.key === 'IPFS_0_1')
    expect(before?.canGoBack).toBe(false)
    const turnedOff = entries.map((entry) => entry.builtIn && entry.key === 'IPFS_0_1' ? { ...entry, state: 'off' as const } : entry)
    expect(pageList(turnedOff, MODULES).groups.find((group) => group.key === 'IPFS_0_1')).toMatchObject({ canGoBack: true, backWords: 'Back to built-in' })
  })

  it('reads the way back of a link scheme with no built-in as asking each time, and of an additive type as none', () => {
    const scheme = seeded(installed({ type: 'link-scheme', id: 'mail', name: 'Mail', schemes: ['mailto'] }, 'mailto', OTHER_ORIGIN))
    const group = pageList(scheme, MODULES).groups.find((each) => each.key === 'mailto')
    expect(group).toMatchObject({ canGoBack: true, backWords: 'Ask each time', kind: 'exclusive' })
    const additive = seeded(builtIn('shield', 'extension', 'extension'))
    expect(pageList(additive, MODULES).groups.find((each) => each.type === 'extension')?.canGoBack).toBe(false)
  })

  it('reads the way back of a link scheme as asking each time when that row is its first built-in, and as the built-in when an app of the browser\'s own comes first', () => {
    const asking = seeded(askEachTimeRow('mailto'), installed({ type: 'link-scheme', id: 'mail', name: 'Mail', schemes: ['mailto'] }, 'mailto', OTHER_ORIGIN))
    const chosen = asking.map((entry) => entry.builtIn ? { ...entry, state: 'idle' as const } : { ...entry, state: 'on' as const })
    expect(pageList(chosen, MODULES).groups.find((each) => each.key === 'mailto')).toMatchObject({ canGoBack: true, backWords: 'Ask each time' })
    const own = seeded(builtIn('torrents', 'link-scheme', 'magnet'), askEachTimeRow('magnet'), installed({ type: 'link-scheme', id: 'seedbox', name: 'Seedbox', schemes: ['magnet'] }, 'magnet', OTHER_ORIGIN))
    const seedbox = own.map((entry) => entry.builtIn ? { ...entry, state: 'idle' as const } : { ...entry, state: 'on' as const })
    expect(pageList(seedbox, MODULES).groups.find((each) => each.key === 'magnet')).toMatchObject({ canGoBack: true, backWords: 'Back to built-in' })
  })

  it('says a link scheme opens in the browser while a protocol that is on serves it, and only then', () => {
    const protocol: Integration = { type: 'protocol', id: 'fix', name: 'Fix Net', schemes: ['fixproto'], entry: 'p.html' }
    const links = installed({ type: 'link-scheme', id: 'app', name: 'App', schemes: ['fixproto', 'otherproto'] }, 'fixproto', OTHER_ORIGIN)
    const more = installed({ type: 'link-scheme', id: 'app', name: 'App', schemes: ['fixproto', 'otherproto'] }, 'otherproto', OTHER_ORIGIN)
    const served = seeded(links, more, installed(protocol, 'fixproto'))
    const noteOf = (entries: typeof served, key: string, turnedOff?: (entry: (typeof served)[number]) => string | undefined): string | undefined => pageList(entries, MODULES, defaultHealth, turnedOff).groups.find((group) => group.type === 'link-scheme' && group.key === key)?.note
    expect(noteOf(served, 'fixproto')).toBe(CLAIMED_SCHEME_NOTE)
    expect(noteOf(served, 'otherproto')).toBeUndefined()
    expect(pageList(served, MODULES).groups.find((group) => group.type === 'protocol')?.note).toBeUndefined()
    expect(noteOf(seeded(links, more), 'fixproto')).toBeUndefined()
    expect(noteOf(served, 'fixproto', (entry) => entry.type === 'protocol' ? 'withdrawn' : undefined)).toBeUndefined()
  })

  it('marks the default of a key that keeps one', () => {
    const lists = seeded(builtIn('a', 'address-list', 'BTC_0_1'), installed({ type: 'address-list', id: 'b', name: 'B', codes: ['BTC_0_1'] }, 'BTC_0_1'))
    expect(pageList(lists, MODULES).rows.map((row) => [row.name, row.isDefault])).toEqual([['A', true], ['B', false]])
  })

  it('answers whether a private window runs each row', () => {
    const rows = pageList(seeded(builtIn('ens', 'name-resolution', '.eth'), installed(cryptoDeclaration('x', ['XMR_0_1']), 'XMR_0_1')), MODULES).rows
    expect(rows.map((row) => [row.name, row.privateWindows])).toEqual([['ENS', true], ['X', false]])
  })

  it('carries why Orivon turned a row off on that row alone', () => {
    const list = pageList(entries, MODULES, defaultHealth, (entry) => entry.id === 'builtin:ens' ? 'It sent addresses away.' : undefined)
    expect(list.rows.map((row) => [row.id, row.turnedOff])).toEqual([['builtin:ipfs-node', undefined], ['https://other.example#mynode', undefined], ['builtin:ens', 'It sent addresses away.']])
    expect('turnedOff' in (list.rows[0] ?? {})).toBe(false)
  })

  it('marks the row whose provider the browser says is switched off, and no other', () => {
    const source: Parameters<typeof pageList>[4] = { grantOf: () => undefined, browser: { switchedOff: (entry) => entry.id === 'builtin:ens' } }
    const list = pageList(entries, MODULES, defaultHealth, undefined, source)
    expect(list.rows.map((row) => [row.id, row.switchedOff])).toEqual([['builtin:ipfs-node', undefined], ['https://other.example#mynode', undefined], ['builtin:ens', true]])
    expect('switchedOff' in (list.rows[0] ?? {})).toBe(false)
    expect('switchedOff' in (pageList(entries, MODULES).rows[2] ?? {})).toBe(false)
  })

  it('takes a row\'s health from the caller, else from its state', () => {
    const off = entries.map((entry) => entry.id === 'builtin:ens' ? { ...entry, state: 'off' as const } : entry)
    expect(pageList(off, MODULES).rows.find((row) => row.id === 'builtin:ens')?.health).toEqual({ status: 'off' })
    const failing = pageList(entries, MODULES, (entry) => entry.id === 'builtin:ens' ? { status: 'needs-setup', reason: 'no Ethereum node' } : defaultHealth(entry))
    expect(failing.rows.find((row) => row.id === 'builtin:ens')?.health).toEqual({ status: 'needs-setup', reason: 'no Ethereum node' })
  })

  it('shows a widget as its own additive group, flagged, never among the dashboards a new tab can open', () => {
    const base = seeded(builtIn('newtab', 'dashboard', 'dashboard'))
    const added = addWidget(base, { origin: OTHER_ORIGIN, widget: { id: 'weather', name: 'Weather', entry: 'w.html' }, installedAt: 3 })
    if (!added.ok) throw new Error('refused')
    const list = pageList(added.entries, MODULES)
    expect(list.groups.filter((group) => group.type === 'dashboard').map((group) => [group.key, group.kind, group.keepsDefault, group.heading])).toEqual([['dashboard', 'exclusive', false, null], ['widget:weather', 'additive', false, 'Widget on a new tab · Weather']])
    expect(list.rows.map((row) => [row.key, row.state, row.widget])).toEqual([['dashboard', 'on', undefined], ['widget:weather', 'on', true]])
    expect('widget' in (list.rows[0] ?? {})).toBe(false)
  })

  it('tells the page which code a row lacks a provider of and since when a row fails, and nothing else of its health', () => {
    const health = (entry: (typeof entries)[number]): IntegrationHealth => entry.id === 'builtin:ens'
      ? { status: 'needs-setup', reason: 'no Ethereum node', code: 'ETH_NET_0_1_READONLY' }
      : entry.id === 'builtin:ipfs-node' ? { status: 'failing', reason: 'It stopped', since: 1_700_000_000_000, strikes: 3 } : defaultHealth(entry)
    const rows = pageList(entries, MODULES, health).rows
    expect(rows.find((row) => row.id === 'builtin:ens')?.health).toEqual({ status: 'needs-setup', reason: 'no Ethereum node', code: 'ETH_NET_0_1_READONLY' })
    expect(rows.find((row) => row.id === 'builtin:ipfs-node')?.health).toEqual({ status: 'failing', reason: 'It stopped', since: 1_700_000_000_000 })
    expect(rows.find((row) => row.id === 'https://other.example#mynode')?.health).toEqual({ status: 'working' })
  })

  it('tells the page that Orivon could not start a row, which a row that needs the person never says', () => {
    const health = (entry: (typeof entries)[number]): IntegrationHealth => entry.id === 'builtin:ens'
      ? { status: 'needs-setup', reason: 'Could not start in the background', startFailed: true }
      : entry.id === 'builtin:ipfs-node' ? { status: 'needs-setup', reason: 'no Ethereum node' } : defaultHealth(entry)
    const rows = pageList(entries, MODULES, health).rows
    expect(rows.find((row) => row.id === 'builtin:ens')?.health).toEqual({ status: 'needs-setup', reason: 'Could not start in the background', startFailed: true })
    expect(rows.find((row) => row.id === 'builtin:ipfs-node')?.health).toEqual({ status: 'needs-setup', reason: 'no Ethereum node' })
  })

  it('carries the endpoint of a data-gathering row that names one, and of no other row', () => {
    const mirror = { type: 'data-gathering' as const, id: 'mirror', name: 'Example mirror', records: ['ipfs'], endpoint: 'https://gateway.example' }
    const plain = { type: 'data-gathering' as const, id: 'plain', name: 'Plain', records: ['arw'] }
    const rows = pageList(seeded(builtIn('ipfs-node', 'data-gathering', 'ipfs'), installed(mirror, 'ipfs'), installed(plain, 'arw')), MODULES).rows
    expect(rows.find((row) => row.name === 'Example mirror')?.endpoint).toBe('https://gateway.example')
    expect('endpoint' in (rows.find((row) => row.name === 'Plain') ?? {})).toBe(false)
    expect('endpoint' in (rows.find((row) => row.builtIn) ?? {})).toBe(false)
  })
})
