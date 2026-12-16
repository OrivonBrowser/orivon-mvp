import { afterEach, describe, expect, it } from 'vitest'
import { clearReportSections, packageSections } from '../../../../main/diagnostics/package-sections.js'
import { clearHostOffers, hostOfferOf } from '../../../../main/integration-host/host-offer-hook.js'
import type { HostOffer, OfferMaker } from '../../../../main/integration-host/host-offer.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { GNOSIS_VALUE, SETTINGS_VALUE } from '../../integration/carry.js'
import { HELIOS_DECLARATION_ID } from '../../integration/declaration.js'
import { HELIOS_PACKET, carryHeliosSwitch, lendHeliosSettings } from '../index.js'
import type { HeliosInputs } from '../index.js'
import type { EarlierKey, SwitchRow } from '../carry.js'

const DEFAULTS: Record<EarlierKey, string | boolean> = { 'web3.ethServers': 'orivon', 'web3.ethRpcs': '', 'web3.ethBeacon': '', 'web3.gnosisServers': 'orivon', 'web3.gnosisRpcs': '', 'web3.gnosisBeacon': '', 'web3.nodeLightClient': true, 'web3.lightClient': true, 'web3.lightClientCarried': false }
const ORIGIN = originOf(HELIOS_PACKET)
const PRINCIPAL = integrationPrincipal(ORIGIN, HELIOS_DECLARATION_ID) as string

afterEach(() => {
  clearHostOffers()
  clearReportSections()
})

/** What core does at a start, in its order: the lend, then (the standards having installed) the switch. */
function installHeliosPackage (inputs: HeliosInputs): void {
  lendHeliosSettings(inputs)
  carryHeliosSwitch(inputs)
}

const ROW: SwitchRow = { id: `${ORIGIN}#helios`, key: 'ETH_NET_0_1', origin: ORIGIN, builtIn: false }

function install (held: Partial<Record<EarlierKey, string | boolean>> = {}, isPrivate = false, rows: readonly SwitchRow[] = [ROW], loaded = true): { readonly values: Record<EarlierKey, string | boolean>, readonly said: string[], readonly refused: string[], readonly resets: EarlierKey[], readonly sets: EarlierKey[], readonly switched: string[] } {
  const values = { ...DEFAULTS, ...held }
  const said: string[] = []
  const refused: string[] = []
  const resets: EarlierKey[] = []
  const sets: EarlierKey[] = []
  const switched: string[] = []
  installHeliosPackage({
    isPrivate,
    settings: { get: (key) => values[key], reset: (key) => { resets.push(key); values[key] = DEFAULTS[key] }, set: (key, value) => { sets.push(key); values[key] = value }, loaded: () => loaded, onChange: () => {} },
    say: (line) => { said.push(line) },
    refuse: (why) => { refused.push(why) },
    note: () => {},
    rows: () => rows,
    switchOff: (row) => { switched.push(row.id); return true }
  })
  return { values, said, refused, resets, sets, switched }
}

const makerOf = (): OfferMaker => hostOfferOf(PRINCIPAL) as OfferMaker
const offerOf = async (): Promise<HostOffer | undefined> => (await makerOf()()) as HostOffer | undefined
const settingsOf = (offer: HostOffer): Record<string, unknown> => JSON.parse(offer.offered.values[SETTINGS_VALUE] as string) as Record<string, unknown>

describe('the earlier server settings, lent to the package\'s page', () => {
  it('lends the page of the package\'s principal an offer, and offers nothing while the three settings are at their defaults', async () => {
    install()
    expect(makerOf()).toBeTypeOf('function')
    expect(await offerOf()).toBeUndefined()
  })

  it('offers the settings the person chose, with no file, and carries the addresses the package reaches', async () => {
    install({ 'web3.ethServers': 'custom', 'web3.ethRpcs': 'https://rpc.example.com/key\nhttp://127.0.0.1:8545', 'web3.ethBeacon': 'https://beacon.example.com' })
    const offer = await offerOf() as HostOffer
    expect(offer.offered.files).toEqual([])
    expect(settingsOf(offer)).toEqual({ choice: 'custom', rpcs: 'https://rpc.example.com/key\nhttp://127.0.0.1:8545', beacon: 'https://beacon.example.com', pending: [], skipped: [] })
  })

  it('names a server on a home network by its masked form, does not carry it, and carries the others', async () => {
    install({ 'web3.ethServers': 'custom', 'web3.ethRpcs': 'http://192.168.1.20:8545/secret-key-1234\nhttps://rpc.example.com/key' })
    const offer = await offerOf() as HostOffer
    const text = offer.offered.values[SETTINGS_VALUE] as string
    expect(settingsOf(offer)).toMatchObject({ rpcs: 'https://rpc.example.com/key', pending: [], skipped: ['http://192.168.1.20:8545/••••'] })
    expect(text).not.toContain('secret-key-1234')
    expect(text).not.toContain('192.168.1.20:8545/secret')
  })

  it('has a choice wait when a field the person filled ends empty: no execution server reached, or the beacon server not', async () => {
    install({ 'web3.ethServers': 'custom', 'web3.ethRpcs': 'http://192.168.1.20:8545', 'web3.ethBeacon': 'http://10.0.0.4:5052' })
    expect(settingsOf(await offerOf() as HostOffer)).toMatchObject({ rpcs: '', beacon: '', pending: ['execution', 'beacon'], skipped: ['http://192.168.1.20:8545', 'http://10.0.0.4:5052'] })
    clearHostOffers()
    install({ 'web3.ethServers': 'custom', 'web3.ethRpcs': 'https://rpc.example.com/key', 'web3.ethBeacon': 'http://10.0.0.4:5052' })
    expect(settingsOf(await offerOf() as HostOffer)).toMatchObject({ pending: ['beacon'] })
  })

  it('has nothing wait for settings kept under the choice of Orivon\'s servers, and carries what they hold', async () => {
    install({ 'web3.ethRpcs': 'http://192.168.1.20:8545', 'web3.ethBeacon': 'https://beacon.example.com' })
    expect(settingsOf(await offerOf() as HostOffer)).toMatchObject({ choice: 'orivon', beacon: 'https://beacon.example.com', pending: [], skipped: ['http://192.168.1.20:8545'] })
  })

  it('forgets the browser\'s copy only after the page says it holds the settings, and a second offer is then none', async () => {
    const { values, said, refused, resets } = install({ 'web3.ethServers': 'custom', 'web3.ethRpcs': 'https://rpc.example.com/key' })
    const offer = await offerOf() as HostOffer
    expect(resets).toEqual([])
    await offer.imported({ ok: true, files: [] })
    expect(resets).toEqual(['web3.ethServers', 'web3.ethRpcs', 'web3.ethBeacon', 'web3.gnosisServers', 'web3.gnosisRpcs', 'web3.gnosisBeacon'])
    expect(values['web3.ethRpcs']).toBe('')
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('1 servers, 0 not carried')
    expect(said[0]).not.toContain('example.com')
    expect(refused).toEqual([])
    expect(await offerOf()).toBeUndefined()
  })

  it('offers Gnosis Chain\'s servers as a text of their own, names the ones it cannot reach by their masked form, and forgets all six settings once the page holds them', async () => {
    const { values, resets, said } = install({ 'web3.gnosisServers': 'custom', 'web3.gnosisRpcs': 'https://rpc.gnosischain.com/key\nhttp://192.168.1.20:8545' })
    const offer = await offerOf() as HostOffer
    expect(JSON.parse(offer.offered.values[GNOSIS_VALUE] as string)).toEqual({ choice: 'custom', rpcs: 'https://rpc.gnosischain.com/key', beacon: '', pending: [] })
    expect(settingsOf(offer)).toMatchObject({ choice: 'orivon', rpcs: '', beacon: '' })
    expect(settingsOf(offer).skipped).toHaveLength(1)
    await offer.imported({ ok: true, files: [] })
    expect(resets).toEqual(['web3.ethServers', 'web3.ethRpcs', 'web3.ethBeacon', 'web3.gnosisServers', 'web3.gnosisRpcs', 'web3.gnosisBeacon'])
    expect(values['web3.gnosisServers']).toBe('orivon')
    expect(said[0]).toContain('1 servers, 1 not carried')
    expect(said[0]).not.toContain('gnosischain.com')
  })

  it('names the partial carry in the report, with a reason and no address', async () => {
    const { refused, said } = install({ 'web3.ethServers': 'custom', 'web3.ethRpcs': 'http://192.168.1.20:8545' })
    await (await offerOf() as HostOffer).imported({ ok: true, files: [] })
    expect(refused).toEqual(['carry-partial'])
    expect(said[0]).toContain('0 servers, 1 not carried')
  })

  it('keeps the browser\'s copy when the page did not import, says why, and offers again at the next start', async () => {
    const { values, resets, refused } = install({ 'web3.ethServers': 'custom', 'web3.ethRpcs': 'https://rpc.example.com/key' })
    await (await offerOf() as HostOffer).imported({ ok: false })
    expect(resets).toEqual([])
    expect(refused).toEqual(['page-did-not-import'])
    expect(values['web3.ethRpcs']).toBe('https://rpc.example.com/key')
    expect(await offerOf()).toBeDefined()
  })

  it('keeps the browser\'s copy when the page says it holds files that were never offered', async () => {
    const { resets, refused } = install({ 'web3.ethServers': 'custom', 'web3.ethRpcs': 'https://rpc.example.com/key' })
    await expect((await offerOf() as HostOffer).imported({ ok: true, files: [{ path: 'x', size: 1 }] })).rejects.toThrow()
    expect(resets).toEqual([])
    expect(refused).toEqual(['page-files-differ'])
  })

  it('reads a setting that is not a string as nothing to carry', async () => {
    install({ 'web3.ethServers': 3 as unknown as string })
    expect(await offerOf()).toBeUndefined()
  })

  it('carries nothing, and forgets nothing, in a private session', async () => {
    const { resets } = install({ 'web3.ethServers': 'custom', 'web3.ethRpcs': 'https://rpc.example.com/key', 'web3.lightClient': false }, true)
    expect(hostOfferOf(PRINCIPAL)).toBeUndefined()
    expect(resets).toEqual([])
  })

  it('may be called again without lending a second offer', async () => {
    install({ 'web3.ethServers': 'custom', 'web3.ethRpcs': 'https://rpc.example.com/key' })
    install({ 'web3.ethServers': 'custom', 'web3.ethRpcs': 'https://rpc.example.com/key' })
    expect(await offerOf()).toBeDefined()
  })
})

describe('the earlier switch', () => {
  it('switches the package\'s rows off when the earlier switch was off, keeps the switch as it was (core\'s client of Gnosis Chain reads it) and records the carry', () => {
    const { values, said, resets, sets, switched } = install({ 'web3.lightClient': false })
    expect(switched).toEqual([ROW.id])
    expect(resets).toEqual([])
    expect(sets).toEqual(['web3.lightClientCarried'])
    expect(values['web3.lightClient']).toBe(false)
    expect(values['web3.lightClientCarried']).toBe(true)
    expect(said).toEqual(['[orivon][helios] the earlier switch was carried: the package starts off'])
  })

  it('switches the rows off when only Gnosis Chain\'s earlier switch was off: one row answers both chains', () => {
    const { switched, values } = install({ 'web3.nodeLightClient': false })
    expect(switched).toEqual([ROW.id])
    expect(values['web3.lightClientCarried']).toBe(true)
    expect(values['web3.nodeLightClient']).toBe(false)
  })

  it('leaves the rows on when the earlier switch was on', () => {
    const { switched, resets, sets } = install()
    expect(switched).toEqual([])
    expect(resets).toEqual([])
    expect(sets).toEqual([])
  })

  it('does not carry a switch it already carried', () => {
    const { switched, sets } = install({ 'web3.lightClient': false, 'web3.lightClientCarried': true })
    expect(switched).toEqual([])
    expect(sets).toEqual([])
  })

  it('carries nothing, and records nothing, before the settings file is read: every setting then reads as its default, which holds the earlier switch\'s "off" back from the rows', () => {
    const before = install({ 'web3.lightClient': false }, false, [ROW], false)
    expect(before.switched).toEqual([])
    expect(before.sets).toEqual([])
  })

  it('records no carry while the package has no row yet, so the next start carries it', () => {
    const { switched, sets, values } = install({ 'web3.lightClient': false }, false, [{ ...ROW, origin: 'https://other.example' }, { ...ROW, builtIn: true }])
    expect(switched).toEqual([])
    expect(sets).toEqual([])
    expect(values['web3.lightClient']).toBe(false)
  })

  it('records no carry when the registry refuses a row', () => {
    const sets: string[] = []
    installHeliosPackage({ isPrivate: false, settings: { get: (key) => key === 'web3.lightClient' ? false : DEFAULTS[key], reset: () => {}, set: (key) => { sets.push(key) }, loaded: () => true, onChange: () => {} }, say: () => {}, refuse: () => {}, note: () => {}, rows: () => [ROW], switchOff: () => false })
    expect(sets).toEqual([])
  })
})

/** The word the package's section of the bug report states for the carry of the earlier switch. */
const carryWord = (): unknown => (packageSections()[HELIOS_PACKET.name] as { carry?: unknown } | undefined)?.carry

describe('what the report says of the earlier switch', () => {
  it('says none when no earlier "off" is known, and while the settings are not read, whatever an earlier start said', () => {
    install({ 'web3.lightClient': false })
    expect(carryWord()).toBe('carried')
    install()
    expect(carryWord()).toBe('none')
    install({ 'web3.lightClient': false })
    expect(carryWord()).toBe('carried')
    install({ 'web3.lightClient': false }, false, [ROW], false)
    expect(carryWord()).toBe('none')
  })

  it('says carried when the package\'s rows were switched off now, and when an earlier start carried the switch', () => {
    install({ 'web3.lightClient': false })
    expect(carryWord()).toBe('carried')
    install({ 'web3.nodeLightClient': false, 'web3.lightClientCarried': true })
    expect(carryWord()).toBe('carried')
  })

  it('says pending while the package has no row to switch off, so a person who switched the light client off and sees Helios run reads differently from one who never did', () => {
    install({ 'web3.lightClient': false }, false, [{ ...ROW, origin: 'https://other.example' }, { ...ROW, builtIn: true }])
    expect(carryWord()).toBe('pending')
    install({ 'web3.lightClient': false }, false, [])
    expect(carryWord()).toBe('pending')
  })

  it('says refused when the registry would not switch a row off, and the next start that carries it says carried', () => {
    const values: Record<string, string | boolean> = { ...DEFAULTS, 'web3.lightClient': false }
    const inputs = (switchOff: () => boolean): HeliosInputs => ({ isPrivate: false, settings: { get: (key) => values[key] as never, reset: () => {}, set: (key, value) => { values[key] = value }, loaded: () => true, onChange: () => {} }, say: () => {}, refuse: () => {}, note: () => {}, rows: () => [ROW], switchOff })
    installHeliosPackage(inputs(() => false))
    expect(carryWord()).toBe('refused')
    expect(values['web3.lightClientCarried']).toBe(false)
    installHeliosPackage(inputs(() => true))
    expect(carryWord()).toBe('carried')
    expect(values['web3.lightClientCarried']).toBe(true)
  })

  it('states one of four closed words and nothing a person or a row holds', () => {
    install({ 'web3.lightClient': false })
    expect(['none', 'pending', 'carried', 'refused']).toContain(carryWord())
    expect(JSON.stringify(packageSections()[HELIOS_PACKET.name])).not.toMatch(/example|helios\.orivon|https/)
  })
})
