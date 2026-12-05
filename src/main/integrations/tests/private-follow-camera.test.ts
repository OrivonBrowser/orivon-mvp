// A private window's copy of an Account that may use the camera and USB devices: each of its `media.camera` and `devices.hid` rows in the ledger
// ends when the source's does, as every other kind's does, and nothing is ever given back or held by a copy that its source does not hold.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { moveAtUpdate } from '../principal-grants.js'
import { cameraGrantEnded, holdsCamera } from '../camera-grant.js'
import { hidGrantEnded, hidPatternsOf } from '../hid-grant.js'
import { followProfile } from '../private-follow.js'
import { accountOf, openPair, quiet, settle } from './private-follow-support.js'
import type { Pair } from './private-follow-support.js'

const signer = accountOf('signer', { media: { camera: true }, devices: { hid: [{ vendorId: 0x2c97 }] } })
const withoutCamera = accountOf('signer', { devices: { hid: [{ vendorId: 0x2c97 }] } })
const KINDS = ['media.camera', 'devices.hid'] as const

let root: string
let from: string
let into: string
let pair: Pair

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orivon-private-follow-camera-'))
  from = join(root, 'profile')
  into = join(root, 'private')
  mkdirSync(from, { recursive: true })
  mkdirSync(into, { recursive: true })
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

/** The profile has the Account installed, allowed in private windows, with both kinds granted; the session is a copy of it. */
async function open (): Promise<Pair> {
  pair = await openPair(from, into, signer, KINDS)
  return pair
}

const cameraOn = (): boolean => holdsCamera(pair.session, pair.sessionBroker.app, pair.principal)
const usbOn = (): boolean => hidPatternsOf(pair.session, pair.sessionBroker.app, pair.principal) !== undefined

describe('a private window\'s copy of an Account that uses the camera and USB devices', () => {
  it('holds both kinds the profile holds, and keeps them while it still does', async () => {
    await open()
    expect(cameraOn()).toBe(true)
    expect(usbOn()).toBe(true)
    const follow = pair.follow()
    follow?.check()
    follow?.check()
    await settle()
    expect(cameraOn()).toBe(true)
    expect(usbOn()).toBe(true)
  })

  it('loses its camera row when the profile ends the camera grant, and nothing else of the Account', async () => {
    await open()
    const follow = pair.follow()
    follow?.check()
    expect(cameraOn()).toBe(true)
    await pair.profileBroker.revokePersisted(pair.principal, 'media.camera')
    follow?.check()
    await settle()
    expect(cameraOn()).toBe(false)
    expect(pair.held('media.camera')).toBe(false)
    expect(cameraGrantEnded(pair.session, pair.sessionBroker.app, pair.principal)).toBe(true)
    expect(usbOn()).toBe(true)
    expect(pair.session.entries().filter((entry) => !entry.builtIn).map((entry) => entry.state)).toEqual(['on'])
  })

  it('loses its USB row alone when the profile ends only that grant, and the devices it was approved for go with it', async () => {
    await open()
    const follow = pair.follow()
    follow?.check()
    await pair.profileBroker.revokePersisted(pair.principal, 'devices.hid')
    follow?.check()
    await settle()
    expect(usbOn()).toBe(false)
    expect(pair.held('devices.hid')).toBe(false)
    expect(hidGrantEnded(pair.session, pair.sessionBroker.app, pair.principal)).toBe(true)
    expect(cameraOn()).toBe(true)
  })

  it('loses both when the profile removes the Account, switches it off, or stops allowing it in private windows', async () => {
    for (const change of [
      (p: Pair): void => { expect(p.profile.uninstall(p.id).ok).toBe(true) },
      (p: Pair): void => { expect(p.profile.change((entries) => ({ ok: true, entries: entries.map((entry) => entry.id === p.id ? { ...entry, state: 'off' as const } : entry) })).ok).toBe(true) },
      (p: Pair): void => { expect(p.profile.setPrivateWindows(p.id, false).ok).toBe(true) }
    ]) {
      rmSync(from, { recursive: true, force: true })
      rmSync(into, { recursive: true, force: true })
      mkdirSync(from, { recursive: true })
      mkdirSync(into, { recursive: true })
      await open()
      const follow = pair.follow()
      follow?.check()
      expect(cameraOn()).toBe(true)
      change(pair)
      follow?.check()
      await settle()
      expect(cameraOn()).toBe(false)
      expect(usbOn()).toBe(false)
      for (const kind of KINDS) expect(pair.held(kind)).toBe(false)
    }
  })

  it('loses its camera when an accepted update dropped it and the source holds no camera row at all', async () => {
    await open()
    const follow = pair.follow()
    follow?.check()
    await moveAtUpdate(pair.profileBroker, { principal: pair.principal, installed: signer, installedVersion: '1.0.0', next: withoutCamera, version: '1.0.1', typeChanged: false, asked: [], accepted: [] })
    follow?.check()
    await settle()
    expect(cameraOn()).toBe(false)
    expect(usbOn()).toBe(true)
  })

  it('never gets the camera back: a source granted again changes no copy', async () => {
    await open()
    const follow = pair.follow()
    await pair.profileBroker.revokePersisted(pair.principal, 'media.camera')
    follow?.check()
    await pair.profileBroker.grant(pair.principal, 'media.camera', [])
    follow?.check()
    await settle()
    expect(cameraOn()).toBe(false)
  })

  it('reads the source at the first look, in case a grant ended between the copy and the start', async () => {
    await open()
    await pair.profileBroker.revokePersisted(pair.principal, 'devices.hid')
    pair.follow()?.check()
    await settle()
    expect(usbOn()).toBe(false)
    expect(cameraOn()).toBe(true)
  })

  it('loses its USB row when the profile narrows the filters to ones the copy was not given, and keeps it when the profile only widens them', async () => {
    await open()
    const follow = pair.follow()
    await pair.profileBroker.grant(pair.principal, 'devices.hid', ['vendor=2c97', 'vendor=1209'])
    follow?.check()
    await settle()
    expect(usbOn()).toBe(true)
    await pair.profileBroker.grant(pair.principal, 'devices.hid', ['vendor=1209'])
    follow?.check()
    await settle()
    expect(usbOn()).toBe(false)
  })

  it('is looked at again once the broker is up, as it is not at the first look', async () => {
    await open()
    await pair.profileBroker.revokePersisted(pair.principal, 'media.camera')
    let up = false
    const follow = followProfile({ userData: into, integrations: pair.session, ledger: () => up ? pair.sessionBroker : undefined, log: quiet })
    follow?.check()
    expect(cameraOn()).toBe(true)
    up = true
    follow?.check()
    await settle()
    expect(cameraOn()).toBe(false)
  })
})
