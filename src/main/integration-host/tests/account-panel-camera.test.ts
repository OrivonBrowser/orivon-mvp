import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { AccountIntegration, Integration } from '../../../contracts/index.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { ORIGIN, cryptoDeclaration, grantFor, installed, nodeDeclaration, seeded } from '../../integrations/tests/support.js'
import { panelMayUseCamera } from '../account-panel.js'

const DESCRIPTOR = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
const signer: AccountIntegration = { type: 'account', id: 'signer', name: 'Signer', hosting: 'page', entry: 'host.html', panel: 'panel.html', descriptors: [DESCRIPTOR], camera: true }
const principal = integrationPrincipal(ORIGIN, 'signer') ?? ''
const record = (on: boolean): IntegrationGrant => grantFor(signer, ORIGIN, { grants: [{ id: 'camera', risk: 5, optional: true, on }] })

const rowsOf = (...declarations: Integration[]): readonly IntegrationEntry[] => seeded(installed(signer, 'account'), ...declarations.map((each) => installed(each, 'BTC_NET_0_1')))
const registry = (entries: readonly IntegrationEntry[], grant: IntegrationGrant = record(true)): Parameters<typeof panelMayUseCamera>[0] =>
  ({ entries: () => entries, grants: { get: (each: string) => (each === grant.principal ? grant : undefined) } }) as unknown as Parameters<typeof panelMayUseCamera>[0]

describe('whether an Account\'s panel may use the camera now', () => {
  it('is yes while the Account holds its camera grant and its origin leaves it a panel', () => {
    expect(panelMayUseCamera(registry(rowsOf()), principal)).toBe(true)
  })

  it('is no without the grant, which is read at each question', () => {
    expect(panelMayUseCamera(registry(rowsOf(), record(false)), principal)).toBe(false)
    expect(panelMayUseCamera({ entries: () => rowsOf(), grants: { get: () => undefined } } as never, principal)).toBe(false)
  })

  it('is no once the origin holds a network entry beside the Account: such an origin is left no panel', () => {
    expect(panelMayUseCamera(registry(rowsOf(nodeDeclaration('node', ['BTC_NET_0_1']))), principal)).toBe(false)
  })

  it('is no for a code the origin uses, a principal it does not know, and an integration that is not an Account', () => {
    expect(panelMayUseCamera(registry(seeded(installed({ ...signer, uses: [{ code: 'ETH_NET_0_1', why: 'read' }] }, 'account'))), principal)).toBe(false)
    expect(panelMayUseCamera(registry(rowsOf()), integrationPrincipal(ORIGIN, 'other') ?? '')).toBe(false)
    const crypto = cryptoDeclaration('signer')
    expect(panelMayUseCamera(registry(seeded(installed(crypto, 'XMR_0_1')), grantFor(crypto, ORIGIN)), integrationPrincipal(ORIGIN, 'signer') ?? '')).toBe(false)
  })
})
