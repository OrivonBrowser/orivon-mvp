import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { AccountIntegration, Integration } from '../../../contracts/index.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { engineRowOf } from '../../../integrations/engine-order.js'
import { move, setState } from '../../../integrations/registry-edit.js'
import { forgetIntegrationDevicesWhenGrantEnds } from '../../devices/hid-grant-watch.js'
import { hidGrantEnded, hidPatternsOf } from '../hid-grant.js'
import type { LedgerReading } from '../ledger-reading.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { moveAtUpdate } from '../principal-grants.js'
import { followProfile, PRIVATE_SOURCE_FILE, readPrivateSource, writePrivateSource } from '../private-follow.js'
import { openPair, settle } from './private-follow-support.js'
import type { Pair } from './private-follow-support.js'
import { standardIsOn } from '../../standards/standard-switch.js'
import { BUILTINS_FILE, GRANTS_FILE, INSTALLED_FILE, INTEGRATIONS_DIR } from '../stored-file.js'
import { ORIGIN, builtIn, grantFor, installed } from './support.js'

const DESCRIPTOR = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
const ledger: AccountIntegration = { type: 'account', id: 'ledger', name: 'Ledger', descriptors: [DESCRIPTOR], capabilities: { devices: { hid: [{ vendorId: 0x2c97 }] } } }
const ID = `${ORIGIN}#ledger`
const principal = integrationPrincipal(ORIGIN, 'ledger') ?? ''
const record = (): IntegrationGrant => grantFor(ledger, ORIGIN, { grants: [{ id: 'account', risk: 10, optional: false, on: true }] })
// The ledger holds the device grant for the Account throughout: what ends the copy's devices is the copy's own row, which these tests follow.
const LEDGER: LedgerReading = { grantedPatternsSync: (who, kind) => who === principal && kind === 'devices.hid' ? ['vendor=2c97'] : undefined, isRegisteredSync: () => true }

let root: string
let from: string
let into: string
let profile: IntegrationsService
let session: IntegrationsService
const quiet = (): void => {}

/** The profile has the Account installed, allowed in private windows, with its device grant held; the session is a copy of it, as `copyPrivateIntegrations` makes one. */
function open (): void {
  profile = createIntegrationsService({ userData: from, privateSession: false, log: quiet })
  expect(profile.install(installed(ledger, 'account')).ok).toBe(true)
  expect(profile.setPrivateWindows(ID, true).ok).toBe(true)
  profile.grants.put(record())
  mkdirSync(join(into, INTEGRATIONS_DIR), { recursive: true })
  for (const name of [INSTALLED_FILE, GRANTS_FILE]) copyFileSync(join(from, INTEGRATIONS_DIR, name), join(into, INTEGRATIONS_DIR, name))
  writePrivateSource(into, from)
  session = createIntegrationsService({ userData: into, privateSession: true, log: quiet })
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orivon-private-follow-'))
  from = join(root, 'profile')
  into = join(root, 'private')
  mkdirSync(from, { recursive: true })
  mkdirSync(into, { recursive: true })
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

const usbOn = (): boolean => hidPatternsOf(session, LEDGER, principal) !== undefined
const states = (): string[] => session.entries().filter((entry) => !entry.builtIn).map((entry) => entry.state)

describe('a private session following the profile it was copied from', () => {
  it('keeps a copy whose source has not changed, and the devices it holds', () => {
    open()
    const follow = followProfile({ userData: into, integrations: session, log: quiet })
    follow?.check()
    follow?.check()
    expect(usbOn()).toBe(true)
    expect(states()).toEqual(['on'])
  })

  it('ends the copy when the profile removes the Account, switches it off, or stops allowing it in private windows', () => {
    for (const change of [
      (): void => { expect(profile.uninstall(ID).ok).toBe(true) },
      (): void => { expect(profile.change((entries) => ({ ok: true, entries: entries.map((entry) => entry.id === ID ? { ...entry, state: 'off' as const } : entry) })).ok).toBe(true) },
      (): void => { expect(profile.setPrivateWindows(ID, false).ok).toBe(true) }
    ]) {
      rmSync(from, { recursive: true, force: true })
      rmSync(into, { recursive: true, force: true })
      mkdirSync(from, { recursive: true })
      mkdirSync(into, { recursive: true })
      open()
      const follow = followProfile({ userData: into, integrations: session, log: quiet })
      follow?.check()
      expect(usbOn()).toBe(true)
      change()
      follow?.check()
      expect(states()).toEqual(['off'])
      expect(usbOn()).toBe(false)
    }
  })

  it('reads the source at the first look, in case it changed between the copy and the start', () => {
    open()
    expect(profile.setPrivateWindows(ID, false).ok).toBe(true)
    followProfile({ userData: into, integrations: session, log: quiet })?.check()
    expect(usbOn()).toBe(false)
  })

  it('never gives anything back: a source switched on again changes no copy', () => {
    open()
    const follow = followProfile({ userData: into, integrations: session, log: quiet })
    profile.change((entries) => ({ ok: true, entries: entries.map((entry) => entry.id === ID ? { ...entry, state: 'off' as const } : entry) }))
    follow?.check()
    profile.change((entries) => ({ ok: true, entries: entries.map((entry) => entry.id === ID ? { ...entry, state: 'on' as const } : entry) }))
    follow?.check()
    expect(states()).toEqual(['off'])
  })

  it('says nothing about a source it cannot read: the window that opened this one may have closed and taken its folder', () => {
    open()
    const follow = followProfile({ userData: into, integrations: session, log: quiet })
    follow?.check()
    rmSync(from, { recursive: true, force: true })
    follow?.check()
    expect(usbOn()).toBe(true)
    expect(states()).toEqual(['on'])
  })

  it('says nothing about a source whose installed.json holds no list of rows: that is a file it cannot use, not a profile with no rows', () => {
    open()
    const follow = followProfile({ userData: into, integrations: session, log: quiet })
    follow?.check()
    writeFileSync(join(from, INTEGRATIONS_DIR, INSTALLED_FILE), '{"version":1}')
    follow?.check()
    expect(usbOn()).toBe(true)
    expect(states()).toEqual(['on'])
  })

  it('is nothing when the session names no source, or one that is not an absolute folder', () => {
    open()
    rmSync(join(into, INTEGRATIONS_DIR, PRIVATE_SOURCE_FILE))
    expect(followProfile({ userData: into, integrations: session, log: quiet })).toBeUndefined()
    writePrivateSource(into, 'relative/folder')
    expect(readPrivateSource(into)).toBeUndefined()
    writePrivateSource(into, from)
    expect(readPrivateSource(into)).toBe(from)
  })

  it('leaves a built-in and an Account the profile does not know alone', () => {
    open()
    session.seedBuiltIns([{ builtIn: true, id: 'builtin:ipfs-node', type: 'network-node', key: 'IPFS_0_1', name: 'IPFS', installedAt: 1 }])
    const follow = followProfile({ userData: into, integrations: session, log: quiet })
    profile.grants.put(record())
    follow?.check()
    expect(session.entries().find((entry) => entry.builtIn)?.state).toBe('on')
  })
})

describe('a private session whose copy of an Account holds USB devices through the ledger', () => {
  const devicesOn = (pair: Pair): boolean => hidPatternsOf(pair.session, pair.sessionBroker.app, principal) !== undefined

  it('ends the copy\'s device grant when the profile ends its grant, and the devices it was approved for go with it', async () => {
    const pair = await openPair(from, into, ledger, ['devices.hid'])
    const forgotten = vi.fn()
    const stop = forgetIntegrationDevicesWhenGrantEnds(pair.session, { origins: () => [principal], forgetOrigin: forgotten }, pair.sessionBroker)
    const follow = pair.follow()
    follow?.check()
    expect(devicesOn(pair)).toBe(true)
    await pair.profileBroker.revokePersisted(principal, 'devices.hid')
    follow?.check()
    await settle()
    stop()
    expect(devicesOn(pair)).toBe(false)
    expect(hidGrantEnded(pair.session, pair.sessionBroker.app, principal)).toBe(true)
    expect(forgotten).toHaveBeenCalledWith(principal)
    // The Account itself goes on.
    expect(pair.session.entries().filter((entry) => !entry.builtIn).map((entry) => entry.state)).toEqual(['on'])
  })

  it('ends the copy\'s device grant when an accepted update dropped the filters and the source holds no device row at all', async () => {
    const pair = await openPair(from, into, ledger, ['devices.hid'])
    const follow = pair.follow()
    follow?.check()
    expect(devicesOn(pair)).toBe(true)
    await moveAtUpdate(pair.profileBroker, { principal, installed: ledger, installedVersion: '1.0.0', next: { ...ledger, capabilities: { media: { camera: true } } }, version: '1.0.1', typeChanged: false, asked: [], accepted: [] })
    follow?.check()
    await settle()
    expect(devicesOn(pair)).toBe(false)
    expect(hidGrantEnded(pair.session, pair.sessionBroker.app, principal)).toBe(true)
  })

  it('never gives anything back: a source granted again changes no copy', async () => {
    const pair = await openPair(from, into, ledger, ['devices.hid'])
    const follow = pair.follow()
    await pair.profileBroker.revokePersisted(principal, 'devices.hid')
    follow?.check()
    await pair.profileBroker.grant(principal, 'devices.hid', ['vendor=2c97'])
    follow?.check()
    await settle()
    expect(devicesOn(pair)).toBe(false)
  })

  it('ends the copy\'s device grant with the copy, when the profile removes the Account, switches it off, or stops allowing it in private windows', async () => {
    for (const change of [
      (pair: Pair): void => { expect(pair.profile.uninstall(pair.id).ok).toBe(true) },
      (pair: Pair): void => { expect(pair.profile.change((entries) => ({ ok: true, entries: entries.map((entry) => entry.id === pair.id ? { ...entry, state: 'off' as const } : entry) })).ok).toBe(true) },
      (pair: Pair): void => { expect(pair.profile.setPrivateWindows(pair.id, false).ok).toBe(true) }
    ]) {
      rmSync(from, { recursive: true, force: true })
      rmSync(into, { recursive: true, force: true })
      mkdirSync(from, { recursive: true })
      mkdirSync(into, { recursive: true })
      const pair = await openPair(from, into, ledger, ['devices.hid'])
      const follow = pair.follow()
      follow?.check()
      expect(devicesOn(pair)).toBe(true)
      change(pair)
      follow?.check()
      await settle()
      expect(devicesOn(pair)).toBe(false)
      expect(pair.held('devices.hid')).toBe(false)
      expect(hidGrantEnded(pair.session, pair.sessionBroker.app, principal)).toBe(true)
    }
  })
})

describe('a private session whose copy of a search engine outlives the last other one', () => {
  const MINE = `${ORIGIN}#search`
  const mine = { type: 'search', id: 'search', name: 'Site search', url: 'https://search.example/?q=%s' } as Integration
  const ENGINES = ['search-duckduckgo', 'search-brave'] as const
  const stateOf = (service: IntegrationsService, id: string): string | undefined => service.entries().find((entry) => entry.id === id)?.state

  /** The profile has two shipped Web2 engines and a site's, which it allows in private windows; the session is a copy of it in which the person turned both shipped ones off. */
  function openWithOnlyMine (): void {
    profile = createIntegrationsService({ userData: from, privateSession: false, log: quiet })
    profile.seedBuiltIns(ENGINES.map((name) => builtIn(name, 'search', 'search')))
    expect(profile.install(installed(mine, 'search')).ok).toBe(true)
    expect(profile.setPrivateWindows(MINE, true).ok).toBe(true)
    mkdirSync(join(into, INTEGRATIONS_DIR), { recursive: true })
    for (const name of [INSTALLED_FILE, GRANTS_FILE]) if (existsSync(join(from, INTEGRATIONS_DIR, name))) copyFileSync(join(from, INTEGRATIONS_DIR, name), join(into, INTEGRATIONS_DIR, name))
    writePrivateSource(into, from)
    session = createIntegrationsService({ userData: into, privateSession: true, log: quiet })
    session.seedBuiltIns(ENGINES.map((name) => builtIn(name, 'search', 'search')))
    for (const name of ENGINES) expect(session.change((entries) => setState(entries, { id: `builtin:${name}`, key: 'search' }, 'off')).ok).toBe(true)
    expect(session.change((entries) => setState(entries, { id: MINE, key: 'search' }, 'off'))).toEqual({ ok: false, reason: 'last-web2-engine' })
  }

  it.each([
    ['switches it off', (): void => { expect(profile.change((entries) => setState(entries, { id: MINE, key: 'search' }, 'off')).ok).toBe(true) }],
    ['uninstalls it', (): void => { expect(profile.uninstall(MINE).ok).toBe(true) }],
    ['stops allowing it in private windows', (): void => { expect(profile.setPrivateWindows(MINE, false).ok).toBe(true) }]
  ])('ends the copy when the profile %s, though it is the last Web2 engine on there', (_, change) => {
    openWithOnlyMine()
    const follow = followProfile({ userData: into, integrations: session, log: quiet })
    follow?.check()
    expect(stateOf(session, MINE)).toBe('on')
    change()
    follow?.check()
    expect(stateOf(session, MINE)).toBe('off')
  })
})

describe('a private session whose copy of a name resolver is the only row above an engine row it turned off', () => {
  const RESOLVER = `${ORIGIN}#names`
  const names = { type: 'name-resolution', id: 'names', name: 'Names', namespaces: ['*'] } as Integration

  it('ends the copy when the profile removes the resolver, though that leaves the names of the group answered by none', () => {
    profile = createIntegrationsService({ userData: from, privateSession: false, log: quiet })
    profile.seedBuiltIns([engineRowOf('*')])
    expect(profile.install(installed(names, '*')).ok).toBe(true)
    expect(profile.change((entries) => move(entries, { id: RESOLVER, key: '*' }, 0, { confirmed: true })).ok).toBe(true)
    expect(profile.setPrivateWindows(RESOLVER, true).ok).toBe(true)
    mkdirSync(join(into, INTEGRATIONS_DIR), { recursive: true })
    for (const name of [INSTALLED_FILE, GRANTS_FILE]) if (existsSync(join(from, INTEGRATIONS_DIR, name))) copyFileSync(join(from, INTEGRATIONS_DIR, name), join(into, INTEGRATIONS_DIR, name))
    writePrivateSource(into, from)
    session = createIntegrationsService({ userData: into, privateSession: true, log: quiet })
    session.seedBuiltIns([engineRowOf('*')])
    expect(session.change((entries) => setState(entries, { id: 'builtin:chromium', key: '*' }, 'off')).ok).toBe(true)
    expect(session.change((entries) => setState(entries, { id: RESOLVER, key: '*' }, 'off'))).toEqual({ ok: false, reason: 'engine-needed' })
    const follow = followProfile({ userData: into, integrations: session, log: quiet })
    follow?.check()
    expect(session.entries().find((entry) => entry.id === RESOLVER)?.state).toBe('on')
    expect(profile.uninstall(RESOLVER).ok).toBe(true)
    follow?.check()
    expect(session.entries().find((entry) => entry.id === RESOLVER)?.state).toBe('off')
  })
})

describe('a private session whose copy of a built-in standard the profile switched off', () => {
  const ETH = builtIn('std-ETH_NET_0_1', 'standard', 'standard')
  const NAMES = builtIn('std-NAMES_0_1', 'standard', 'standard')
  const stateOf = (service: IntegrationsService, id: string): string | undefined => service.entries().find((entry) => entry.id === id)?.state
  const turn = (service: IntegrationsService, id: string, state: 'on' | 'off'): void => { expect(service.change((entries) => setState(entries, { id, key: 'standard' }, state)).ok).toBe(true) }

  /** The profile has two built-in standards on and the session is a copy of it, as the private session's start leaves it: the rows seeded, nothing of the profile's later choices known. */
  function openWithStandards (): void {
    profile = createIntegrationsService({ userData: from, privateSession: false, log: quiet })
    profile.seedBuiltIns([ETH, NAMES])
    mkdirSync(join(into, INTEGRATIONS_DIR), { recursive: true })
    writePrivateSource(into, from)
    session = createIntegrationsService({ userData: into, privateSession: true, log: quiet })
    session.seedBuiltIns([ETH, NAMES])
  }

  it('turns it off here when the profile turns it off after the window opened, and no other standard', () => {
    openWithStandards()
    const follow = followProfile({ userData: into, integrations: session, log: quiet })
    follow?.check()
    expect(standardIsOn(session.entries(), 'ETH_NET_0_1')).toBe(true)
    turn(profile, 'builtin:std-ETH_NET_0_1', 'off')
    follow?.check()
    expect(stateOf(session, 'builtin:std-ETH_NET_0_1')).toBe('off')
    // The switch the broker reads, so the standard is served to nobody in this window either.
    expect(standardIsOn(session.entries(), 'ETH_NET_0_1')).toBe(false)
    expect(standardIsOn(session.entries(), 'NAMES_0_1')).toBe(true)
  })

  it('reads the profile at the first look, in case the person switched it off between the copy and the start', () => {
    openWithStandards()
    turn(profile, 'builtin:std-NAMES_0_1', 'off')
    followProfile({ userData: into, integrations: session, log: quiet })?.check()
    expect(stateOf(session, 'builtin:std-NAMES_0_1')).toBe('off')
    expect(stateOf(session, 'builtin:std-ETH_NET_0_1')).toBe('on')
  })

  it('never gives anything back: a standard the profile switched on again stays off here, and one the profile has on is not switched on', () => {
    openWithStandards()
    const follow = followProfile({ userData: into, integrations: session, log: quiet })
    turn(profile, 'builtin:std-ETH_NET_0_1', 'off')
    follow?.check()
    turn(profile, 'builtin:std-ETH_NET_0_1', 'on')
    follow?.check()
    expect(stateOf(session, 'builtin:std-ETH_NET_0_1')).toBe('off')
    // A standard the person switched off in this window alone is theirs: the profile having it on does not turn it back on.
    turn(session, 'builtin:std-NAMES_0_1', 'off')
    follow?.check()
    turn(profile, 'builtin:std-ETH_NET_0_1', 'off')
    follow?.check()
    expect(stateOf(session, 'builtin:std-NAMES_0_1')).toBe('off')
  })

  it('leaves the rows alone when the profile has chosen nothing for a standard or its file cannot be used', () => {
    openWithStandards()
    const follow = followProfile({ userData: into, integrations: session, log: quiet })
    follow?.check()
    expect(existsSync(join(from, INTEGRATIONS_DIR, BUILTINS_FILE))).toBe(false)
    expect(stateOf(session, 'builtin:std-ETH_NET_0_1')).toBe('on')
    turn(profile, 'builtin:std-ETH_NET_0_1', 'off')
    writeFileSync(join(from, INTEGRATIONS_DIR, BUILTINS_FILE), '{"version":2,"entries":[]}')
    follow?.check()
    expect(stateOf(session, 'builtin:std-ETH_NET_0_1')).toBe('on')
    writeFileSync(join(from, INTEGRATIONS_DIR, BUILTINS_FILE), 'not json')
    follow?.check()
    expect(stateOf(session, 'builtin:std-ETH_NET_0_1')).toBe('on')
  })

  it('follows no other built-in row, which the profile switches on its own terms', () => {
    openWithStandards()
    const node = builtIn('ipfs-node', 'network-node', 'IPFS_0_1')
    profile.seedBuiltIns([node])
    session.seedBuiltIns([node])
    const follow = followProfile({ userData: into, integrations: session, log: quiet })
    expect(profile.change((entries) => setState(entries, { id: 'builtin:ipfs-node', key: 'IPFS_0_1' }, 'off')).ok).toBe(true)
    follow?.check()
    expect(stateOf(session, 'builtin:ipfs-node')).toBe('on')
  })

  it('follows a standard off while the profile\'s installed rows cannot be read', () => {
    openWithStandards()
    const follow = followProfile({ userData: into, integrations: session, log: quiet })
    turn(profile, 'builtin:std-ETH_NET_0_1', 'off')
    writeFileSync(join(from, INTEGRATIONS_DIR, INSTALLED_FILE), '{"version":1}')
    follow?.check()
    expect(stateOf(session, 'builtin:std-ETH_NET_0_1')).toBe('off')
  })
})

