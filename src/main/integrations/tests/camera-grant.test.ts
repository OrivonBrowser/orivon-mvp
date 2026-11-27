import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { AccountIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { cameraGrantEnded, holdsCamera } from '../camera-grant.js'
import { ORIGIN, grantFor, installed, seeded } from './support.js'

const DESCRIPTOR = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'here' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
const signer: AccountIntegration = { type: 'account', id: 'signer', name: 'Signer', descriptors: [DESCRIPTOR], camera: true }
const principal = integrationPrincipal(ORIGIN, 'signer') ?? ''
const withCamera = (on: boolean): IntegrationGrant => grantFor(signer, ORIGIN, { grants: [{ id: 'account', risk: 10, optional: false, on: true }, { id: 'camera', risk: 5, optional: true, on }] })

function serviceOf (entries: readonly IntegrationEntry[], ...records: IntegrationGrant[]): Parameters<typeof holdsCamera>[0] {
  return { entries: () => entries, grants: { get: (each: string) => records.find((record) => record.principal === each) } as never }
}

describe('the camera an installed Account may use now', () => {
  it('is held while a row is on and the record holds the camera grant switched on', () => {
    expect(holdsCamera(serviceOf(seeded(installed(signer, 'account')), withCamera(true)), principal)).toBe(true)
  })

  it('is not held while the person switched the camera grant off, without a record, or with the grant never listed', () => {
    const entries = seeded(installed(signer, 'account'))
    expect(holdsCamera(serviceOf(entries, withCamera(false)), principal)).toBe(false)
    expect(holdsCamera(serviceOf(entries), principal)).toBe(false)
    expect(holdsCamera(serviceOf(entries, grantFor(signer)), principal)).toBe(false)
  })

  it('is not held while every row of the Account is off, or while it waits for the person to accept its publisher', () => {
    const off = seeded(installed(signer, 'account')).map((entry) => ({ ...entry, state: 'off' as const }))
    expect(holdsCamera(serviceOf(off, withCamera(true)), principal)).toBe(false)
    const stopped = { ...withCamera(true), stopped: { reason: 'new-publisher', at: 1 } } as IntegrationGrant
    expect(holdsCamera(serviceOf(seeded(installed(signer, 'account')), stopped), principal)).toBe(false)
  })

  it('is not held by an Account that does not declare it, by another type, by another principal, or by a built-in row', () => {
    const { camera: _declared, ...bare } = signer
    expect(holdsCamera(serviceOf(seeded(installed(bare, 'account')), { ...withCamera(true), declarationHash: 'x'.repeat(64) }), principal)).toBe(false)
    expect(holdsCamera(serviceOf(seeded(installed(signer, 'account')), withCamera(true)), integrationPrincipal(ORIGIN, 'other') ?? '')).toBe(false)
    expect(holdsCamera(serviceOf(seeded(installed(signer, 'account')), { ...withCamera(true), type: 'crypto' }), principal)).toBe(false)
    expect(holdsCamera(serviceOf(seeded(installed(signer, 'account')).map((entry) => ({ ...entry, builtIn: true as const })), withCamera(true)), principal)).toBe(false)
  })
})

describe('the end of the camera grant of an Account', () => {
  it('is when the Account is removed, no longer declares the camera, or the person switched the row off', () => {
    const { camera: _declared, ...bare } = signer
    expect(cameraGrantEnded(serviceOf([]), principal)).toBe(true)
    expect(cameraGrantEnded(serviceOf(seeded(installed(bare, 'account')), withCamera(true)), principal)).toBe(true)
    expect(cameraGrantEnded(serviceOf(seeded(installed(signer, 'account')), withCamera(false)), principal)).toBe(true)
  })

  it('is not when the grant is held, nor when the whole Account is switched off or waits for its publisher, since it is there again when it is back', () => {
    expect(cameraGrantEnded(serviceOf(seeded(installed(signer, 'account')), withCamera(true)), principal)).toBe(false)
    const off = seeded(installed(signer, 'account')).map((entry) => ({ ...entry, state: 'off' as const }))
    expect(cameraGrantEnded(serviceOf(off, withCamera(true)), principal)).toBe(false)
    expect(cameraGrantEnded(serviceOf(seeded(installed(signer, 'account')), { ...withCamera(true), stopped: { reason: 'new-publisher', at: 1 } } as IntegrationGrant), principal)).toBe(false)
  })
})
