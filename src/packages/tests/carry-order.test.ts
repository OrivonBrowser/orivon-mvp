import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../broker/policy/principal.js'
import { clearHostOffers, hostOfferOf } from '../../main/integration-host/host-offer-hook.js'
import type { HostOffer } from '../../main/integration-host/host-offer.js'
import { originOf } from '../../main/preinstalled/snapshot.js'
import { lendEarlierSettings } from '../preinstalled.js'
import type { CarryInputs } from '../preinstalled.js'
import { HELIOS_DECLARATION_ID } from '../helios/integration/declaration.js'
import { HELIOS_PACKET } from '../helios/main/index.js'

const PRINCIPAL = integrationPrincipal(originOf(HELIOS_PACKET), HELIOS_DECLARATION_ID) as string

afterEach(() => {
  clearHostOffers()
})

/** Settings an earlier version kept: the person's own servers. No row is given, as before the standards have installed. */
const inputs: CarryInputs = {
  isPrivate: false,
  settings: { get: (key) => ({ 'web3.ethServers': 'custom', 'web3.ethRpcs': 'https://rpc.example.com/key', 'web3.ethBeacon': '', 'web3.lightClient': true, 'web3.lightClientCarried': false })[key], reset: () => {}, set: () => {} },
  say: () => {},
  refuse: () => {},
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
})
