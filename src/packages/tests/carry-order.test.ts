import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../broker/policy/principal.js'
import { clearHostOffers, hostOfferOf } from '../../main/integration-host/host-offer-hook.js'
import { checkedHostSpec, installedHostSpec } from '../../main/integration-host/installed-host-spec.js'
import { grantFor, installed, seeded } from '../../main/integrations/tests/support.js'
import type { LoaderStorage } from '../../loader/index.js'
import type { HostOffer } from '../../main/integration-host/host-offer.js'
import { originOf } from '../../main/integrations/install-entry-points.js'
import { lendEarlierSettings } from '../preinstalled.js'
import type { CarryInputs } from '../preinstalled.js'
import { HELIOS_DECLARATION, HELIOS_DECLARATION_ID } from '../helios/integration/declaration.js'
import { HELIOS_PACKET } from '../helios/main/index.js'

const PRINCIPAL = integrationPrincipal(originOf(HELIOS_PACKET), HELIOS_DECLARATION_ID) as string

afterEach(() => {
  clearHostOffers()
})

/** Settings an earlier version kept: the person's own servers. No row is given, as before the standards have installed. */
const inputs: CarryInputs = {
  isPrivate: false,
  folder: '/no-profile', vault: () => ({ read: async () => ({ state: 'none' as const }), has: () => false, remove: async () => {} }), chosen: () => [], retireRows: () => {}, broker: () => undefined, registry: () => undefined,
  settings: { get: (key) => ({ 'web3.ethServers': 'custom', 'web3.ethRpcs': 'https://rpc.example.com/key', 'web3.ethBeacon': '', 'web3.gnosisServers': 'orivon', 'web3.gnosisRpcs': '', 'web3.gnosisBeacon': '', 'web3.nodeLightClient': true, 'web3.lightClient': true, 'web3.lightClientCarried': false })[key], reset: () => {}, set: () => {}, loaded: () => true, onChange: () => {}, retiredValue: () => undefined, dropRetired: () => {} },
  say: () => {},
  refuse: () => {},
  note: () => {},
  rows: () => [],
  switchOff: () => false
}

describe('the lend of an earlier version\'s settings, and the host that must find it', () => {
  it('is complete from the lend alone: no row and no installed standards are needed for a host to read the offer, and before it a host finds none', async () => {
    expect(hostOfferOf(PRINCIPAL)).toBeUndefined()
    lendEarlierSettings(inputs)
    const make = hostOfferOf(PRINCIPAL)
    expect(make).toBeTypeOf('function')
    const offer = await make?.() as HostOffer | undefined
    expect(offer?.offered.files).toEqual([])
    expect(Object.keys(offer?.offered.values ?? {})).toHaveLength(1)
  })

  it('lends nothing in a private session, where nothing is carried', () => {
    lendEarlierSettings({ ...inputs, isPrivate: true })
    expect(hostOfferOf(PRINCIPAL)).toBeUndefined()
  })

  it('runs in the boot before the standards install, which is what can start a host, and the switch after it, which needs the rows', () => {
    const boot = readFileSync(new URL('../../main/index.ts', import.meta.url), 'utf8')
    const lend = boot.indexOf('lendEarlierSettings(')
    const install = boot.indexOf('installStandards(ctx')
    const switches = boot.indexOf('carryOn()')
    expect(lend).toBeGreaterThan(-1)
    expect(lend).toBeLessThan(install)
    expect(install).toBeLessThan(switches)
  })

  it('carries the switch only after the stores are read, since before that every setting reads as its default and the earlier switch is not there to carry', () => {
    const boot = readFileSync(new URL('../../main/index.ts', import.meta.url), 'utf8')
    const load = boot.indexOf('shell.settings.load()')
    const loaded = boot.indexOf("markStartup('storesLoaded')")
    const switches = boot.indexOf('carryOn()')
    expect(load).toBeGreaterThan(-1)
    expect(load).toBeLessThan(loaded)
    expect(loaded).toBeLessThan(switches)
  })

  it('is carried again as each pass that adds the packets ends, which the install subsystem tells at the end of the first pass and of each round that tries again', () => {
    const boot = readFileSync(new URL('../../main/index.ts', import.meta.url), 'utf8')
    expect(boot).toContain('const carryOn = alsoAfterEachPass(lendEarlierSettings(')
    const subsystem = readFileSync(new URL('../../main/install/integration-install-subsystem.ts', import.meta.url), 'utf8')
    expect(subsystem).toMatch(/const switchOff = \(results[^\n]*\n\s+try \{\n[^\n]*switchOffNamed\([^\n]*\n\s+\} finally \{\n\s+preinstallPassEnded\(\)/)
  })

  it('is given the settings store\'s own word on whether it is read, which the carry waits for', () => {
    const boot = readFileSync(new URL('../../main/index.ts', import.meta.url), 'utf8')
    expect(boot).toContain('loaded: () => shell.settings.isLoaded()')
  })
})

describe('the host of the light client: the lend before any spec of it is built', () => {
  const ORIGIN = originOf(HELIOS_PACKET)
  const HASH = 'c'.repeat(64)
  const BUNDLES = {} as unknown as LoaderStorage
  const entries = seeded(installed(HELIOS_DECLARATION, 'ETH_NET_0_1', ORIGIN))
  const grant = grantFor(HELIOS_DECLARATION, ORIGIN, { bundleHash: HASH })
  /** The spec the host of the installed package starts from, built as the pool builds it at a start. */
  const specNow = (): ReturnType<typeof installedHostSpec> => installedHostSpec({ entries: () => entries, grants: { get: (who: string) => who === PRINCIPAL ? grant : undefined } } as unknown as Parameters<typeof installedHostSpec>[0], BUNDLES, PRINCIPAL, () => [], true)

  it('is started from a spec that holds the lent offer only when it is built after the lend, which is why nothing may build one before', () => {
    expect(specNow()?.source).not.toHaveProperty('offer')
    lendEarlierSettings(inputs)
    expect(specNow()?.source).toHaveProperty('offer')
  })

  it('is never started by an install: the host an install tests carries no offer, so no host of the package finds the door before the lend', () => {
    const spec = checkedHostSpec(ORIGIN, HELIOS_DECLARATION, BUNDLES, HASH)
    expect(spec).not.toBeNull()
    expect(spec?.kind).toBe('install-check')
    expect(spec?.source).not.toHaveProperty('offer')
    lendEarlierSettings(inputs)
    expect(checkedHostSpec(ORIGIN, HELIOS_DECLARATION, BUNDLES, HASH)?.source).not.toHaveProperty('offer')
  })
})
