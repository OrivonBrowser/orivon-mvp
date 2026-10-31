import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { AccountIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { hidPatternsOf, holdsHid } from '../hid-grant.js'
import { ORIGIN, grantFor, installed, seeded } from './support.js'

const DESCRIPTOR = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
const ledger: AccountIntegration = { type: 'account', id: 'ledger', name: 'Ledger', descriptors: [DESCRIPTOR], hid: [{ vendorId: 0x2c97 }, { vendorId: 0x1209, productId: 1 }] }
const principal = integrationPrincipal(ORIGIN, 'ledger') ?? ''
const withHid = (on: boolean): IntegrationGrant => grantFor(ledger, ORIGIN, { grants: [{ id: 'account', risk: 10, optional: false, on: true }, { id: 'hid', risk: 8, optional: true, on }] })

function serviceOf (entries: readonly IntegrationEntry[], ...records: IntegrationGrant[]): Parameters<typeof hidPatternsOf>[0] {
  return { entries: () => entries, grants: { get: (each: string) => records.find((record) => record.principal === each) } as never }
}

describe('the devices an installed Account may be offered now', () => {
  it('are its declared filters, as patterns, while a row is on and the record holds the device grant switched on', () => {
    const entries = seeded(installed(ledger, 'account'))
    expect(hidPatternsOf(serviceOf(entries, withHid(true)), principal)).toEqual(['vendor=2c97', 'vendor=1209,product=0001'])
    expect(holdsHid(serviceOf(entries, withHid(true)), principal)).toBe(true)
  })

  it('are none while the person switched the device grant off, without a record, or with the device grant never listed', () => {
    const entries = seeded(installed(ledger, 'account'))
    expect(holdsHid(serviceOf(entries, withHid(false)), principal)).toBe(false)
    expect(holdsHid(serviceOf(entries), principal)).toBe(false)
    expect(holdsHid(serviceOf(entries, grantFor(ledger)), principal)).toBe(false)
  })

  it('are none while every row of the Account is off, or while it waits for the person to accept its publisher', () => {
    const off = seeded(installed(ledger, 'account')).map((entry) => ({ ...entry, state: 'off' as const }))
    expect(holdsHid(serviceOf(off, withHid(true)), principal)).toBe(false)
    const stopped = { ...withHid(true), stopped: { reason: 'new-publisher', at: 1 } } as IntegrationGrant
    expect(holdsHid(serviceOf(seeded(installed(ledger, 'account')), stopped), principal)).toBe(false)
  })

  it('are none for an Account that declares no filters, for another type, and for another principal', () => {
    const { hid: _declared, ...bare } = ledger
    expect(holdsHid(serviceOf(seeded(installed(bare, 'account')), { ...withHid(true), declarationHash: 'x'.repeat(64) }), principal)).toBe(false)
    expect(holdsHid(serviceOf(seeded(installed(ledger, 'account')), withHid(true)), integrationPrincipal(ORIGIN, 'other') ?? '')).toBe(false)
    expect(holdsHid(serviceOf(seeded(installed(ledger, 'account')), { ...withHid(true), type: 'crypto' }), principal)).toBe(false)
  })
})
