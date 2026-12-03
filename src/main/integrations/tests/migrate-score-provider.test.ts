import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { ATTILA_DECLARATION, ATTILA_ROW_ID, COMPONENTS_ORIGIN } from '../../../packages/components/integration/declaration.js'
import { scoreSourcesOf, scoresSource } from '../builtins/scores.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { migrateScoreProvider } from '../migrate-score-provider.js'
import { builtinEnv, seedBuiltins } from '../seed-builtins.js'
import { profile } from './support.js'

const ATTILA_ID = ATTILA_ROW_ID
const ATTILA_ADDRESS = ATTILA_DECLARATION.address

/** The key the settings file still holds, and what `SettingsStore` does with it. */
function settingsHolding (value?: unknown): { retiredValue: () => unknown, dropRetired: () => void, dropped: () => boolean } {
  let held = value
  let dropped = false
  return { retiredValue: () => held, dropRetired: () => { held = undefined; dropped = true }, dropped: () => dropped }
}

/** A start of the browser over the profile folder `userData`: the registry read from disk, the built-ins seeded. */
function start (userData: string, privateSession = false): IntegrationsService {
  const service = createIntegrationsService({ userData, privateSession, log: () => {} })
  seedBuiltins(service, builtinEnv())
  return service
}

const migrateFully = (service: IntegrationsService, settings: ReturnType<typeof settingsHolding>) => migrateScoreProvider({ service, settings, isDevEthName: () => false, now: () => 5, log: () => {} })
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

  it('makes a custom provider the installed "Your provider", the only one on, with the official one installed and off, allowed in private windows', () => {
    const dir = profile()
    const service = start(dir)
    const settings = settingsHolding('https://scores.example/score')
    expect(migrate(service, settings)).toBe('custom')
    const rows = service.entries().filter((row) => row.type === 'web3-score')
    expect(rows.map((row) => [row.name, row.state, row.builtIn])).toEqual([['Attila', 'off', true], ['Your provider', 'on', false]])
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
    expect(migrateFully(service, settingsHolding()).override).toBeUndefined()
    expect(providers(service)).toEqual([ATTILA_ADDRESS])
  })

  describe('with a second provider the browser\'s own files serve', () => {
    const SECOND_ADDRESS = 'ipfs://second.example/score'
    const SECOND: Integration = { type: 'web3-score', id: 'second', name: 'Second', address: SECOND_ADDRESS }

    /** The rows the browser ships for providers, and one more of its own under another id and address. */
    function startWithTwo (privateSession = false): IntegrationsService {
      const service = createIntegrationsService({ userData: profile(), privateSession, log: () => {} })
      const [first] = scoresSource()
      if (first === undefined) throw new Error('the browser ships no provider')
      service.seedBuiltIns([...scoresSource(), { ...first, id: 'builtin:second', name: SECOND.name, hosted: { origin: COMPONENTS_ORIGIN, declaration: SECOND, declarationHash: declarationHashOf(SECOND) } }])
      return service
    }

    it('takes the address of any of them for the official provider, by where it is served and not by its id or name', () => {
      const service = startWithTwo()
      const settings = settingsHolding(SECOND_ADDRESS)
      expect(migrate(service, settings)).toBe('default')
      expect(providers(service)).toEqual([ATTILA_ADDRESS, SECOND_ADDRESS])
      expect(settings.dropped()).toBe(true)
    })

    it('turns every one of them off for a person who asked nobody', () => {
      const service = startWithTwo()
      expect(migrate(service, settingsHolding(''))).toBe('off')
      expect(providers(service)).toEqual([])
    })

    it('leaves the registry\'s list to a private session whose value is the address of one of them', () => {
      expect(migrateFully(startWithTwo(true), settingsHolding(SECOND_ADDRESS)).override).toBeUndefined()
    })
  })

  it('leaves a private session without the official provider when the person kept it out of private windows, though the value names its address', () => {
    const dir = profile()
    start(dir).setPrivateWindows(ATTILA_ID, false)
    const service = start(dir, true)
    expect(providers(service)).toEqual([])
    expect(migrateFully(service, settingsHolding(ATTILA_ADDRESS)).override).toBeUndefined()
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
    migrateScoreProvider({ service: first, settings, isDevEthName: () => false, now: () => 5, log: () => {} })
    expect(held).toBe(address)
    first.change((entries) => ({ ok: true, entries: entries.map((row) => row.id === ATTILA_ID ? { ...row, state: 'on' as const } : row) }))
    expect(held).toBeUndefined()
    const restarted = start(dir)
    migrateScoreProvider({ service: restarted, settings, isDevEthName: () => false, now: () => 5, log: () => {} })
    expect(attila(restarted).state).toBe('on')
  })
})
