import { describe, expect, it } from 'vitest'
import { isPackageName, isReservedPackageName } from '../../../integrations/package-name.js'
import { isReservedOrigin } from '../../../integrations/reserved-origin.js'
import { SYSTEM_LINK_ROW_PREFIX } from '../../../integrations/registry-model.js'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { BUILTIN_PACKAGES, isNoPackageRow, modelPackageOf, packageNameOfRow, packagesHolding } from '../builtins/packages.js'
import { describeBuiltins } from '../builtins/index.js'
import { BUILTIN_MARK_FILES } from '../builtins/mark-digests.js'
import { builtinEnv } from '../seed-builtins.js'

// Every shape of the build's rows: the link schemes the registry holds a row for besides the routed ones, and the namespaces it holds a resolver for.
const rows = [
  ...describeBuiltins({ ...builtinEnv(), linkSchemes: () => ['mailto', 'sms', 'bitcoin', 'magnet'], nameKeys: () => ['.eth', 'tunnelled', 'og'] }),
  ...describeBuiltins(builtinEnv())
]
const ids = new Set(rows.map((row) => row.id))

/** The ids of the marks the build bundles, as the files of `src/renderer/assets/integrations/` name them. */
const BUNDLED_MARKS = Object.keys(BUILTIN_MARK_FILES).map((file) => file.replace(/\.[a-z]+$/, ''))

describe('the packages this build ships', () => {
  it('hold every built-in row in exactly one package, but the rows that are no integration of their own', () => {
    const held = rows.map((row) => ({ id: row.id, packages: packagesHolding(row).map((each) => each.name) }))
    expect(held.filter((row) => row.packages.length > 1)).toEqual([])
    expect(held.filter((row) => row.packages.length === 0 && !isNoPackageRow(rows.find((each) => each.id === row.id) ?? { id: row.id })).map((row) => row.id)).toEqual([])
  })

  it('leave out only the engine rows of the name resolvers, the stand-ins of the load order and the rows that make a link scheme ask each time or send its links to the system', () => {
    const left = rows.filter((row) => packagesHolding(row).length === 0)
    expect(left.length).toBeGreaterThan(0)
    for (const row of left) {
      expect(row.placeholder === true || row.engine === true || row.id.startsWith('builtin:ask-') || row.id.startsWith(SYSTEM_LINK_ROW_PREFIX), row.id).toBe(true)
    }
  })

  it('list only rows this build describes, each once in all', () => {
    const listed = BUILTIN_PACKAGES.flatMap((each) => each.rows)
    expect(listed.filter((id) => !ids.has(id))).toEqual([])
    expect(listed.filter((id, at) => listed.indexOf(id) !== at)).toEqual([])
  })

  it('are named as packages are, with the name the browser alone may take, one name each', () => {
    const names = BUILTIN_PACKAGES.map((each) => each.name)
    for (const name of names) {
      expect(isPackageName(name), name).toBe(true)
      expect(isReservedPackageName(name), name).toBe(true)
    }
    expect(new Set(names).size).toBe(names.length)
  })

  it('show a mark the build bundles, and a title', () => {
    for (const each of BUILTIN_PACKAGES) {
      expect(each.title.length, each.name).toBeGreaterThan(0)
      if (each.mark !== undefined) expect(BUNDLED_MARKS, each.name).toContain(each.mark)
    }
  })

  it('name an origin under the reserved name', () => {
    for (const each of BUILTIN_PACKAGES) if (each.origin !== undefined) expect(isReservedOrigin(each.origin), each.name).toBe(true)
  })

  it('stand for each protocol of the build in exactly one package, and for no other', () => {
    const standing = BUILTIN_PACKAGES.flatMap((each) => each.protocols ?? [])
    expect([...standing].sort()).toEqual(BUILTIN_PROTOCOLS.map((protocol) => protocol.id).sort())
  })

  it('give a page of their own to the wallet and to no other: the IPFS and Swarm packages\' pages are the ones their own manifests name', () => {
    expect(BUILTIN_PACKAGES.filter((each) => each.gui === true).map((each) => each.name)).toEqual(['orivon.wallet'])
  })

  it('gather the standards, the loaders of the web and the parts of Orivon\'s own in Orivon Components, with no package of their own', () => {
    const of = (id: string): string | undefined => packageNameOfRow({ id, name: id })
    for (const id of ['builtin:socks5', 'builtin:orivon-agent', 'builtin:newtab', 'builtin:featured', 'builtin:load-owner', 'builtin:load-https', 'builtin:load-http', 'builtin:std-ETH_0_1']) expect(of(id), id).toBe('orivon.components')
    expect(rows.filter((row) => row.id.startsWith('builtin:std-')).length).toBeGreaterThan(10)
    expect(BUILTIN_PACKAGES.filter((each) => each.rowPrefix !== undefined).map((each) => each.name)).toEqual(['orivon.components'])
  })

  it('gather the Gnosis node in Default nodes (the Bitcoin and prices nodes are rows of the packet that holds that name), the other services keeping a package each, and hold no search engine, which a site\'s package does', () => {
    const of = (id: string): string | undefined => packageNameOfRow({ id, name: id })
    expect(rows.filter((row) => row.type === 'search')).toEqual([])
    expect(of('builtin:gnosis-light-client')).toBeUndefined()
    expect(rows.filter((row) => packageNameOfRow(row) === 'orivon.nodes')).toEqual([])
    expect(of('builtin:thorchain')).toBe('orivon.thorchain')
    // EthFS is a package of its own made by its packet: core describes no row of it, so no card is left for it here.
    expect(of('builtin:ethfs')).toBeUndefined()
    expect(BUILTIN_PACKAGES.some((each) => each.name === 'orivon.ethfs')).toBe(false)
    expect(BUILTIN_PACKAGES.find((each) => each.name === 'orivon.nodes')?.protocols).toBeUndefined()
  })

  it('put the rows the brief names where it says', () => {
    const of = (id: string): string | undefined => packageNameOfRow({ id, name: id })
    // The IPFS and Swarm packages bring their rows, their schemes and their cards as the integrations of their packets, so the table keeps no line under either name.
    expect(BUILTIN_PACKAGES.some((each) => each.name === 'orivon.ipfs')).toBe(false)
    expect(of('builtin:load-ipfs-gateways')).toBeUndefined()
    expect(BUILTIN_PACKAGES.some((each) => each.name === 'orivon.swarm')).toBe(false)
    expect(of('builtin:load-swarm-node')).toBeUndefined()
    // The Ethereum light client is a packet's row, and the web3:// and EthFS load-order rows are the packets' own: no card is left for them here.
    expect(of('builtin:helios')).toBeUndefined()
    expect(BUILTIN_PACKAGES.some((each) => each.name === 'orivon.ethereum')).toBe(false)
    // The ENS resolver is the packet's row too: core ships no row of it, so no card is left for it here.
    expect(of('builtin:ens')).toBeUndefined()
    expect(BUILTIN_PACKAGES.some((each) => each.name === 'orivon.ens')).toBe(false)
    expect(of('builtin:direct-transfer')).toBe('orivon.wallet')
    expect(of('builtin:boltz-swap')).toBe('orivon.boltz')
    expect(of('builtin:thorchain')).toBe('orivon.thorchain')
    expect(of('builtin:std-IPFS_0_1')).toBe('orivon.components')
  })

  it('make a package of each model connection, named by its id and titled by its name', () => {
    const made = modelPackageOf({ id: 'builtin:model-0123456789ab', name: 'My server' })
    expect(made).toEqual({ name: 'orivon.model-0123456789ab', title: 'My server', rows: ['builtin:model-0123456789ab'] })
    expect(isPackageName(made?.name ?? '')).toBe(true)
    expect(modelPackageOf({ id: 'builtin:model-nothex', name: 'X' })).toBeUndefined()
    expect(packageNameOfRow({ id: 'builtin:model-0123456789ab', name: 'My server' })).toBe('orivon.model-0123456789ab')
  })

  it('hold nothing for a row of the load order\'s stand-ins or an engine', () => {
    expect(packagesHolding({ id: 'builtin:no-source-arw', name: 'Arweave', placeholder: true })).toEqual([])
    expect(packagesHolding({ id: 'builtin:chromium', name: 'Orivon', engine: true })).toEqual([])
    expect(packagesHolding({ id: 'builtin:ask-mailto', name: 'Ask each time' })).toEqual([])
  })
})
