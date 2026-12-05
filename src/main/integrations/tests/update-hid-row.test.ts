import { describe, expect, it, vi } from 'vitest'
import type { AccountIntegration } from '../../../contracts/index.js'
import { integrationWideningFrom } from '../../../loader/update-route.js'
import { moveAtUpdate } from '../principal-grants.js'
import type { PrincipalBroker } from '../principal-grants.js'
import { keptInRecord } from '../planned-grants.js'
import { capabilityGrantId } from '../capability-grant-id.js'

const base: AccountIntegration = { type: 'account', id: 'ledger', name: 'Ledger', descriptors: [] }
const withHid = (...vendors: number[]): AccountIntegration => ({ ...base, capabilities: { devices: { hid: vendors.map((vendorId) => ({ vendorId })) } } })
const withCamera: AccountIntegration = { ...base, capabilities: { media: { camera: true } } }
const PRINCIPAL = 'integration:https://site.example#ledger'

/** A broker that keeps what an update writes: the kinds held for the principal, with their patterns. */
function brokerWith (held: Record<string, readonly string[]>): { broker: PrincipalBroker, held: Record<string, readonly string[]> } {
  const broker: PrincipalBroker = {
    registerApp: vi.fn(async () => {}),
    forgetOrigin: vi.fn(async () => {}),
    grant: vi.fn(async (_origin: string, capability: string, patterns: readonly string[]) => { held[capability] = patterns; return {} as never }),
    revokePersisted: vi.fn(async (_origin: string, capability: string) => { delete held[capability] }),
    app: { grants: vi.fn(async () => Object.entries(held).map(([capability, patterns]) => ({ capability, patterns }))) as never }
  } as unknown as PrincipalBroker
  return { broker, held }
}

describe('an update of an Account that adds USB devices or the camera', () => {
  it('asks again for a device filter the accepted declaration did not list, and not for one it did or a narrower list', () => {
    expect(integrationWideningFrom(base, withHid(0x2c97))).toMatchObject({ capabilities: ['devices.hid'] })
    expect(integrationWideningFrom(withHid(0x2c97), withHid(0x2c97, 0x1209))).toMatchObject({ capabilities: ['devices.hid'] })
    expect(integrationWideningFrom(withHid(0x2c97, 0x1209), withHid(0x2c97))).toBeNull()
    expect(integrationWideningFrom(withHid(0x2c97), withHid(0x2c97))).toBeNull()
  })

  it('asks again when it starts declaring the camera, and not when it already did or stops', () => {
    expect(integrationWideningFrom(base, withCamera)).toMatchObject({ capabilities: ['media.camera'] })
    expect(integrationWideningFrom(withCamera, withCamera)).toBeNull()
    expect(integrationWideningFrom(withCamera, base)).toBeNull()
  })

  it('holds the answer in the ledger and never in the record of what was accepted', () => {
    expect(keptInRecord([{ id: 'account' }, { id: capabilityGrantId('devices.hid') }, { id: capabilityGrantId('media.camera') }]).map((row) => row.id)).toEqual(['account'])
  })

  it('grants a kind that was asked about again only when the person said yes, and keeps what was held', async () => {
    const refused = brokerWith({})
    await moveAtUpdate(refused.broker, { principal: PRINCIPAL, installed: base, installedVersion: '1.0.0', next: withHid(0x2c97), version: '1.1.0', typeChanged: false, asked: ['devices.hid'], accepted: [] })
    expect(refused.held).toEqual({})
    const accepted = brokerWith({})
    await moveAtUpdate(accepted.broker, { principal: PRINCIPAL, installed: base, installedVersion: '1.0.0', next: withHid(0x2c97), version: '1.1.0', typeChanged: false, asked: ['devices.hid'], accepted: ['devices.hid'] })
    expect(accepted.held).toEqual({ 'devices.hid': ['vendor=2c97'] })
  })

  it('takes a kind from the ledger when the new declaration stops listing it, so nothing it opened stays reachable', async () => {
    const run = brokerWith({ 'devices.hid': ['vendor=2c97'], 'media.camera': [] })
    await moveAtUpdate(run.broker, { principal: PRINCIPAL, installed: { ...withHid(0x2c97), capabilities: { devices: { hid: [{ vendorId: 0x2c97 }] }, media: { camera: true } } }, installedVersion: '1.0.0', next: withCamera, version: '1.1.0', typeChanged: false, asked: [], accepted: [] })
    expect(Object.keys(run.held)).toEqual(['media.camera'])
  })
})
