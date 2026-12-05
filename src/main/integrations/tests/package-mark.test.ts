import { describe, expect, it } from 'vitest'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { IntegrationMark } from '../../../trust/integration-mark.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { packageCommands } from '../package-commands.js'
import type { PackagesReply } from '../package-commands.js'
import { packageMarkOf, web3PackageMark } from '../package-mark.js'
import { createPackageNames } from '../package-names.js'
import { packagesOf } from '../packages.js'
import type { PackageDetail } from '../packages.js'
import { builtinEnv, seedBuiltins } from '../seed-builtins.js'
import { cryptoDeclaration, installed, nodeDeclaration, profile } from './support.js'

const judged = (level: 1 | 2 | 3 | 4, by = `P${String(level)}`): IntegrationMark => ({ level, by })
const unjudged = (why: 'asking' | 'no-score' | 'no-answer' = 'no-score'): IntegrationMark => ({ level: null, why })

describe('the mark of a package', () => {
  it('is the Web3 mark when every member that wears one is at Level 4', () => {
    expect(web3PackageMark([judged(4), judged(4), judged(4)])).toEqual(judged(4))
    expect(web3PackageMark([judged(4)])).toEqual(judged(4))
  })

  it('is the first member\'s own mark, with the provider that judged that one', () => {
    expect(web3PackageMark([judged(4, 'First'), judged(4, 'Second')])).toEqual(judged(4, 'First'))
  })

  it('is none when one member is below Level 4, however high the others are', () => {
    expect(web3PackageMark([judged(4), judged(3), judged(4)])).toBeUndefined()
    expect(web3PackageMark([judged(4), judged(2)])).toBeUndefined()
    expect(web3PackageMark([judged(4), judged(1, 'Strict'), judged(4)])).toBeUndefined()
  })

  it('is none when one member is unjudged (Web?), whatever the reason, and when all are', () => {
    expect(web3PackageMark([judged(4), unjudged('asking'), judged(4)])).toBeUndefined()
    expect(web3PackageMark([judged(4), unjudged('no-answer')])).toBeUndefined()
    expect(web3PackageMark([unjudged()])).toBeUndefined()
  })

  it('is none when the package holds no mark at all', () => {
    expect(web3PackageMark([])).toBeUndefined()
  })

  it('keeps a warning a member carries, from whichever member', () => {
    const warned: IntegrationMark = { level: 4, by: 'P4', warning: 'It reads the clipboard' }
    expect(web3PackageMark([judged(4), warned])).toEqual({ level: 4, by: 'P4', warning: 'It reads the clipboard' })
    expect(web3PackageMark([warned, judged(4)])).toEqual(warned)
    expect(web3PackageMark([judged(4), judged(4)])).not.toHaveProperty('warning')
  })

  it('drops a warning with the mark when the package is not Web3 all through', () => {
    const warned: IntegrationMark = { level: 4, by: 'P4', warning: 'It reads the clipboard' }
    expect(web3PackageMark([judged(3), warned])).toBeUndefined()
    expect(web3PackageMark([unjudged(), warned])).toBeUndefined()
  })
})

const row = (id: string, key = 'K'): IntegrationEntry => ({ id, type: 'network-node', key, builtIn: true, name: id, scope: 'browser', state: 'on', order: 0, installedAt: 1 })

describe('the marks of the rows of a package', () => {
  it('count an integration once, however many codes it answers', () => {
    const asked: string[] = []
    const mark = packageMarkOf([row('a', 'ONE'), row('a', 'TWO'), row('b')], (entry) => { asked.push(entry.id); return judged(4) })
    expect(asked).toEqual(['a', 'b'])
    expect(mark).toEqual(judged(4))
  })

  it('leave out a row that wears no mark, and give none when no row does', () => {
    expect(packageMarkOf([row('a'), row('b')], (entry) => entry.id === 'a' ? undefined : judged(4))).toEqual(judged(4))
    expect(packageMarkOf([row('a'), row('b')], (entry) => entry.id === 'a' ? undefined : judged(3))).toBeUndefined()
    expect(packageMarkOf([row('a')], () => undefined)).toBeUndefined()
    expect(packageMarkOf([], () => judged(4))).toBeUndefined()
  })
})

const PRICES = 'https://prices.example'

function open (): IntegrationsService {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  seedBuiltins(service, builtinEnv(service))
  return service
}

function over (service: IntegrationsService, markOf?: (entry: IntegrationEntry) => IntegrationMark | undefined): readonly PackageDetail[] {
  return packagesOf({ entries: service.entries(), names: createPackageNames({ userData: undefined }), protocols: BUILTIN_PROTOCOLS, ...(markOf === undefined ? {} : { markOf }) })
}
const named = (list: readonly PackageDetail[], name: string): PackageDetail | undefined => list.find((each) => each.name === name)

describe('the card of a package', () => {
  const service = open()

  it('wears the Web3 mark when every row it holds is at Level 4', () => {
    expect(named(over(service, () => judged(4)), 'orivon.ipfs')?.levelMark).toEqual(judged(4))
  })

  it('wears no mark when a row it holds is below Level 4, unjudged, or at Level 1', () => {
    const lower = new Map<string, IntegrationMark>([['builtin:load-ipfs-node', judged(3)]])
    expect(named(over(service, (entry) => lower.get(entry.id) ?? judged(4)), 'orivon.ipfs')).not.toHaveProperty('levelMark')
    const asking = (entry: IntegrationEntry): IntegrationMark | undefined => entry.id === 'builtin:load-ipfs-node' ? unjudged('asking') : judged(4)
    expect(named(over(service, asking), 'orivon.ipfs')).not.toHaveProperty('levelMark')
    const strict = (entry: IntegrationEntry): IntegrationMark | undefined => entry.id === 'builtin:load-ipfs-gateways' ? judged(1, 'Strict') : judged(4)
    expect(named(over(service, strict), 'orivon.ipfs')).not.toHaveProperty('levelMark')
  })

  it('gives each member the mark its own row wears, and none to a protocol that has no row', () => {
    // The node of IPFS is the packet's integration, a member beside the loaders the table keeps.
    const packet = 'https://ipfs.orivon.eth'
    const own = open()
    expect(own.install(installed(nodeDeclaration('node', ['IPFS_0_1']), 'IPFS_0_1', packet)).ok).toBe(true)
    const names = createPackageNames({ userData: undefined, paired: (name, origin) => name === 'orivon.ipfs' && origin === packet })
    expect(names.keep({ origin: packet, name: 'orivon.ipfs', title: 'IPFS' }, () => true)).toBeDefined()
    const levels = new Map<string, IntegrationMark>([[`${packet}#node`, judged(4)], ['builtin:load-ipfs-node', judged(3)], ['builtin:load-ipfs-gateways', unjudged('asking')]])
    const ipfs = named(packagesOf({ entries: own.entries(), names, protocols: BUILTIN_PROTOCOLS, markOf: (entry) => levels.get(entry.id) }), 'orivon.ipfs')
    const worn = (id: string): IntegrationMark | undefined => ipfs?.members.find((member) => member.entry === id)?.levelMark
    expect(worn(`${packet}#node`)).toEqual(judged(4))
    expect(worn('builtin:load-ipfs-node')).toEqual(judged(3))
    expect(worn('builtin:load-ipfs-gateways')).toEqual(unjudged('asking'))
    const alwaysOn = ipfs?.members.filter((member) => member.alwaysOn === true) ?? []
    expect(alwaysOn.length).toBeGreaterThan(0)
    expect(alwaysOn.every((member) => !('levelMark' in member))).toBe(true)
  })

  it('does not count the protocol a package serves with no row: its mark is its rows\'', () => {
    const ipfs = named(over(service, () => judged(4)), 'orivon.ipfs')
    expect(ipfs?.members.some((member) => member.alwaysOn === true)).toBe(true)
    expect(ipfs?.levelMark).toEqual(judged(4))
  })

  it('has no mark when the verdicts were not given, and when none of its rows wears one', () => {
    expect(over(service).every((each) => each.levelMark === undefined && each.members.every((member) => member.levelMark === undefined))).toBe(true)
    expect(over(service, () => undefined).every((each) => each.levelMark === undefined)).toBe(true)
  })

  it('wears no mark for an installed package one of whose members is below Level 4, and a package is judged by its own members only', () => {
    const installing = open()
    expect(installing.install(installed(nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)).ok).toBe(true)
    expect(installing.install(installed(cryptoDeclaration('xmr'), 'XMR_0_1', PRICES)).ok).toBe(true)
    const list = over(installing, (entry) => entry.id === `${PRICES}#xmr` ? judged(2, 'Lowest') : judged(4))
    expect(list.find((each) => each.origin === PRICES)).not.toHaveProperty('levelMark')
    expect(named(list, 'orivon.swarm')?.levelMark).toEqual(judged(4))
    const allWeb3 = over(installing, () => judged(4))
    expect(allWeb3.find((each) => each.origin === PRICES)?.levelMark).toEqual(judged(4))
  })

  it('is carried by the packages request, cut down to a card, and by the package request for the Info page', async () => {
    const installing = open()
    expect(installing.install(installed(nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)).ok).toBe(true)
    const { handle } = packageCommands(installing, { names: createPackageNames({ userData: undefined }), protocols: BUILTIN_PROTOCOLS }, { markOf: (entry) => entry.builtIn ? judged(4) : unjudged('no-score') })
    const listed = await handle({ type: 'packages' }) as PackagesReply
    const cards = listed.ok ? listed.packages : []
    expect(cards.find((card) => card.name === 'orivon.ipfs')?.levelMark).toEqual(judged(4))
    expect(cards.find((card) => card.origin === PRICES)).not.toHaveProperty('levelMark')
    expect(cards.find((card) => card.origin === PRICES)?.members.every((member) => member.levelMark?.level === null)).toBe(true)
    const info = await handle({ type: 'package', name: 'orivon.ipfs' }) as { readonly ok: boolean, readonly package?: PackageDetail }
    expect(info.package?.levelMark).toEqual(judged(4))
  })

  it('is left out of a card when the mark was not given to the request', async () => {
    const { handle } = packageCommands(open(), { names: createPackageNames({ userData: undefined }), protocols: BUILTIN_PROTOCOLS }, {})
    const listed = await handle({ type: 'packages' }) as PackagesReply
    expect(listed.ok && listed.packages.some((card) => card.levelMark !== undefined)).toBe(false)
  })
})
