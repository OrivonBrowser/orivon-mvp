import { describe, expect, it } from 'vitest'
import { isPackageName, isReservedPackageName } from '../../../integrations/package-name.js'
import { SYSTEM_LINK_ROW_PREFIX } from '../../../integrations/registry-model.js'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { BUILTIN_PACKAGES, STANDARDS_PACKAGE, isNoPackageRow, modelPackageOf, packageNameOfRow, packagesHolding } from '../builtins/packages.js'
import { describeBuiltins } from '../builtins/index.js'
import { MARK_IDS } from '../builtins/marks.js'
import { builtinEnv } from '../seed-builtins.js'

// Every shape of the build's rows: the link schemes the registry holds a row for besides the routed ones, and the namespaces it holds a resolver for.
const rows = [
  ...describeBuiltins({ ...builtinEnv(), linkSchemes: () => ['mailto', 'sms', 'bitcoin', 'magnet'], nameKeys: () => ['.eth', 'tunnelled', 'og'] }),
  ...describeBuiltins(builtinEnv())
]
const ids = new Set(rows.map((row) => row.id))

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
    const names = [...BUILTIN_PACKAGES, STANDARDS_PACKAGE].map((each) => each.name)
    for (const name of names) {
      expect(isPackageName(name), name).toBe(true)
      expect(isReservedPackageName(name), name).toBe(true)
    }
    expect(new Set(names).size).toBe(names.length)
  })

  it('show a mark the build bundles, and a title', () => {
    for (const each of [...BUILTIN_PACKAGES, STANDARDS_PACKAGE]) {
      expect(each.title.length, each.name).toBeGreaterThan(0)
      if (each.mark !== undefined) expect(MARK_IDS, each.name).toContain(each.mark)
    }
  })

  it('stand for each protocol of the build in exactly one package, and for no other', () => {
    const standing = BUILTIN_PACKAGES.flatMap((each) => each.protocols ?? [])
    expect([...standing].sort()).toEqual(BUILTIN_PROTOCOLS.map((protocol) => protocol.id).sort())
  })

  it('give a page of their own to IPFS, Swarm, the wallet, the agent and uBlock Origin, and to no other', () => {
    expect(BUILTIN_PACKAGES.filter((each) => each.gui === true).map((each) => each.name)).toEqual(['orivon.ipfs', 'orivon.swarm', 'orivon.wallet', 'orivon.agent', 'orivon.ublock'])
  })

  it('put the rows the brief names where it says', () => {
    const of = (id: string): string | undefined => packageNameOfRow({ id, name: id })
    expect(of('builtin:ipfs-node')).toBe('orivon.ipfs')
    expect(of('builtin:load-ipfs-gateways')).toBe('orivon.ipfs')
    expect(of('builtin:load-swarm-node')).toBe('orivon.swarm')
    expect(of('builtin:helios')).toBe('orivon.ethereum')
    expect(of('builtin:web3')).toBe('orivon.ethereum')
    expect(of('builtin:ens')).toBe('orivon.ens')
    expect(of('builtin:payment-sheet')).toBe('orivon.wallet')
    expect(of('builtin:direct-transfer')).toBe('orivon.wallet')
    expect(of('builtin:boltz-swap')).toBe('orivon.boltz')
    expect(of('builtin:thornode')).toBe('orivon.thorchain')
    expect(of('builtin:search-duckduckgo')).toBe('orivon.duckduckgo')
    expect(of('builtin:std-IPFS_0_1')).toBe('orivon.standards')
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
