import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { AccountIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { hidGrantEnded, hidPatternsOf, holdsHid } from '../hid-grant.js'
import type { LedgerReading } from '../ledger-reading.js'
import { ORIGIN, grantFor, installed, seeded } from './support.js'

const DESCRIPTOR = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
const ledgerAccount: AccountIntegration = { type: 'account', id: 'ledger', name: 'Ledger', descriptors: [DESCRIPTOR], capabilities: { devices: { hid: [{ vendorId: 0x2c97 }, { vendorId: 0x1209, productId: 1 }] } } }
const principal = integrationPrincipal(ORIGIN, 'ledger') ?? ''
const record = (): IntegrationGrant => grantFor(ledgerAccount, ORIGIN, { grants: [{ id: 'account', risk: 10, optional: false, on: true }] })

/** The ledger as the broker reads it: what each principal holds under each kind. */
const ledgerOf = (held: Readonly<Record<string, readonly string[]>> = {}, registered = true): LedgerReading => ({ grantedPatternsSync: (who, kind) => who === principal ? held[kind] : undefined, isRegisteredSync: () => registered })
const GRANTED = ledgerOf({ 'devices.hid': ['vendor=2c97', 'vendor=1209,product=0001'] })

function serviceOf (entries: readonly IntegrationEntry[], ...records: IntegrationGrant[]): Parameters<typeof hidPatternsOf>[0] {
  return { entries: () => entries, grants: { get: (each: string) => records.find((one) => one.principal === each) } as never }
}

describe('the devices an installed Account may be offered now', () => {
  it('are the patterns the ledger holds for it, while a row is on and its record is not waiting for the person', () => {
    const entries = seeded(installed(ledgerAccount, 'account'))
    expect(hidPatternsOf(serviceOf(entries, record()), GRANTED, principal)).toEqual(['vendor=2c97', 'vendor=1209,product=0001'])
    expect(holdsHid(serviceOf(entries, record()), GRANTED, principal)).toBe(true)
  })

  it('are none while the ledger holds no device grant for it, whatever its record says', () => {
    const entries = seeded(installed(ledgerAccount, 'account'))
    expect(holdsHid(serviceOf(entries, record()), ledgerOf(), principal)).toBe(false)
    expect(holdsHid(serviceOf(entries, record()), ledgerOf({ 'devices.hid': [] }), principal)).toBe(false)
    expect(holdsHid(serviceOf(entries, record()), ledgerOf({ 'media.camera': [] }), principal)).toBe(false)
    // A record that still lists a device row switched on does not grant what the ledger does not hold.
    const staleRow = { ...record(), grants: [...record().grants, { id: 'hid', risk: 8, optional: true, on: true }] }
    expect(holdsHid(serviceOf(entries, staleRow), ledgerOf(), principal)).toBe(false)
  })

  it('are none without a record, while every row of the Account is off, or while it waits for the person to accept its publisher', () => {
    const entries = seeded(installed(ledgerAccount, 'account'))
    expect(holdsHid(serviceOf(entries), GRANTED, principal)).toBe(false)
    const off = entries.map((entry) => ({ ...entry, state: 'off' as const }))
    expect(holdsHid(serviceOf(off, record()), GRANTED, principal)).toBe(false)
    const stopped = { ...record(), stopped: { reason: 'new-publisher', at: 1 } } as IntegrationGrant
    expect(holdsHid(serviceOf(entries, stopped), GRANTED, principal)).toBe(false)
  })

  it('are none for an Account that declares no filters, for another type, for another principal and for a built-in row', () => {
    const { capabilities: _declared, ...bare } = ledgerAccount
    expect(holdsHid(serviceOf(seeded(installed(bare, 'account')), { ...record(), declarationHash: 'x'.repeat(64) }), GRANTED, principal)).toBe(false)
    expect(holdsHid(serviceOf(seeded(installed(ledgerAccount, 'account')), record()), GRANTED, integrationPrincipal(ORIGIN, 'other') ?? '')).toBe(false)
    expect(holdsHid(serviceOf(seeded(installed(ledgerAccount, 'account')), { ...record(), type: 'crypto' }), GRANTED, principal)).toBe(false)
    expect(holdsHid(serviceOf(seeded(installed(ledgerAccount, 'account')).map((entry) => ({ ...entry, builtIn: true as const })), record()), GRANTED, principal)).toBe(false)
  })
})

describe('the end of the device grant of an Account', () => {
  it('is when the Account is removed, lists no filters any more, or the ledger no longer holds the grant', () => {
    const { capabilities: _declared, ...bare } = ledgerAccount
    expect(hidGrantEnded(serviceOf([]), GRANTED, principal)).toBe(true)
    expect(hidGrantEnded(serviceOf(seeded(installed(bare, 'account')), record()), GRANTED, principal)).toBe(true)
    expect(hidGrantEnded(serviceOf(seeded(installed(ledgerAccount, 'account')), record()), ledgerOf(), principal)).toBe(true)
  })

  it('cannot be said of an Account the broker has not registered, whose ledger holds nothing yet, unless its row is gone or lists no filters', () => {
    const { capabilities: _declared, ...bare } = ledgerAccount
    const unregistered = ledgerOf({}, false)
    expect(hidGrantEnded(serviceOf(seeded(installed(ledgerAccount, 'account')), record()), unregistered, principal)).toBe(false)
    expect(hidGrantEnded(serviceOf([]), unregistered, principal)).toBe(true)
    expect(hidGrantEnded(serviceOf(seeded(installed(bare, 'account')), record()), unregistered, principal)).toBe(true)
  })

  it('is not when the ledger holds it, nor when the whole Account is switched off or waits for its publisher, since it is there again when it is back', () => {
    expect(hidGrantEnded(serviceOf(seeded(installed(ledgerAccount, 'account')), record()), GRANTED, principal)).toBe(false)
    const off = seeded(installed(ledgerAccount, 'account')).map((entry) => ({ ...entry, state: 'off' as const }))
    expect(hidGrantEnded(serviceOf(off, record()), GRANTED, principal)).toBe(false)
    expect(hidGrantEnded(serviceOf(seeded(installed(ledgerAccount, 'account')), { ...record(), stopped: { reason: 'new-publisher', at: 1 } } as IntegrationGrant), GRANTED, principal)).toBe(false)
  })
})
