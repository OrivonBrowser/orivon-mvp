import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { AccountIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { cameraGrantEnded, holdsCamera } from '../camera-grant.js'
import type { LedgerReading } from '../ledger-reading.js'
import { ORIGIN, grantFor, installed, seeded } from './support.js'

const DESCRIPTOR = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'here' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
const signer: AccountIntegration = { type: 'account', id: 'signer', name: 'Signer', descriptors: [DESCRIPTOR], capabilities: { media: { camera: true } } }
const principal = integrationPrincipal(ORIGIN, 'signer') ?? ''
const record = (): IntegrationGrant => grantFor(signer, ORIGIN, { grants: [{ id: 'account', risk: 10, optional: false, on: true }] })
/** The ledger as the broker reads it: the camera is held or it is not, and it has no patterns to narrow it. */
const ledgerOf = (camera: boolean): LedgerReading => ({ grantedPatternsSync: (who, kind) => who === principal && kind === 'media.camera' && camera ? [] : undefined, isRegisteredSync: () => true })

const LEDGER = ledgerOf(true)

function serviceOf (entries: readonly IntegrationEntry[], ...records: IntegrationGrant[]): Parameters<typeof holdsCamera>[0] {
  return { entries: () => entries, grants: { get: (each: string) => records.find((record) => record.principal === each) } as never }
}

describe('the camera an installed Account may use now', () => {
  it('is held while a row is on, its record is not waiting for the person and the ledger holds the camera grant', () => {
    expect(holdsCamera(serviceOf(seeded(installed(signer, 'account')), record()), LEDGER, principal)).toBe(true)
  })

  it('is not held while the ledger holds no camera grant, whatever its record says, and not without a record', () => {
    const entries = seeded(installed(signer, 'account'))
    expect(holdsCamera(serviceOf(entries, record()), ledgerOf(false), principal)).toBe(false)
    const staleRow = { ...record(), grants: [...record().grants, { id: 'camera', risk: 5, optional: true, on: true }] }
    expect(holdsCamera(serviceOf(entries, staleRow), ledgerOf(false), principal)).toBe(false)
    expect(holdsCamera(serviceOf(entries), LEDGER, principal)).toBe(false)
  })

  it('is not held while every row of the Account is off, or while it waits for the person to accept its publisher', () => {
    const off = seeded(installed(signer, 'account')).map((entry) => ({ ...entry, state: 'off' as const }))
    expect(holdsCamera(serviceOf(off, record()), LEDGER, principal)).toBe(false)
    const stopped = { ...record(), stopped: { reason: 'new-publisher', at: 1 } } as IntegrationGrant
    expect(holdsCamera(serviceOf(seeded(installed(signer, 'account')), stopped), LEDGER, principal)).toBe(false)
  })

  it('is not held by an Account that does not declare it, by another type, by another principal, or by a built-in row', () => {
    const { capabilities: _declared, ...bare } = signer
    expect(holdsCamera(serviceOf(seeded(installed(bare, 'account')), { ...record(), declarationHash: 'x'.repeat(64) }), LEDGER, principal)).toBe(false)
    expect(holdsCamera(serviceOf(seeded(installed(signer, 'account')), record()), LEDGER, integrationPrincipal(ORIGIN, 'other') ?? '')).toBe(false)
    expect(holdsCamera(serviceOf(seeded(installed(signer, 'account')), { ...record(), type: 'crypto' }), LEDGER, principal)).toBe(false)
    expect(holdsCamera(serviceOf(seeded(installed(signer, 'account')).map((entry) => ({ ...entry, builtIn: true as const })), record()), LEDGER, principal)).toBe(false)
  })
})

describe('the end of the camera grant of an Account', () => {
  it('is when the Account is removed, no longer declares the camera, or the ledger no longer holds the grant', () => {
    const { capabilities: _declared, ...bare } = signer
    expect(cameraGrantEnded(serviceOf([]), LEDGER, principal)).toBe(true)
    expect(cameraGrantEnded(serviceOf(seeded(installed(bare, 'account')), record()), LEDGER, principal)).toBe(true)
    expect(cameraGrantEnded(serviceOf(seeded(installed(signer, 'account')), record()), ledgerOf(false), principal)).toBe(true)
  })

  it('is not when the ledger holds it, nor when the whole Account is switched off or waits for its publisher, since it is there again when it is back', () => {
    expect(cameraGrantEnded(serviceOf(seeded(installed(signer, 'account')), record()), LEDGER, principal)).toBe(false)
    const off = seeded(installed(signer, 'account')).map((entry) => ({ ...entry, state: 'off' as const }))
    expect(cameraGrantEnded(serviceOf(off, record()), LEDGER, principal)).toBe(false)
    expect(cameraGrantEnded(serviceOf(seeded(installed(signer, 'account')), { ...record(), stopped: { reason: 'new-publisher', at: 1 } } as IntegrationGrant), LEDGER, principal)).toBe(false)
  })
})
