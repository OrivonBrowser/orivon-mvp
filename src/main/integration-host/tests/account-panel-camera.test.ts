import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { AccountIntegration, Integration } from '../../../contracts/index.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { ORIGIN, cryptoDeclaration, grantFor, installed, nodeDeclaration, seeded } from '../../integrations/tests/support.js'
import type { LedgerReading } from '../../integrations/ledger-reading.js'
import { panelMayUseCamera } from '../account-panel.js'

const DESCRIPTOR = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
const signer: AccountIntegration = { type: 'account', id: 'signer', name: 'Signer', hosting: 'page', entry: 'host.html', panel: 'panel.html', descriptors: [DESCRIPTOR], capabilities: { media: { camera: true } } }
const principal = integrationPrincipal(ORIGIN, 'signer') ?? ''
const record = (): IntegrationGrant => grantFor(signer, ORIGIN, { grants: [] })
/** The ledger as the broker reads it: the camera is held for the Account or it is not. */
const ledgerOf = (camera: boolean): LedgerReading => ({ grantedPatternsSync: (who, kind) => who === principal && kind === 'media.camera' && camera ? [] : undefined, isRegisteredSync: () => true })
const LEDGER = ledgerOf(true)
const installedOrigin = (): boolean => false

const rowsOf = (...declarations: Integration[]): readonly IntegrationEntry[] => seeded(installed(signer, 'account'), ...declarations.map((each) => installed(each, 'BTC_NET_0_1')))
const registry = (entries: readonly IntegrationEntry[], grant: IntegrationGrant = record()): Parameters<typeof panelMayUseCamera>[0] =>
  ({ entries: () => entries, grants: { get: (each: string) => (each === grant.principal ? grant : undefined) } }) as unknown as Parameters<typeof panelMayUseCamera>[0]

describe('whether an Account\'s panel may use the camera now', () => {
  it('is yes while the ledger holds the Account\'s camera grant and its origin leaves it a panel', () => {
    expect(panelMayUseCamera(registry(rowsOf()), LEDGER, principal, installedOrigin)).toBe(true)
  })

  it('is no without the grant in the ledger, which is read at each question', () => {
    expect(panelMayUseCamera(registry(rowsOf()), ledgerOf(false), principal, installedOrigin)).toBe(false)
    expect(panelMayUseCamera({ entries: () => rowsOf(), grants: { get: () => undefined } } as never, LEDGER, principal, installedOrigin)).toBe(false)
  })

  it('is yes beside a sibling that reads through an official code only where the build carries the origin', () => {
    const reader = { ...cryptoDeclaration('reader'), uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'Read.' }] } as Integration
    const entries = seeded(installed(signer, 'account'), installed(reader, 'XMR_0_1'))
    expect(panelMayUseCamera(registry(entries), LEDGER, principal, (origin) => origin === ORIGIN)).toBe(true)
    expect(panelMayUseCamera(registry(entries), LEDGER, principal, installedOrigin)).toBe(false)
  })

  it('is no once the origin holds a network entry beside the Account: such an origin is left no panel', () => {
    expect(panelMayUseCamera(registry(rowsOf(nodeDeclaration('node', ['BTC_NET_0_1']))), LEDGER, principal, installedOrigin)).toBe(false)
  })

  it('is no for a code the origin uses, a principal it does not know, and an integration that is not an Account', () => {
    expect(panelMayUseCamera(registry(seeded(installed({ ...signer, uses: [{ code: 'ETH_NET_0_1', why: 'read' }] }, 'account'))), LEDGER, principal, installedOrigin)).toBe(false)
    expect(panelMayUseCamera(registry(rowsOf()), LEDGER, integrationPrincipal(ORIGIN, 'other') ?? '', installedOrigin)).toBe(false)
    const crypto = cryptoDeclaration('signer')
    expect(panelMayUseCamera(registry(seeded(installed(crypto, 'XMR_0_1')), grantFor(crypto, ORIGIN)), LEDGER, integrationPrincipal(ORIGIN, 'signer') ?? '', installedOrigin)).toBe(false)
  })
})
