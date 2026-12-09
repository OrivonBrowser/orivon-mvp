import { afterEach, describe, expect, it } from 'vitest'
import { forgetSecrets, noteSecret, scrub } from '../../../../main/diagnostics/secret-scrub.js'
import { clearHostOffers, hostOfferOf } from '../../../../main/integration-host/host-offer-hook.js'
import type { HostOffer, OfferMaker } from '../../../../main/integration-host/host-offer.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { HELIOS_DECLARATION_ID } from '../../integration/declaration.js'
import { HELIOS_PACKET, lendHeliosSettings, noteHeliosServers } from '../index.js'
import type { HeliosInputs } from '../index.js'
import { noteEarlierServers } from '../carry.js'
import type { EarlierKey } from '../carry.js'

// What keeps a key out of the log while the browser still holds the addresses an earlier version kept for Helios' servers: the settings file keeps them until the package's page confirms that it holds them
// (and for good after a carry that failed), so each address with a key in it is noted for the scrub from the lend, once the settings are read, at each change, and whenever an offer is made of them.

const KEY = 'FAKE-KEY-0123456789abcdef'
const INFURA = `https://mainnet.infura.io/v3/${KEY}`
const GNOSIS = `https://gnosis.example.com/v3/${KEY}`
const LOCAL = `http://127.0.0.1:8545/v3/${KEY}`
const HOME = 'http://192.168.1.20:8545'
const ORIGIN = originOf(HELIOS_PACKET)
const PRINCIPAL = integrationPrincipal(ORIGIN, HELIOS_DECLARATION_ID) as string

const DEFAULTS: Record<EarlierKey, string | boolean> = { 'web3.ethServers': 'orivon', 'web3.ethRpcs': '', 'web3.ethBeacon': '', 'web3.gnosisServers': 'orivon', 'web3.gnosisRpcs': '', 'web3.gnosisBeacon': '', 'web3.nodeLightClient': true, 'web3.lightClient': true, 'web3.lightClientCarried': false }

afterEach(() => {
  forgetSecrets()
  clearHostOffers()
})

/** The settings an earlier version left, readable and changeable, with the listeners a change tells; and what was noted, in order. */
function profile (held: Partial<Record<EarlierKey, string | boolean>> = {}, isPrivate = false) {
  const values = { ...DEFAULTS, ...held }
  const listeners: Array<(key: string) => void> = []
  const noted: Array<[string, string]> = []
  const inputs: HeliosInputs = {
    isPrivate,
    settings: {
      get: (key) => values[key],
      reset: (key) => { values[key] = DEFAULTS[key]; for (const listener of listeners) listener(key) },
      set: (key, value) => { values[key] = value },
      loaded: () => true,
      onChange: (listener) => { listeners.push(listener) }
    },
    say: () => {},
    refuse: () => {},
    note: (secret, shown) => { noted.push([secret, shown]); noteSecret(secret, shown) },
    rows: () => [],
    switchOff: () => true
  }
  /** What the person does in the file or the settings after the start. */
  const change = (key: EarlierKey, value: string): void => { values[key] = value; for (const listener of listeners) listener(key) }
  return { values, noted, inputs, change }
}

const secretsOf = (noted: ReadonlyArray<[string, string]>): string[] => noted.map(([secret]) => secret)
const offerOf = async (): Promise<HostOffer> => await (hostOfferOf(PRINCIPAL) as OfferMaker)() as HostOffer

describe('noteEarlierServers', () => {
  function noted (held: Partial<Record<EarlierKey, string | boolean>>): Array<[string, string]> {
    const seen: Array<[string, string]> = []
    const values = { ...DEFAULTS, ...held }
    noteEarlierServers({ get: (key) => values[key] }, (secret, shown) => { seen.push([secret, shown]) })
    return seen
  }

  it('notes nothing while the settings are at their defaults', () => {
    expect(noted({})).toEqual([])
  })

  it('notes every part of the person\'s addresses that would give a key away, each with what shows in its place', () => {
    const seen = noted({ 'web3.ethRpcs': INFURA, 'web3.ethBeacon': `https://beacon.example.com/${KEY}2` })
    expect(seen).toContainEqual([INFURA, 'https://mainnet.infura.io/••••'])
    expect(seen).toContainEqual([`/v3/${KEY}`, '••••'])
    expect(seen).toContainEqual([KEY, '••••'])
    expect(seen).toContainEqual([`https://beacon.example.com/${KEY}2`, 'https://beacon.example.com/••••'])
  })

  it('notes the servers of Gnosis Chain as it notes Ethereum\'s', () => {
    const seen = noted({ 'web3.gnosisRpcs': GNOSIS, 'web3.gnosisBeacon': `https://gnosis-beacon.example.com/${KEY}3` })
    expect(seen).toContainEqual([GNOSIS, 'https://gnosis.example.com/••••'])
    expect(seen).toContainEqual([KEY, '••••'])
    expect(seen).toContainEqual([`https://gnosis-beacon.example.com/${KEY}3`, 'https://gnosis-beacon.example.com/••••'])
  })

  it('notes the address of a server the person typed even when the choice now is Orivon\'s: what they typed stays out of the log', () => {
    expect(secretsOf(noted({ 'web3.ethServers': 'orivon', 'web3.ethRpcs': INFURA }))).toContain(KEY)
    expect(secretsOf(noted({ 'web3.gnosisServers': 'orivon', 'web3.gnosisRpcs': GNOSIS }))).toContain(KEY)
  })

  it('shows an address typed with a trailing slash masked too, however the log spells it', () => {
    const seen = noted({ 'web3.ethRpcs': `${INFURA}/` })
    expect(seen).toContainEqual([`${INFURA}/`, 'https://mainnet.infura.io/••••'])
    expect(seen).toContainEqual([INFURA, 'https://mainnet.infura.io/••••'])
  })

  it('notes a local address with a key too, and a plain one not at all', () => {
    expect(noted({ 'web3.ethRpcs': LOCAL })).toContainEqual([LOCAL, 'http://127.0.0.1:8545/••••'])
    expect(noted({ 'web3.ethRpcs': HOME })).toEqual([])
  })

  it('reads each line of a list of addresses, and notes none of a value that is not text', () => {
    expect(secretsOf(noted({ 'web3.ethRpcs': `https://one.example.com/free\n  ${INFURA}  \n` }))).toContain(KEY)
    expect(noted({ 'web3.ethRpcs': true })).toEqual([])
  })

  describe('an address with an ordinary path, such as a public server\'s', () => {
    const ANKR = 'https://rpc.ankr.com/eth'

    it('notes the address and not the path, which a key is not', () => {
      expect(noted({ 'web3.ethRpcs': ANKR })).toEqual([[ANKR, 'https://rpc.ankr.com/••••']])
    })

    it('leaves the lines about other servers readable once it is noted', () => {
      noteEarlierServers({ get: (key) => ({ ...DEFAULTS, 'web3.ethRpcs': ANKR })[key] }, noteSecret)
      const line = 'GET https://ethereum-beacon-api.publicnode.com/eth/v1/beacon/headers/finalized failed; fallback https://eth.drpc.org; /ethers/lib'
      expect(scrub(line)).toBe(line)
      expect(scrub(`fetch ${ANKR} failed`)).toBe('fetch https://rpc.ankr.com/•••• failed')
    })
  })
})

describe('the earlier servers\' keys, kept out of the log until the carry confirms', () => {
  it('notes a key when the settings are lent and, once the file is read, again: before that every setting reads as its default', () => {
    const { values, noted, inputs } = profile()
    lendHeliosSettings(inputs)
    expect(noted).toEqual([])
    // The settings file is read.
    values['web3.ethServers'] = 'custom'
    values['web3.ethRpcs'] = INFURA
    expect(scrub(`failed: ${INFURA}`)).toContain(KEY)
    noteHeliosServers(inputs)
    expect(secretsOf(noted)).toContain(KEY)
    expect(scrub(`failed: ${INFURA} (${KEY})`)).not.toContain(KEY)
  })

  it('notes a key the settings already hold at the lend', () => {
    const { noted, inputs } = profile({ 'web3.ethServers': 'custom', 'web3.ethRpcs': INFURA, 'web3.gnosisServers': 'custom', 'web3.gnosisRpcs': GNOSIS })
    lendHeliosSettings(inputs)
    expect(secretsOf(noted).filter((secret) => secret === KEY).length).toBeGreaterThanOrEqual(2)
    expect(scrub(`asked ${GNOSIS}`)).toBe('asked https://gnosis.example.com/••••')
  })

  it('has it noted before the page confirms: the offer holds the addresses, and the settings still do', async () => {
    const { values, noted, inputs } = profile({ 'web3.ethServers': 'custom', 'web3.ethRpcs': INFURA })
    lendHeliosSettings(inputs)
    const before = noted.length
    const offer = await offerOf()
    expect(noted.length).toBeGreaterThan(before)
    expect(secretsOf(noted)).toContain(KEY)
    expect(offer.offered.values).not.toEqual({})
    expect(values['web3.ethRpcs']).toBe(INFURA)
    expect(scrub(`the settings hold ${INFURA}`)).not.toContain(KEY)
  })

  it('keeps it noted, and the addresses where they were, after a carry the page did not finish', async () => {
    const { values, noted, inputs, change } = profile({ 'web3.ethServers': 'custom', 'web3.ethRpcs': INFURA })
    lendHeliosSettings(inputs)
    await (await offerOf()).imported({ ok: false })
    expect(values['web3.ethRpcs']).toBe(INFURA)
    expect(scrub(`still ${INFURA}`)).toBe('still https://mainnet.infura.io/••••')
    // A later change of the addresses is noted as the first was.
    const later = `https://later.example.com/v3/${KEY}-later`
    change('web3.ethRpcs', later)
    expect(secretsOf(noted)).toContain(later)
    expect(scrub(`now ${later}`)).toBe('now https://later.example.com/••••')
  })

  it('stays noted once the carry confirms and the browser forgets its copy: a line printed later is scrubbed too', async () => {
    const { values, inputs } = profile({ 'web3.ethServers': 'custom', 'web3.ethRpcs': INFURA })
    lendHeliosSettings(inputs)
    await (await offerOf()).imported({ ok: true, files: [] })
    expect(values['web3.ethRpcs']).toBe('')
    expect(scrub(`a late line about ${INFURA}`)).toBe('a late line about https://mainnet.infura.io/••••')
  })

  it('notes an address changed after the lend, for either chain, and not at a change of another setting', () => {
    const { noted, inputs, change } = profile()
    lendHeliosSettings(inputs)
    change('web3.gnosisRpcs', GNOSIS)
    expect(secretsOf(noted)).toContain(KEY)
    const count = noted.length
    change('web3.nodeLightClient', 'off')
    expect(noted.length).toBe(count)
    forgetSecrets()
    change('web3.ethBeacon', `https://beacon.example.com/${KEY}2`)
    expect(scrub(`beacon https://beacon.example.com/${KEY}2`)).toBe('beacon https://beacon.example.com/••••')
  })

  it('notes them in a private session too, which carries nothing and forgets nothing', () => {
    const { noted, inputs, change } = profile({ 'web3.ethServers': 'custom', 'web3.ethRpcs': INFURA }, true)
    lendHeliosSettings(inputs)
    expect(hostOfferOf(PRINCIPAL)).toBeUndefined()
    expect(secretsOf(noted)).toContain(KEY)
    change('web3.gnosisRpcs', GNOSIS)
    expect(scrub(`asked ${GNOSIS}`)).toBe('asked https://gnosis.example.com/••••')
  })
})
