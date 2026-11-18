import { describe, expect, it } from 'vitest'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { IntegrationMark } from '../../../trust/integration-mark.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { packageCommands } from '../package-commands.js'
import type { PackagesReply } from '../package-commands.js'
import { packageMarkOf, weakestMark } from '../package-mark.js'
import { createPackageNames } from '../package-names.js'
import { packagesOf } from '../packages.js'
import type { PackageDetail } from '../packages.js'
import { builtinEnv, seedBuiltins } from '../seed-builtins.js'
import { cryptoDeclaration, installed, nodeDeclaration, profile } from './support.js'

const judged = (level: 1 | 2 | 3 | 4, by = `P${String(level)}`): IntegrationMark => ({ level, by })
const unjudged = (why: 'asking' | 'no-score' | 'no-answer' = 'no-score'): IntegrationMark => ({ level: null, why })

describe('the mark of a package', () => {
  it('is the lowest level when every member is judged', () => {
    expect(weakestMark([judged(4), judged(3), judged(4)])).toEqual(judged(3))
    expect(weakestMark([judged(4), judged(2), judged(3)])).toEqual(judged(2))
  })

  it('is the first member at the lowest level when several are at it, with the provider that judged that one', () => {
    expect(weakestMark([judged(3, 'First'), judged(3, 'Second'), judged(4)])).toEqual(judged(3, 'First'))
  })

  it('is Web? when one member is unjudged beside judged ones, however high they are', () => {
    expect(weakestMark([judged(4), unjudged('asking'), judged(3)])).toEqual(unjudged('asking'))
    expect(weakestMark([judged(2), unjudged(), judged(4)])).toEqual(unjudged())
  })

  it('is Level 1 when a member is, whether or not another is unjudged', () => {
    expect(weakestMark([judged(4), judged(1, 'Strict'), judged(3)])).toEqual(judged(1, 'Strict'))
    expect(weakestMark([unjudged(), judged(1, 'Strict'), judged(4)])).toEqual(judged(1, 'Strict'))
    expect(weakestMark([judged(4), unjudged('no-answer'), judged(1, 'Strict')])).toEqual(judged(1, 'Strict'))
  })

  it('is the member\'s own mark when the package holds one, judged or not', () => {
    expect(weakestMark([judged(4)])).toEqual(judged(4))
    expect(weakestMark([unjudged('no-answer')])).toEqual(unjudged('no-answer'))
  })

  it('is none when the package holds nothing that is judged', () => {
    expect(weakestMark([])).toBeUndefined()
  })

  it('keeps a warning a member carries, even when another member sets the level', () => {
    const warned: IntegrationMark = { level: 4, by: 'P4', warning: 'It reads the clipboard' }
    expect(weakestMark([judged(2), warned])).toEqual({ level: 2, by: 'P2', warning: 'It reads the clipboard' })
    expect(weakestMark([judged(4), { level: null, why: 'asking', warning: 'It reads the clipboard' }, warned])).toEqual({ level: null, why: 'asking', warning: 'It reads the clipboard' })
    expect(weakestMark([judged(3), judged(4)])).not.toHaveProperty('warning')
  })
})

const row = (id: string, key = 'K'): IntegrationEntry => ({ id, type: 'network-node', key, builtIn: true, name: id, scope: 'browser', state: 'on', order: 0, installedAt: 1 })

describe('the marks of the rows of a package', () => {
  it('count an integration once, however many codes it answers', () => {
    const asked: string[] = []
    const mark = packageMarkOf([row('a', 'ONE'), row('a', 'TWO'), row('b')], (entry) => { asked.push(entry.id); return entry.id === 'a' ? judged(2) : judged(4) })
    expect(asked).toEqual(['a', 'b'])
    expect(mark).toEqual(judged(2))
  })

  it('leave out a row that wears no mark, and give none when no row does', () => {
    expect(packageMarkOf([row('a'), row('b')], (entry) => entry.id === 'a' ? undefined : judged(3))).toEqual(judged(3))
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

  it('wears the weakest mark of the rows it holds', () => {
    const levels = new Map<string, IntegrationMark>([['builtin:ipfs-node', judged(4)], ['builtin:load-ipfs-node', judged(3)], ['builtin:load-ipfs-gateways', judged(4)]])
    const ipfs = named(over(service, (entry) => levels.get(entry.id)), 'orivon.ipfs')
    expect(ipfs?.levelMark).toEqual(judged(3))
  })

  it('wears Web? while a member is not judged, and Level 1 over that', () => {
    const everyone = (entry: IntegrationEntry): IntegrationMark | undefined => entry.id === 'builtin:load-ipfs-node' ? unjudged('asking') : judged(4)
    expect(named(over(service, everyone), 'orivon.ipfs')?.levelMark).toEqual(unjudged('asking'))
    const strict = (entry: IntegrationEntry): IntegrationMark | undefined => entry.id === 'builtin:ipfs-node' ? judged(1, 'Strict') : everyone(entry)
    expect(named(over(service, strict), 'orivon.ipfs')?.levelMark).toEqual(judged(1, 'Strict'))
  })

  it('does not count the protocol a package serves with no row: its mark is its rows\'', () => {
    const ens = named(over(service, () => judged(4)), 'orivon.ens')
    expect(ens?.members.some((member) => member.alwaysOn === true)).toBe(true)
    expect(ens?.levelMark).toEqual(judged(4))
  })

  it('has no mark when the verdicts were not given, and when none of its rows wears one', () => {
    expect(over(service).every((each) => each.levelMark === undefined)).toBe(true)
    expect(over(service, () => undefined).every((each) => each.levelMark === undefined)).toBe(true)
  })

  it('wears the weakest mark of an installed package, and a package is judged by its own members only', () => {
    const installing = open()
    expect(installing.install(installed(nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)).ok).toBe(true)
    expect(installing.install(installed(cryptoDeclaration('xmr'), 'XMR_0_1', PRICES)).ok).toBe(true)
    const list = over(installing, (entry) => entry.id === `${PRICES}#xmr` ? judged(2, 'Lowest') : judged(4))
    expect(list.find((each) => each.origin === PRICES)?.levelMark).toEqual(judged(2, 'Lowest'))
    expect(named(list, 'orivon.swarm')?.levelMark).toEqual(judged(4))
  })

  it('is carried by the packages request, cut down to a card, and by the package request for the Info page', async () => {
    const installing = open()
    expect(installing.install(installed(nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)).ok).toBe(true)
    const { handle } = packageCommands(installing, { names: createPackageNames({ userData: undefined }), protocols: BUILTIN_PROTOCOLS }, { markOf: (entry) => entry.builtIn ? judged(4) : unjudged('no-score') })
    const listed = await handle({ type: 'packages' }) as PackagesReply
    const cards = listed.ok ? listed.packages : []
    expect(cards.find((card) => card.name === 'orivon.ipfs')?.levelMark).toEqual(judged(4))
    expect(cards.find((card) => card.origin === PRICES)?.levelMark).toEqual(unjudged('no-score'))
    const info = await handle({ type: 'package', name: 'orivon.ipfs' }) as { readonly ok: boolean, readonly package?: PackageDetail }
    expect(info.package?.levelMark).toEqual(judged(4))
  })

  it('is left out of a card when the mark was not given to the request', async () => {
    const { handle } = packageCommands(open(), { names: createPackageNames({ userData: undefined }), protocols: BUILTIN_PROTOCOLS }, {})
    const listed = await handle({ type: 'packages' }) as PackagesReply
    expect(listed.ok && listed.packages.some((card) => card.levelMark !== undefined)).toBe(false)
  })
})
