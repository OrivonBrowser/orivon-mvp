import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { addExtension } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { slugOf, unpackedOrigin } from '../../../integrations/unpacked-origin.js'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { packageNameOfRow } from '../builtins/packages.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { isListedOrigin } from '../listed-origins.js'
import { createPackageNames } from '../package-names.js'
import type { PackageNames, PackageRecord } from '../package-names.js'
import { packagesOf, toCard } from '../packages.js'
import type { PackageDetail } from '../packages.js'
import { builtinEnv, seedBuiltins } from '../seed-builtins.js'
import { ENS_NAME, ENS_PACKAGE, ENS_SUMMARY, ENS_TITLE } from '../../../packages/ens/integration/declaration.js'
import { ENS_ORIGIN, ENS_PACKET_ROW_ID, ensPacketRow } from './ens-packet-row.test-helpers.js'
import { installIpfsPacket, IPFS_GATEWAYS_ROW, IPFS_MANIFEST, IPFS_NODE_ROW, IPFS_PACKET_ORIGIN, ipfsPackageNames } from './ipfs-packet.test-helpers.js'
import { SWARM_MANIFEST, SWARM_PACKET_ORIGIN, swarmPackageNames } from './swarm-packet.test-helpers.js'
import { cryptoDeclaration, installed, nodeDeclaration, profile } from './support.js'

const open = (): IntegrationsService => {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  seedBuiltins(service, builtinEnv(service))
  return service
}
const PRICES = 'https://prices.example'
const DESK = 'https://desk.example'

function over (service: IntegrationsService, records: readonly PackageRecord[] = [], pictures?: ReadonlyMap<string, string>): readonly PackageDetail[] {
  const names = createPackageNames({ userData: undefined })
  for (const record of records) names.keep(record, () => true)
  return packagesOf({ entries: service.entries(), names, protocols: BUILTIN_PROTOCOLS, ...(pictures === undefined ? {} : { pictures }) })
}
const named = (list: readonly PackageDetail[], name: string): PackageDetail | undefined => list.find((each) => each.name === name)
const install = (service: IntegrationsService, declaration: Integration, key: string, origin: string): void => {
  const result = service.install(installed(declaration, key, origin))
  expect(result.ok).toBe(true)
}

describe('the built-in packages', () => {
  const service = open()
  const list = over(service)

  it('come first, in the shelf\'s order, each with the origin it has: none', () => {
    expect(list.slice(0, 3).map((each) => each.name)).toEqual(['orivon.wallet', 'orivon.nym', 'orivon.ethfs'])
    expect(list.filter((each) => each.builtIn).map((each) => each.name)).toEqual(['orivon.wallet', 'orivon.nym', 'orivon.ethfs', 'orivon.thorchain', 'orivon.boltz', 'orivon.uniswap', 'orivon.sqlite', 'orivon.components'])
    for (const each of list) {
      expect(each.builtIn).toBe(true)
      expect(each.origin).toBeUndefined()
      expect(each.verified).toBe(false)
    }
  })

  it('hold no IPFS card of their own: the package\'s rows and its protocol are its packet\'s, and the table keeps its line only for the card of that packet', () => {
    expect(named(list, 'orivon.ipfs')).toBeUndefined()
    expect(named(list, 'orivon.swarm')).toBeUndefined()
  })

  it('hold no Ethereum card: the light client is a packet\'s row, and the web3:// row is the packet\'s own', () => {
    expect(named(list, 'orivon.ethereum')).toBeUndefined()
    expect(named(list, 'orivon.web3')).toBeUndefined()
  })

  it('hold every built-in row that belongs to a package once, and no row twice', () => {
    const entries = service.entries()
    const owned = entries.filter((row) => row.builtIn && packageNameOfRow(row) !== undefined)
    const shown = list.flatMap((each) => each.members.flatMap((member) => member.entry ?? []))
    expect([...new Set(owned.map((row) => row.id))].sort()).toEqual([...shown].sort())
    expect(shown.length).toBe(new Set(shown).size)
  })

  it('make one package of the parts of Orivon\'s own and its standards, and none of the search engines, which a site\'s package holds', () => {
    const components = named(list, 'orivon.components')
    expect(components?.title).toBe('Orivon Components')
    expect(components?.hasGui).toBe(false)
    expect(components?.members.filter((member) => member.type === 'standard').length).toBeGreaterThan(10)
    const others = components?.members.filter((member) => member.type !== 'standard').map((member) => member.entry)
    expect(others).toEqual(expect.arrayContaining(['builtin:socks5', 'builtin:orivon-agent', 'builtin:newtab', 'builtin:featured', 'builtin:load-https']))
    expect(named(list, 'orivon.search')).toBeUndefined()
    expect(list.filter((each) => each.members.some((member) => member.type === 'search'))).toEqual([])
  })

  it('hold no package of Default nodes (the Bitcoin, prices and Gnosis Chain nodes belong to packets), leave THORChain, Boltz and EthFS their own, and stand the package of the default extensions with no row of its own', () => {
    expect(named(list, 'orivon.nodes')).toBeUndefined()
    expect(named(list, 'orivon.thorchain')?.title).toBe('THORChain')
    expect(named(list, 'orivon.boltz')?.title).toBe('Boltz')
  })

  it('leave out the stand-ins of the load order and the engine rows', () => {
    const shown = list.flatMap((each) => each.members.flatMap((member) => member.entry ?? []))
    expect(shown.filter((id) => id.startsWith('builtin:no-source-') || id.startsWith('builtin:chromium'))).toEqual([])
  })

  it('make a package of a model connection the person made', () => {
    const connected = open()
    connected.seedBuiltIns([{ builtIn: true, id: 'builtin:model-0123456789ab', type: 'network-node', key: 'LLM_0_1', name: 'My server', installedAt: 5 }])
    const made = named(over(connected), 'orivon.model-0123456789ab')
    expect(made?.title).toBe('My server')
    expect(made?.members).toEqual([{ type: 'network-node', name: 'My server', entry: 'builtin:model-0123456789ab' }])
  })
})

describe('a package the build carries as a packet', () => {
  const NODES = 'https://thorchain.orivon.eth'
  const FRESH = 'https://fresh.orivon.eth'
  const paired = (name: string, origin: string): boolean => (name === 'orivon.thorchain' && origin === NODES) || (name === 'orivon.fresh' && origin === FRESH)
  const cards = (service: IntegrationsService, records: readonly PackageRecord[]): readonly PackageDetail[] => {
    const names = createPackageNames({ userData: undefined, paired })
    for (const record of records) expect(names.keep(record, () => true)).toBeDefined()
    return packagesOf({ entries: service.entries(), names, protocols: BUILTIN_PROTOCOLS })
  }

  it('is one card with a name the table of built-in rows still holds: the packet\'s title, summary and origin over the members of both, at the built-in\'s place', () => {
    const service = open()
    install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', NODES)
    const list = cards(service, [{ origin: NODES, name: 'orivon.thorchain', title: 'Nodes', info: { summary: 'Served by the site' } }])
    const held = list.filter((each) => each.name === 'orivon.thorchain')
    expect(held).toHaveLength(1)
    expect(held[0]).toMatchObject({ title: 'Nodes', builtIn: false, origin: NODES, site: 'thorchain.orivon.eth', verified: true, summary: 'Served by the site' })
    const ids = held[0]?.members.flatMap((member) => member.entry ?? []) ?? []
    expect(ids).toContain(`${NODES}#feed`)
    expect(ids.filter((id) => id.startsWith('builtin:')).length).toBeGreaterThan(0)
    expect(ids.indexOf(ids.find((id) => id.startsWith('builtin:')) ?? '')).toBeLessThan(ids.indexOf(`${NODES}#feed`))
    expect(list.map((each) => each.name).indexOf('orivon.thorchain')).toBe(list.map((each) => each.name).indexOf('orivon.ethfs') + 1)
    expect(list.filter((each) => each.origin === NODES)).toHaveLength(1)
  })

  it('is the ENS package\'s card, made from its packet\'s declaration alone: its one resolver row, no protocol member, and the summary its manifest gives', () => {
    // Core ships no `.eth` row and no `.eth` protocol: the card is what the row the first start adds (`ensPacketRow`) and the manifest say, as for any package a site declares.
    const service = open()
    expect(service.install(ensPacketRow()).ok).toBe(true)
    const names = createPackageNames({ userData: undefined, paired: (name, origin) => name === ENS_PACKAGE && origin === ENS_ORIGIN })
    expect(names.keep({ origin: ENS_ORIGIN, name: ENS_PACKAGE, title: ENS_TITLE, info: { summary: ENS_SUMMARY } }, () => true)).toBeDefined()
    const list = packagesOf({ entries: service.entries(), names, protocols: BUILTIN_PROTOCOLS })
    const held = list.filter((each) => each.name === ENS_PACKAGE)
    expect(held).toHaveLength(1)
    expect(held[0]).toMatchObject({ title: ENS_TITLE, builtIn: false, origin: ENS_ORIGIN, verified: true, summary: ENS_SUMMARY })
    expect(held[0]?.members.map((member) => [member.type, member.name, member.entry])).toEqual([['name-resolution', ENS_NAME, ENS_PACKET_ROW_ID]])
    expect(list.filter((each) => each.origin === ENS_ORIGIN)).toHaveLength(1)
    // Without the packet's row no card of the name is left: the built-in table holds none (builtin-packages.test.ts).
    expect(named(over(open()), ENS_PACKAGE)).toBeUndefined()
  })

  it('gives IPFS its node, its loaders and its protocol: the packet that holds the name brings them all, with the title, summary and page its own manifest gives, drawn as an added package\'s after the built-ins', () => {
    const service = open()
    installIpfsPacket(service)
    install(service, nodeDeclaration('node', ['IPFS_0_1']), 'IPFS_0_1', IPFS_PACKET_ORIGIN)
    const list = packagesOf({ entries: service.entries(), names: ipfsPackageNames(), protocols: BUILTIN_PROTOCOLS })
    const held = list.filter((each) => each.name === 'orivon.ipfs')
    expect(held).toHaveLength(1)
    expect(list.findIndex((each) => each.name === 'orivon.ipfs')).toBeGreaterThan(list.findLastIndex((each) => each.builtIn))
    expect(held[0]).toMatchObject({ title: IPFS_MANIFEST.name, summary: IPFS_MANIFEST.package.summary, hasGui: true, builtIn: false, origin: IPFS_PACKET_ORIGIN, site: 'ipfs.orivon.eth', verified: true })
    expect(held[0]?.mark).toBeUndefined()
    expect(IPFS_MANIFEST.package.summary).toBeDefined()
    expect(held[0]?.members.filter((member) => member.type === 'network-node').map((member) => member.entry)).toEqual([`${IPFS_PACKET_ORIGIN}#node`])
    expect(held[0]?.members.flatMap((member) => member.entry ?? [])).toEqual(expect.arrayContaining([IPFS_NODE_ROW, IPFS_GATEWAYS_ROW, `${IPFS_PACKET_ORIGIN}#ipfs`]))
    expect(held[0]?.members.map((member) => member.type)).toEqual(['network-node', 'data-gathering', 'data-gathering', 'protocol'])
  })

  it('gives Swarm its card from its manifest alone: the title, the summary and a page to open, and no mark of the table\'s', () => {
    const service = open()
    install(service, nodeDeclaration('node', ['SWARM_0_1']), 'SWARM_0_1', SWARM_PACKET_ORIGIN)
    const held = packagesOf({ entries: service.entries(), names: swarmPackageNames(), protocols: BUILTIN_PROTOCOLS }).filter((each) => each.name === 'orivon.swarm')
    expect(held).toHaveLength(1)
    expect(SWARM_MANIFEST.package.gui).toBeDefined()
    expect(held[0]).toMatchObject({ title: SWARM_MANIFEST.name, summary: SWARM_MANIFEST.package.summary, hasGui: true, builtIn: false, origin: SWARM_PACKET_ORIGIN, verified: true })
    expect(held[0]?.mark).toBeUndefined()
  })

  it('puts the build\'s packets in the order of its list, before a package a person added, whatever the order their rows were added in', () => {
    const service = open()
    installIpfsPacket(service)
    install(service, nodeDeclaration('node', ['SWARM_0_1']), 'SWARM_0_1', SWARM_PACKET_ORIGIN)
    install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)
    const at = (id: string): number => id.startsWith(PRICES) ? 5 : id.startsWith(SWARM_PACKET_ORIGIN) ? 10 : 20
    const entries = service.entries().map((row) => row.builtIn ? row : { ...row, installedAt: at(row.id) })
    const names = createPackageNames({ userData: undefined, paired: (name, origin) => (name === 'orivon.ipfs' && origin === IPFS_PACKET_ORIGIN) || (name === 'orivon.swarm' && origin === SWARM_PACKET_ORIGIN) })
    for (const record of [{ origin: IPFS_PACKET_ORIGIN, name: 'orivon.ipfs', title: 'IPFS' }, { origin: SWARM_PACKET_ORIGIN, name: 'orivon.swarm', title: 'Swarm' }, { origin: PRICES, name: 'com.example.prices', title: 'Prices' }]) expect(names.keep(record, () => true)).toBeDefined()
    const order = (listed?: readonly { name: string, origin: string }[]): string[] =>
      packagesOf({ entries, names, protocols: BUILTIN_PROTOCOLS, ...(listed === undefined ? {} : { listed }) }).filter((each) => !each.builtIn).map((each) => each.name)
    expect(order()).toEqual(['com.example.prices', 'orivon.swarm', 'orivon.ipfs'])
    expect(order([{ name: 'orivon.ipfs', origin: IPFS_PACKET_ORIGIN }, { name: 'orivon.swarm', origin: SWARM_PACKET_ORIGIN }])).toEqual(['orivon.ipfs', 'orivon.swarm', 'com.example.prices'])
  })

  it('is a card of its own, after the built-ins, with a name no line of the table holds, and shows as verified', () => {
    const service = open()
    install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', FRESH)
    const list = cards(service, [{ origin: FRESH, name: 'orivon.fresh', title: 'Fresh' }])
    expect(list.at(-1)).toMatchObject({ name: 'orivon.fresh', builtIn: false, origin: FRESH, verified: true })
  })

  it('says the build carries it when the list pairs its origin with its name, and for no other package, a site that offers a name under the browser\'s prefix included', () => {
    const service = open()
    install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', NODES)
    install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)
    install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', DESK)
    const names = createPackageNames({ userData: undefined, paired })
    expect(names.keep({ origin: NODES, name: 'orivon.thorchain', title: 'Nodes' }, () => true)).toBeDefined()
    // A site's own claim to a name under the prefix is kept as a record, and the list does not pair it.
    names.keep({ origin: PRICES, name: 'orivon.prices', title: 'Prices' }, () => true)
    const input = { entries: service.entries(), names, protocols: BUILTIN_PROTOCOLS, carried: (origin: string) => isListedOrigin(names, origin) }
    const list = packagesOf(input)
    expect(list.filter((each) => each.carried === true).map((each) => each.name)).toEqual(['orivon.thorchain'])
    expect(list.find((each) => each.name === 'orivon.thorchain')).toMatchObject({ builtIn: false, origin: NODES, carried: true })
    expect(toCard(list.find((each) => each.name === 'orivon.thorchain') as PackageDetail)).toHaveProperty('carried', true)
    expect(list.find((each) => each.origin === DESK)?.carried).toBeUndefined()
    // The card of a built-in is the table's, not a packet's: it is not carried.
    expect(list.filter((each) => each.builtIn).every((each) => each.carried === undefined)).toBe(true)
  })

  it('says nothing is carried while the list is not known, or when the question is not asked', () => {
    const service = open()
    install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', NODES)
    const names = createPackageNames({ userData: undefined, paired })
    expect(names.keep({ origin: NODES, name: 'orivon.thorchain', title: 'Nodes' }, () => true)).toBeDefined()
    const unknown = packagesOf({ entries: service.entries(), names, protocols: BUILTIN_PROTOCOLS, carried: (origin) => isListedOrigin(undefined, origin) })
    expect(unknown.some((each) => each.carried !== undefined)).toBe(false)
    expect(packagesOf({ entries: service.entries(), names, protocols: BUILTIN_PROTOCOLS }).some((each) => each.carried !== undefined)).toBe(false)
  })

  describe('whose origin holds nothing', () => {
    const listed = [{ name: 'orivon.thorchain', origin: NODES, title: 'Nodes' }, { name: 'orivon.fresh', origin: FRESH, title: 'Fresh' }]
    const names = (): PackageNames => createPackageNames({ userData: undefined, paired, listed: () => listed })

    it('stays a card of the shelf, carried and with no member, after the packages that hold something, from the list alone: no record is read', () => {
      const service = open()
      install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)
      const list = packagesOf({ entries: service.entries(), names: names(), protocols: BUILTIN_PROTOCOLS, listed })
      const fresh = list.find((each) => each.name === 'orivon.fresh')
      expect(fresh).toMatchObject({ title: 'Fresh', builtIn: false, origin: FRESH, site: 'fresh.orivon.eth', verified: true, carried: true, members: [], hasGui: false })
      expect(toCard(fresh as PackageDetail)).toMatchObject({ name: 'orivon.fresh', carried: true, members: [] })
      expect(list.slice(-2).map((each) => each.origin)).toEqual([PRICES, FRESH])
    })


    it('is no second card for a package whose origin holds a row, or whose name another card has, and is none while the list is not given', () => {
      const service = open()
      install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', FRESH)
      const kept = names()
      expect(kept.keep({ origin: FRESH, name: 'orivon.fresh', title: 'Fresh' }, () => true)).toBeDefined()
      const list = packagesOf({ entries: service.entries(), names: kept, protocols: BUILTIN_PROTOCOLS, listed, carried: (origin) => isListedOrigin(kept, origin) })
      expect(list.filter((each) => each.name === 'orivon.fresh')).toHaveLength(1)
      expect(list.find((each) => each.name === 'orivon.fresh')?.members).toHaveLength(1)
      expect(packagesOf({ entries: service.entries(), names: kept, protocols: BUILTIN_PROTOCOLS }).some((each) => each.name === 'orivon.thorchain' && !each.builtIn)).toBe(false)
    })

    it('reads its title as the site when the build embedded none', () => {
      const service = open()
      const list = packagesOf({ entries: service.entries(), names: names(), protocols: BUILTIN_PROTOCOLS, listed: [{ name: 'orivon.fresh', origin: FRESH }] })
      expect(list.find((each) => each.name === 'orivon.fresh')).toMatchObject({ title: 'fresh.orivon.eth' })
    })
  })

  it('is not told apart from a site that merely offers a name under the browser\'s prefix: the list pairs no such name, and the site is named by its address', () => {
    const service = open()
    install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)
    const list = over(service)
    expect(list.filter((each) => each.name === 'orivon.thorchain').every((each) => each.builtIn)).toBe(true)
  })
})

describe('an installed package', () => {
  it('is the rows of one origin: its two integrations are one package, with the types in order', () => {
    const service = open()
    install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)
    install(service, cryptoDeclaration('xmr'), 'XMR_0_1', PRICES)
    const list = over(service, [{ origin: PRICES, name: 'com.example.prices', title: 'Prices', info: { summary: 'Coin prices', description: 'Reads feeds.', homepage: 'https://example.com/prices', gui: 'gui.html' } }])
    const prices = named(list, 'com.example.prices')
    expect(prices).toMatchObject({ title: 'Prices', builtIn: false, origin: PRICES, site: 'prices.example', verified: false, summary: 'Coin prices', description: 'Reads feeds.', homepage: 'https://example.com/prices', hasGui: true })
    expect(prices?.members.map((member) => [member.type, member.name, member.entry])).toEqual([
      ['crypto', 'XMR', `${PRICES}#xmr`],
      ['network-node', 'FEED', `${PRICES}#feed`]
    ])
    expect(list.filter((each) => each.origin === PRICES)).toHaveLength(1)
  })

  it('counts a declaration that lists several codes as one member', () => {
    const service = open()
    install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1', 'ETH_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)
    install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1', 'ETH_PRICE_0_1']), 'ETH_PRICE_0_1', PRICES)
    expect(named(over(service), 'example.prices')?.members).toHaveLength(1)
  })

  it('is shown after the built-ins, in the order its origin was added, and is cut down to a card', () => {
    const service = open()
    install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)
    install(service, cryptoDeclaration('xmr'), 'XMR_0_1', DESK)
    const list = over(service)
    expect(list.slice(-2).map((each) => each.origin)).toEqual([PRICES, DESK])
    const card = toCard({ ...(list.at(-1) as PackageDetail), description: 'long', homepage: 'https://example.com' })
    expect(card).not.toHaveProperty('description')
    expect(card).not.toHaveProperty('homepage')
  })

  it('is named by its origin\'s reversed host when no name was kept for it, which also reads as verified for an https origin', () => {
    const service = open()
    install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)
    const prices = over(service).find((each) => each.origin === PRICES)
    expect(prices).toMatchObject({ name: 'example.prices', title: 'prices.example', verified: true, hasGui: false })
  })

  it('is verified only when its name is its origin\'s own reversed host or under it', () => {
    const service = open()
    install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)
    install(service, cryptoDeclaration('xmr'), 'XMR_0_1', DESK)
    const list = over(service, [
      { origin: PRICES, name: 'example.prices.desk', title: 'Under its host' },
      { origin: DESK, name: 'com.somebody.else', title: 'Another name' }
    ])
    expect(named(list, 'example.prices.desk')?.verified).toBe(true)
    expect(named(list, 'com.somebody.else')?.verified).toBe(false)
  })

  it('loaded from a folder is shown by its folder, as its rows are, and is never verified, even under its own reversed host', () => {
    const service = open()
    const folder = unpackedOrigin(slugOf('/home/dev/my-names', 'ab'.repeat(32)))
    install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', folder)
    const names = createPackageNames({ userData: undefined })
    const read = (folderName?: (origin: string) => string | undefined): PackageDetail | undefined =>
      packagesOf({ entries: service.entries(), names, protocols: BUILTIN_PROTOCOLS, ...(folderName === undefined ? {} : { folderName }) }).find((each) => each.origin === folder)
    expect(read((origin) => origin === folder ? 'my-names' : undefined)).toMatchObject({ title: 'Unpacked · my-names', site: 'Unpacked · my-names', verified: false })
    expect(read()?.site).toBe('Unpacked')
    names.keep({ origin: folder, name: `${new URL(folder).hostname.split('.').reverse().join('.')}.feed`, title: 'My names' }, () => true)
    expect(read(() => 'my-names')).toMatchObject({ title: 'My names', site: 'Unpacked · my-names', verified: false })
  })

  it('draws the picture main vetted for its origin, and none for another', () => {
    const service = open()
    install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)
    install(service, cryptoDeclaration('xmr'), 'XMR_0_1', DESK)
    const list = over(service, [], new Map([[PRICES, 'data:image/png;base64,AAAA']]))
    expect(list.find((each) => each.origin === PRICES)?.picture).toBe('data:image/png;base64,AAAA')
    expect(list.find((each) => each.origin === DESK)?.picture).toBeUndefined()
  })

  it('belongs to the origin that carried an extension, and a widget is no integration of its package', () => {
    const service = open()
    const carried = addExtension([], { id: 'abcdefghijklmnopabcdefghijklmnop', name: 'Carried tool', uses: [], installedAt: 3, carrier: { origin: PRICES, hash: `sha256:${'a'.repeat(64)}` } })
    expect(carried.ok).toBe(true)
    const entries: readonly IntegrationEntry[] = [...service.entries(), ...(carried.ok ? carried.entries : []), { id: `${DESK}#widget`, type: 'dashboard', key: 'widget:w', builtIn: false, origin: DESK, name: 'W', scope: 'browser', state: 'on', order: 0, installedAt: 9, widget: { id: 'w', name: 'W', entry: 'w.html' } }]
    const list = packagesOf({ entries, names: createPackageNames({ userData: undefined }), protocols: BUILTIN_PROTOCOLS })
    expect(list.find((each) => each.origin === PRICES)?.members.map((member) => member.type)).toEqual(['extension'])
    expect(list.find((each) => each.origin === DESK)).toBeUndefined()
  })

  it('is not offered by an origin whose address gives no name, and a name is shown once', () => {
    const service = open()
    const deep = 'https://a.b.c.d.e.f.g.h.example'
    install(service, nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', deep)
    install(service, nodeDeclaration('feed', ['ETH_PRICE_0_1']), 'ETH_PRICE_0_1', PRICES)
    install(service, cryptoDeclaration('xmr'), 'XMR_0_1', DESK)
    expect(over(service).some((each) => each.origin === deep)).toBe(false)
    // Two origins that hold one name cannot be told apart by it: the first to hold it is shown.
    const twice: Pick<PackageNames, 'of' | 'list'> = {
      list: () => [],
      of: (origin) => origin === PRICES || origin === DESK ? { origin, name: 'com.same.name', title: origin } : undefined
    }
    const list = packagesOf({ entries: service.entries(), names: twice, protocols: BUILTIN_PROTOCOLS })
    expect(list.filter((each) => each.name === 'com.same.name').map((each) => each.origin)).toEqual([PRICES])
  })
})
