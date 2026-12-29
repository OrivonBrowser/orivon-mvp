import { afterEach, describe, expect, it } from 'vitest'
import { clearHostOffers, hostOfferOf, hostValuesOf } from '../../../../main/integration-host/host-offer-hook.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { notePageAsked, noteProxySignIn } from '../../../../main/integration-host/pages-asked.js'
import { ASKED_VALUE, SIGNED_IN_VALUE } from '../../integration/asked.js'
import { HELD_VALUE, chainsOfText } from '../../integration/held.js'
import { HELIOS_DECLARATION_ID } from '../../integration/declaration.js'
import { HELIOS_PACKET, lendHeliosSettings } from '../index.js'
import type { HeliosInputs } from '../index.js'
import type { EarlierKey } from '../carry.js'
import { heldChainsOf } from '../hold.js'

const ORIGIN = originOf(HELIOS_PACKET)
const PRINCIPAL = integrationPrincipal(ORIGIN, HELIOS_DECLARATION_ID) as string
const ETHEREUM: readonly EarlierKey[] = ['web3.ethServers', 'web3.ethRpcs', 'web3.ethBeacon']
const GNOSIS: readonly EarlierKey[] = ['web3.gnosisServers', 'web3.gnosisRpcs', 'web3.gnosisBeacon']

afterEach(() => {
  clearHostOffers()
})

function lend (heldKeys: readonly EarlierKey[] | undefined, isPrivate: boolean): void {
  const inputs: HeliosInputs = {
    isPrivate,
    settings: { get: () => '', reset: () => {}, set: () => {}, loaded: () => true, onChange: () => {}, ...(heldKeys === undefined ? {} : { held: (key: EarlierKey) => heldKeys.includes(key) }) },
    say: () => {},
    refuse: () => {},
    note: () => {},
    rows: () => [],
    switchOff: () => true
  }
  lendHeliosSettings(inputs)
}

const lentText = (): string | undefined => hostValuesOf(PRINCIPAL)?.()[HELD_VALUE]

describe('the choice of servers a process is held to, lent to the package\'s page', () => {
  it('names the chains whose servers the process is held to, as a private window held to Nym is held to Orivon\'s for both', () => {
    lend([...ETHEREUM, ...GNOSIS], true)
    expect(chainsOfText(lentText())).toEqual(new Set(['ethereum', 'gnosis']))
  })

  it('names one chain when only its settings are held, and a chain of which any one setting is held', () => {
    lend(GNOSIS, true)
    expect(chainsOfText(lentText())).toEqual(new Set(['gnosis']))
    clearHostOffers()
    lend(['web3.ethBeacon'], true)
    expect(chainsOfText(lentText())).toEqual(new Set(['ethereum']))
  })

  it('names no chain where nothing is held, in a private window or not, so the page reads a choice nobody holds', () => {
    lend([], true)
    expect(lentText()).toBeUndefined()
    clearHostOffers()
    lend(undefined, false)
    expect(lentText()).toBeUndefined()
  })

  it('lends the number of pages the person has asked for, as it stands at each ask', () => {
    lend([], false)
    const before = Number(hostValuesOf(PRINCIPAL)?.()[ASKED_VALUE])
    notePageAsked()
    expect(Number(hostValuesOf(PRINCIPAL)?.()[ASKED_VALUE])).toBe(before + 1)
  })

  it('lends the number of sign-ins given to the system\'s proxy beside it', () => {
    lend([], false)
    const before = Number(hostValuesOf(PRINCIPAL)?.()[SIGNED_IN_VALUE])
    noteProxySignIn()
    expect(Number(hostValuesOf(PRINCIPAL)?.()[SIGNED_IN_VALUE])).toBe(before + 1)
  })

  it('still carries nothing into a private window: no offer of the earlier servers is lent there', () => {
    lend([...ETHEREUM, ...GNOSIS], true)
    expect(hostOfferOf(PRINCIPAL)).toBeUndefined()
  })

  it('reads the held settings at each ask', () => {
    const held: EarlierKey[] = [...GNOSIS]
    lend(held, true)
    expect(chainsOfText(lentText())).toEqual(new Set(['gnosis']))
    held.push(...ETHEREUM)
    expect(chainsOfText(lentText())).toEqual(new Set(['ethereum', 'gnosis']))
    expect(heldChainsOf({ held: (key) => held.includes(key) })).toEqual(['ethereum', 'gnosis'])
  })
})
