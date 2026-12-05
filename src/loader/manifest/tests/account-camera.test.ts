// An Account's camera and USB devices (contracts/integrations.ts): they are asked for in `capabilities`, as any principal does, so the reader
// is the site's own, and an Account's own `hid` or `camera` member is an unrecognised field that skips the entry.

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
  it('is read back with `capabilities.media.camera`, alone and together with USB devices', () => {
    const camera = { media: { camera: true } }
    const both = { media: { camera: true }, devices: { hid: [{ vendorId: 0x2c97 }] } }
    expect(read({ ...ACCOUNT, capabilities: camera })).toEqual([{ ...ACCOUNT, capabilities: camera }])
    expect(read({ ...ACCOUNT, capabilities: both })).toEqual([{ ...ACCOUNT, capabilities: both }])
  })

  it('is read as before when it declares nothing about the camera', () => {
    expect(read(ACCOUNT)).toEqual([ACCOUNT])
  })

  it.each([
    ['false', false],
    ['the text "true"', 'true'],
    ['an empty object', {}]
  ])('refuses %s: presence is the declaration, and the only value is true', (_label, camera) => {
    expect(rejection({ ...ACCOUNT, capabilities: { media: { camera } } })).toContain('integrations[0].capabilities.media')
  })

  it('has no microphone and no screen, which the Account\'s own reader refuses', () => {
    expect(rejection({ ...ACCOUNT, capabilities: { media: { camera: true, microphone: true } } })).toContain('has no microphone or screen')
    expect(rejection({ ...ACCOUNT, capabilities: { media: { screen: true } } })).toContain('has no microphone or screen')
  })

  it('is not a member of the Account any more, nor of another type: that entry is skipped and listed', () => {
    for (const entry of [{ ...ACCOUNT, camera: true }, { ...ACCOUNT, hid: [{ vendorId: 0x2c97 }] }, { type: 'dashboard', id: 'home', name: 'Home', entry: 'home.html', camera: true }]) {
      const result = parseManifest(manifestWith([entry]))
      if (!result.ok) throw new Error(result.reason)
      expect(result.manifest.integrations).toBeUndefined()
      expect(result.ignoredIntegrations).toEqual([expect.stringContaining('has an unrecognised field')])
    }
  })
})
