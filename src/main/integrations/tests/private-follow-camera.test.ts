// A private window's copy of an Account that may use the camera: its camera row ends when the source's does, as its USB row does, and
// nothing is ever given back.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { AccountIntegration } from '../../../contracts/index.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { cameraGrantEnded, holdsCamera } from '../camera-grant.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { followProfile, writePrivateSource } from '../private-follow.js'
import { GRANTS_FILE, INSTALLED_FILE, INTEGRATIONS_DIR } from '../stored-file.js'
import { ORIGIN, grantFor, installed } from './support.js'

const DESCRIPTOR = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
const signer: AccountIntegration = { type: 'account', id: 'signer', name: 'Signer', descriptors: [DESCRIPTOR], camera: true, hid: [{ vendorId: 0x2c97 }] }
const ID = `${ORIGIN}#signer`
const principal = integrationPrincipal(ORIGIN, 'signer') ?? ''
const record = (camera: boolean, hid = true): IntegrationGrant => grantFor(signer, ORIGIN, {
  grants: [{ id: 'account', risk: 10, optional: false, on: true }, { id: 'hid', risk: 8, optional: true, on: hid }, { id: 'camera', risk: 5, optional: true, on: camera }]
})

let root: string
let from: string
let into: string
let profile: IntegrationsService
let session: IntegrationsService
const quiet = (): void => {}

/** The profile has the Account installed, allowed in private windows, with its camera row on; the session is a copy of it. */
function open (): void {
  profile = createIntegrationsService({ userData: from, privateSession: false, log: quiet })
  expect(profile.install(installed(signer, 'account')).ok).toBe(true)
  expect(profile.setPrivateWindows(ID, true).ok).toBe(true)
  profile.grants.put(record(true))
  mkdirSync(join(into, INTEGRATIONS_DIR), { recursive: true })
  for (const name of [INSTALLED_FILE, GRANTS_FILE]) copyFileSync(join(from, INTEGRATIONS_DIR, name), join(into, INTEGRATIONS_DIR, name))
  writePrivateSource(into, from)
  session = createIntegrationsService({ userData: into, privateSession: true, log: quiet })
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orivon-private-follow-camera-'))
  from = join(root, 'profile')
  into = join(root, 'private')
  mkdirSync(from, { recursive: true })
  mkdirSync(into, { recursive: true })
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

const cameraOn = (): boolean => holdsCamera(session, principal)
const usbItem = (): boolean | undefined => session.grants.get(principal)?.grants.find((item) => item.id === 'hid')?.on

describe('a private window\'s copy of an Account that uses the camera', () => {
  it('keeps its camera while the profile still holds it', () => {
    open()
    const follow = followProfile({ userData: into, integrations: session, log: quiet })
    follow?.check()
    follow?.check()
    expect(cameraOn()).toBe(true)
  })

  it('loses its camera row when the profile switches the camera off, and nothing else of the Account', () => {
    open()
    const follow = followProfile({ userData: into, integrations: session, log: quiet })
    follow?.check()
    expect(cameraOn()).toBe(true)
    profile.grants.put(record(false))
    follow?.check()
    expect(cameraOn()).toBe(false)
    expect(cameraGrantEnded(session, principal)).toBe(true)
    expect(usbItem()).toBe(true)
    expect(session.entries().filter((entry) => !entry.builtIn).map((entry) => entry.state)).toEqual(['on'])
  })

  it('loses its USB row alone when the profile switches only that off', () => {
    open()
    const follow = followProfile({ userData: into, integrations: session, log: quiet })
    profile.grants.put(record(true, false))
    follow?.check()
    expect(usbItem()).toBe(false)
    expect(cameraOn()).toBe(true)
  })

  it('loses its camera when the profile removes the Account, switches it off, or stops allowing it in private windows', () => {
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
      expect(cameraOn()).toBe(true)
      change()
      follow?.check()
      expect(cameraOn()).toBe(false)
      expect(session.grants.get(principal)?.grants.find((item) => item.id === 'camera')?.on).toBe(false)
    }
  })

  it('loses its camera when an accepted update dropped it and the source holds no camera row at all', () => {
    open()
    const follow = followProfile({ userData: into, integrations: session, log: quiet })
    follow?.check()
    profile.grants.put(grantFor(signer, ORIGIN, { grants: [{ id: 'account', risk: 10, optional: false, on: true }, { id: 'hid', risk: 8, optional: true, on: true }] }))
    follow?.check()
    expect(cameraOn()).toBe(false)
  })

  it('never gets the camera back: a source granted again changes no copy', () => {
    open()
    const follow = followProfile({ userData: into, integrations: session, log: quiet })
    profile.grants.put(record(false))
    follow?.check()
    profile.grants.put(record(true))
    follow?.check()
    expect(cameraOn()).toBe(false)
  })
})
