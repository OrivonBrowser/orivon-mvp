import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { ATTILA_DECLARATION } from '../../../packages/attila/integration/declaration.js'
import { IPFS_DECLARATION } from '../../../packages/ipfs/integration/declaration.js'
import { ADDRESSES } from '../../../protocols/address.js'
import { claimPackageSchemes } from '../../verifier/tests/package-claims.js'
import { afterFirstPass } from '../bring-at-first-pass.js'
import { SCORE_KEY, scoreSourcesOf } from '../builtins/scores.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { migrateScoreProvider } from '../migrate-score-provider.js'
import type { ListedPackages } from '../migrate-score-provider.js'
import { builtinEnv, seedBuiltins } from '../seed-builtins.js'
import { installed, profile } from './support.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

/** The origin the build's list pairs with a package that offers a provider, the id of the row the first start adds, and what the package declares. */
const LISTED_ORIGIN = 'https://listed.example'
const ATTILA_ID = `${LISTED_ORIGIN}#${ATTILA_DECLARATION.id}`
const ATTILA_ADDRESS = ATTILA_DECLARATION.address
/** The form of the address a released profile's settings file holds: the same folder, read at the same place. */
const RELEASED_ADDRESS = 'ipfs://attila.orivonstack.eth/score'
/** The build lists the provider's package and the package that serves the scheme the released address is written in: what each declares is read from its files, whether or not its rows are in the registry yet. */
const LISTED: ListedPackages = { holds: (origin) => origin === LISTED_ORIGIN, declarations: [ATTILA_DECLARATION, IPFS_DECLARATION] }

/** The key the settings file still holds, and what `SettingsStore` does with it. */
function settingsHolding (value?: unknown): { retiredValue: () => unknown, dropRetired: () => void, dropped: () => boolean } {
  let held = value
  let dropped = false
  return { retiredValue: () => held, dropRetired: () => { held = undefined; dropped = true }, dropped: () => dropped }
}

/** A start of the browser over the profile folder `userData`: the registry read from disk, the built-ins seeded, and the listed package's provider added as the first start of a normal profile adds it. */
function start (userData: string, privateSession = false, extra: readonly Integration[] = []): IntegrationsService {
  const service = createIntegrationsService({ userData, privateSession, log: () => {} })
  seedBuiltins(service, builtinEnv())
  if (!privateSession) for (const declaration of [ATTILA_DECLARATION, ...extra]) if (!service.entries().some((row) => row.id === `${LISTED_ORIGIN}#${declaration.id}`)) service.install(installed(declaration, SCORE_KEY, LISTED_ORIGIN))
  return service
}

const migrateFully = (service: IntegrationsService, settings: ReturnType<typeof settingsHolding>, listed: ListedPackages = LISTED) => migrateScoreProvider({ service, settings, listed, isDevEthName: () => false, now: () => 5, log: () => {} })
const migrate = (service: IntegrationsService, settings: ReturnType<typeof settingsHolding>) => migrateFully(service, settings).outcome
const providers = (service: IntegrationsService): string[] => scoreSourcesOf(service.entries()).map((source) => source.address)
const attila = (service: IntegrationsService) => service.entries().find((row) => row.id === ATTILA_ID)!

describe('the Web3 Score provider the settings file held', () => {
  it('leaves a profile that never chose one with the official provider on, and has nothing to drop', () => {
    const service = start(profile())
    const settings = settingsHolding()
    expect(migrate(service, settings)).toBe('none')
    expect(providers(service)).toEqual([ATTILA_ADDRESS])
    expect(settings.dropped()).toBe(false)
  })

  it('leaves the official provider on for a file that spells it, and drops the key', () => {
    const service = start(profile())
    const settings = settingsHolding(ATTILA_ADDRESS)
    expect(migrate(service, settings)).toBe('default')
    expect(providers(service)).toEqual([ATTILA_ADDRESS])
    expect(settings.dropped()).toBe(true)
  })

  it('takes the address a released profile holds for the official one, though the declaration spells it as an https address, and drops the key', () => {
    const service = start(profile())
    const settings = settingsHolding(RELEASED_ADDRESS)
    expect(migrate(service, settings)).toBe('default')
    expect(providers(service)).toEqual([ATTILA_ADDRESS])
    expect(service.entries().filter((row) => row.type === 'web3-score')).toHaveLength(1)
    expect(settings.dropped()).toBe(true)
  })

  it('turns the official provider off for a person who asked nobody, so nothing is asked, and drops the key', () => {
    const dir = profile()
    const service = start(dir)
    const settings = settingsHolding('')
    expect(migrate(service, settings)).toBe('off')
    expect(attila(service).state).toBe('off')
    expect(providers(service)).toEqual([])
    expect(settings.dropped()).toBe(true)
    expect(providers(start(dir))).toEqual([])
  })

  it('keeps the key of a person who asked nobody while the registry holds no row of a listed package, and lets their first change end its hold', () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    seedBuiltins(service, builtinEnv())
    let held: unknown = ''
    const settings = { retiredValue: () => held, dropRetired: () => { held = undefined } }
    expect(migrateScoreProvider({ service, settings, listed: LISTED, isDevEthName: () => false, now: () => 5, log: () => {} }).outcome).toBe('refused')
    expect(held).toBe('')
    service.install(installed(ATTILA_DECLARATION, SCORE_KEY, LISTED_ORIGIN))
    expect(held).toBeUndefined()
  })

  it('makes a custom provider the installed "Your provider", the only one on, with the official one installed and off, allowed in private windows', () => {
    const dir = profile()
    const service = start(dir)
    const settings = settingsHolding('https://scores.example/score')
    expect(migrate(service, settings)).toBe('custom')
    const rows = service.entries().filter((row) => row.type === 'web3-score')
    expect(rows.map((row) => [row.name, row.state, row.builtIn])).toEqual([['Attila', 'off', false], ['Your provider', 'on', false]])
    expect(rows[1]?.privateWindows).toBe(true)
    expect(rows[1]?.origin).toBe('https://scores.example')
    expect(providers(service)).toEqual(['https://scores.example/score'])
    expect(settings.dropped()).toBe(true)
  })

  it('keeps a persisted custom provider across a restart with the key gone, so the next start changes nothing', () => {
    const dir = profile()
    migrate(start(dir), settingsHolding('https://scores.example/score'))
    const again = start(dir)
    expect(providers(again)).toEqual(['https://scores.example/score'])
    const settings = settingsHolding()
    expect(migrate(again, settings)).toBe('none')
    expect(again.entries().filter((row) => row.type === 'web3-score')).toHaveLength(2)
  })

  it('does not install a provider twice when the key comes back, and turns any other provider off again', () => {
    const dir = profile()
    const service = start(dir)
    migrate(service, settingsHolding('https://scores.example/score'))
    service.change((entries) => ({ ok: true, entries: entries.map((row) => row.id === ATTILA_ID ? { ...row, state: 'on' as const } : row) }))
    expect(providers(service)).toHaveLength(2)
    expect(migrate(service, settingsHolding('https://scores.example/score'))).toBe('custom')
    expect(service.entries().filter((row) => row.type === 'web3-score')).toHaveLength(2)
    expect(providers(service)).toEqual(['https://scores.example/score'])
  })

  it.each([
    ['a name under a top-level domain the DNS holds', 'scores.example.com'],
    ['a name under a top-level domain only a name resolver serves', 'scores.sol']
  ])('keeps a provider at %s across a restart, since a declaration carries it, and drops the key', (_what, address) => {
    const dir = profile()
    const settings = settingsHolding(address)
    expect(migrate(start(dir), settings)).toBe('custom')
    expect(settings.dropped()).toBe(true)
    const again = start(dir)
    expect(providers(again)).toEqual([address])
    expect(migrate(again, settingsHolding())).toBe('none')
  })

  it('rebuilds a provider on this computer at each start and keeps the key: the registry holds it until the browser quits', () => {
    const dir = profile()
    const address = 'http://127.0.0.1:8123/score'
    const first = start(dir)
    const settings = settingsHolding(address)
    expect(migrate(first, settings)).toBe('custom')
    expect(providers(first)).toEqual([address])
    expect(settings.dropped()).toBe(false)

    const restarted = start(dir)
    expect(providers(restarted)).toEqual([])
    expect(attila(restarted).state).toBe('off')
    expect(migrate(restarted, settingsHolding(address))).toBe('custom')
    expect(providers(restarted)).toEqual([address])
  })

  it('keeps the key for an address a declaration cannot carry, since the row would not be read back at the next start', () => {
    const dir = profile()
    const service = start(dir)
    const settings = settingsHolding('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/score')
    expect(migrate(service, settings)).toBe('custom')
    expect(settings.dropped()).toBe(false)
    expect(providers(service)).toEqual(['ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/score'])
    expect(providers(start(dir))).toEqual([])
  })

  it('changes nothing for text that is no address, and keeps the key', () => {
    const service = start(profile())
    const settings = settingsHolding('not an address at all')
    expect(migrate(service, settings)).toBe('refused')
    expect(providers(service)).toEqual([ATTILA_ADDRESS])
    expect(settings.dropped()).toBe(false)
  })

  it('drops a value of another type, which is no address either', () => {
    const service = start(profile())
    const settings = settingsHolding(7)
    expect(migrate(service, settings)).toBe('none')
    expect(providers(service)).toEqual([ATTILA_ADDRESS])
    expect(settings.dropped()).toBe(true)
  })

  it('asks the providers the retired value names in a private session, and leaves the registry alone', () => {
    const dir = profile()
    start(dir)
    const service = start(dir, true)
    const none = migrateFully(service, settingsHolding(''))
    expect(none).toEqual({ outcome: 'private-session', override: [] })
    const custom = migrateFully(service, settingsHolding('https://scores.example/score'))
    expect(custom.override?.map((source) => [source.name, source.address])).toEqual([['Your provider', 'https://scores.example/score']])
    expect(migrateFully(service, settingsHolding(ATTILA_ADDRESS)).override).toBeUndefined()
    expect(migrateFully(service, settingsHolding(RELEASED_ADDRESS)).override).toBeUndefined()
    expect(migrateFully(service, settingsHolding()).override).toBeUndefined()
    expect(providers(service)).toEqual([])
  })

  describe('with a second provider of the listed package', () => {
    const SECOND_ADDRESS = 'ipfs://second.example/score'
    const SECOND: Integration = { type: 'web3-score', id: 'second', name: 'Second', address: SECOND_ADDRESS }
    const BOTH: ListedPackages = { holds: LISTED.holds, declarations: [ATTILA_DECLARATION, SECOND] }

    it('takes the address of any of them for the official provider, by where it is served and not by its id or name', () => {
      const service = start(profile(), false, [SECOND])
      const settings = settingsHolding(SECOND_ADDRESS)
      expect(migrateFully(service, settings, BOTH).outcome).toBe('default')
      expect(providers(service)).toEqual([ATTILA_ADDRESS, SECOND_ADDRESS])
      expect(settings.dropped()).toBe(true)
    })

    it('turns every one of them off for a person who asked nobody', () => {
      const service = start(profile(), false, [SECOND])
      expect(migrateFully(service, settingsHolding(''), BOTH).outcome).toBe('off')
      expect(providers(service)).toEqual([])
    })

    it('leaves the registry\'s list to a private session whose value is the address of one of them, though its registry holds neither', () => {
      const dir = profile()
      start(dir, false, [SECOND])
      const service = start(dir, true)
      expect(providers(service)).toEqual([])
      expect(migrateFully(service, settingsHolding(SECOND_ADDRESS), BOTH).override).toBeUndefined()
      expect(migrateFully(service, settingsHolding(ATTILA_ADDRESS), BOTH).override).toBeUndefined()
    })
  })

  it('takes a provider a site offered for no official one, whatever the site calls it', () => {
    const service = start(profile())
    const site: Integration = { type: 'web3-score', id: 'attila', name: 'Attila', address: 'https://site.example/score' }
    expect(service.install(installed(site, SCORE_KEY, 'https://site.example')).ok).toBe(true)
    const settings = settingsHolding('')
    expect(migrate(service, settings)).toBe('off')
    expect(service.entries().filter((row) => row.type === 'web3-score').map((row) => [row.id, row.state])).toEqual([[ATTILA_ID, 'off'], ['https://site.example#attila', 'on']])
    const another = start(profile())
    another.install(installed(site, SCORE_KEY, 'https://site.example'))
    expect(migrate(another, settingsHolding(site.address))).toBe('custom')
  })

  it('leaves a private session without the listed provider when it was not let in there, though the value names its address', () => {
    const dir = profile()
    start(dir)
    const service = start(dir, true)
    expect(providers(service)).toEqual([])
    expect(migrateFully(service, settingsHolding(ATTILA_ADDRESS)).override).toBeUndefined()
  })

  it('asks a private session what the value names when the build lists nothing that declares it', () => {
    const service = start(profile(), true)
    const { override } = migrateFully(service, settingsHolding(ATTILA_ADDRESS), { holds: () => false, declarations: [] })
    expect(override?.map((source) => source.address)).toEqual([ATTILA_ADDRESS])
  })

  it('does not drop the key in a private session', () => {
    const service = start(profile(), true)
    const settings = settingsHolding('https://scores.example/score')
    migrate(service, settings)
    expect(settings.dropped()).toBe(false)
  })

  it('lets the person take the list over when the provider is only on this computer: the key goes at their first change', () => {
    const dir = profile()
    const address = 'http://127.0.0.1:8123/score'
    let held: unknown = address
    const settings = { retiredValue: () => held, dropRetired: () => { held = undefined } }
    const first = start(dir)
    migrateScoreProvider({ service: first, settings, listed: LISTED, isDevEthName: () => false, now: () => 5, log: () => {} })
    expect(held).toBe(address)
    first.change((entries) => ({ ok: true, entries: entries.map((row) => row.id === ATTILA_ID ? { ...row, state: 'on' as const } : row) }))
    expect(held).toBeUndefined()
    const restarted = start(dir)
    migrateScoreProvider({ service: restarted, settings, listed: LISTED, isDevEthName: () => false, now: () => 5, log: () => {} })
    expect(attila(restarted).state).toBe('on')
  })
})

describe('the Web3 Score provider the settings file held, when the claim of its address scheme is not in the address bar yet', () => {
  afterEach(() => { ADDRESSES.claimSchemes([]) })

  /** What a start leaves of the providers: each row of the registry's list, and whether the settings file still holds the key. */
  const left = (service: IntegrationsService, settings: ReturnType<typeof settingsHolding>) => ({ rows: service.entries().filter((row) => row.type === 'web3-score').map((row) => [row.id, row.state]), dropped: settings.dropped() })

  it('reads the address a released profile holds as the official one before the claim, as it does after', () => {
    const before = start(profile())
    const beforeSettings = settingsHolding(RELEASED_ADDRESS)
    expect(ADDRESSES.servesScheme('ipfs')).toBe(false)
    expect(migrate(before, beforeSettings)).toBe('default')
    const release = claimPackageSchemes(IPFS_DECLARATION)
    const after = start(profile())
    const afterSettings = settingsHolding(RELEASED_ADDRESS)
    expect(migrate(after, afterSettings)).toBe('default')
    release()
    expect(left(before, beforeSettings)).toEqual(left(after, afterSettings))
  })

  it('brings a custom address of that scheme in as "Your provider" before the claim, and the claim arriving later changes nothing', () => {
    const address = 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/score'
    const service = start(profile())
    expect(migrate(service, settingsHolding(address))).toBe('custom')
    const rows = JSON.stringify(service.entries())
    const release = claimPackageSchemes(IPFS_DECLARATION)
    expect(migrate(service, settingsHolding(address))).toBe('custom')
    release()
    expect(JSON.stringify(service.entries())).toBe(rows)
    expect(providers(service)).toEqual([address])
  })

  it('reads the same address the same when the claim registers while the migration runs', () => {
    let release: (() => void) | undefined
    const service = start(profile())
    const settings = { retiredValue: () => { release = claimPackageSchemes(IPFS_DECLARATION); return RELEASED_ADDRESS }, dropRetired: () => {} }
    expect(migrateScoreProvider({ service, settings, listed: LISTED, isDevEthName: () => false, now: () => 5, log: () => {} }).outcome).toBe('default')
    release?.()
    expect(providers(service)).toEqual([ATTILA_ADDRESS])
  })

  it('refuses an address of a scheme no listed package declares and no row claims, and keeps the key', () => {
    const service = start(profile())
    const settings = settingsHolding('unlisted://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/score')
    expect(migrate(service, settings)).toBe('refused')
    expect(providers(service)).toEqual([ATTILA_ADDRESS])
    expect(settings.dropped()).toBe(false)
  })

  it('never reads a scheme the browser keeps as an address, whatever a listed package declares', () => {
    const keeps: Integration = { type: 'protocol', id: 'keeps', name: 'Keeps', schemes: ['javascript', 'data', 'file', 'about'] }
    const listed: ListedPackages = { holds: LISTED.holds, declarations: [ATTILA_DECLARATION, keeps] }
    for (const address of ['javascript://scores.example/score', 'data://scores.example/score', 'file://scores.example/score', 'about://scores.example/score']) {
      const service = start(profile())
      const settings = settingsHolding(address)
      expect(migrateFully(service, settings, listed).outcome).toBe('refused')
      expect(providers(service)).toEqual([ATTILA_ADDRESS])
      expect(settings.dropped()).toBe(false)
    }
  })

  it('leaves a private session\'s registry alone for the official address in the released form, whether or not the claim is registered', () => {
    const dir = profile()
    start(dir)
    const service = start(dir, true)
    expect(migrateFully(service, settingsHolding(RELEASED_ADDRESS)).override).toBeUndefined()
    const release = claimPackageSchemes(IPFS_DECLARATION)
    expect(migrateFully(service, settingsHolding(RELEASED_ADDRESS)).override).toBeUndefined()
    release()
  })
})

describe('the Web3 Score provider the settings file held, on a first start whose pass has not added the providers yet', () => {
  /** A registry the pass has not written yet, and the pass that adds the listed provider to it. */
  function beforeThePass (): { service: IntegrationsService, pass: () => void } {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    seedBuiltins(service, builtinEnv())
    return { service, pass: () => { service.install(installed(ATTILA_DECLARATION, SCORE_KEY, LISTED_ORIGIN)) } }
  }

  it('keeps the choice of asking nobody, brought in after the pass', async () => {
    const { service, pass } = beforeThePass()
    const settings = settingsHolding('')
    let ended: () => void = () => {}
    const firstPass = new Promise<void>((resolve) => { ended = resolve })
    const brought = afterFirstPass(Promise.resolve(), firstPass, () => { migrate(service, settings) })
    pass()
    ended()
    await brought
    expect(attila(service).state).toBe('off')
    expect(providers(service)).toEqual([])
    expect(settings.dropped()).toBe(true)
  })

  it('would lose that choice brought in before the pass, whose first change ends the key\'s hold', () => {
    const { service, pass } = beforeThePass()
    const settings = settingsHolding('')
    expect(migrate(service, settings)).toBe('refused')
    pass()
    expect(settings.dropped()).toBe(true)
    expect(attila(service).state).toBe('on')
  })
})
