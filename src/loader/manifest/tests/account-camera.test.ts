// An Account's `camera` (contracts/integrations.ts): the flag is `true` or absent, beside `hid` and independent of it, so the
// loader accepts nothing else and keeps the flag unchanged.

import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { parseManifest } from '../manifest.js'

const DESCRIPTOR = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } }
const ACCOUNT = { type: 'account', id: 'signer', name: 'Signer', hosting: 'page', entry: 'host.html', panel: 'panel.html', descriptors: [DESCRIPTOR] }

const manifestWith = (integrations: unknown): string => JSON.stringify({
  orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: {}, integrations
})

function read (entry: unknown): readonly Integration[] | undefined {
  const result = parseManifest(manifestWith([entry]))
  if (!result.ok) throw new Error(result.reason)
  return result.manifest.integrations
}

function rejection (entry: unknown): string {
  const result = parseManifest(manifestWith([entry]))
  if (result.ok) throw new Error('expected the manifest to be rejected, and it parsed instead')
  return result.reason
}

describe('an Account that declares the camera', () => {
  it('is read back with the flag, alone and together with USB devices', () => {
    expect(read({ ...ACCOUNT, camera: true })).toEqual([{ ...ACCOUNT, camera: true }])
    expect(read({ ...ACCOUNT, camera: true, hid: [{ vendorId: 0x2c97 }] })).toEqual([{ ...ACCOUNT, camera: true, hid: [{ vendorId: 0x2c97 }] }])
  })

  it('is read as before when it declares nothing about the camera', () => {
    expect(read(ACCOUNT)).toEqual([ACCOUNT])
  })

  it.each([
    ['false', false],
    ['the text "true"', 'true'],
    ['the number 1', 1],
    ['an empty object', {}],
    ['a list', [true]],
    ['null', null]
  ])('refuses %s: presence is the declaration, and the only value is true', (_label, camera) => {
    expect(rejection({ ...ACCOUNT, camera })).toContain('integrations[0].camera must be true or omitted')
  })

  it('is not a member of another type: that entry is skipped and listed', () => {
    const result = parseManifest(manifestWith([{ type: 'dashboard', id: 'home', name: 'Home', entry: 'home.html', camera: true }]))
    if (!result.ok) throw new Error(result.reason)
    expect(result.manifest.integrations).toBeUndefined()
    expect(result.ignoredIntegrations).toEqual([expect.stringContaining('integrations[0] has an unrecognised field: "camera"')])
  })
})
