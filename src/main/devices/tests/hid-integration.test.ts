import { describe, expect, it, vi } from 'vitest'
import { createHidGate } from '../hid-gate.js'
import { createIntegrationHid } from '../hid-integration.js'
import { integrationDeviceKey } from '../hid-policy.js'
import type { DeviceStripSpec } from '../../sessions/integration-hid.js'

const LEDGER = 'integration:https://ledger.example#ledger'
const nano = { deviceId: 'dev-1', vendorId: 0x2c97, productId: 0x4011, serialNumber: '0001', productName: 'x', name: 'Nano X' }
const mouse = { deviceId: 'dev-2', vendorId: 0x046d, productId: 0xc52b, name: 'Receiver' }

function setup (patterns: readonly string[] | null = ['vendor=2c97'], approve = true) {
  const approved: string[] = []
  const forget = vi.fn()
  const gate = createHidGate({
    approvals: { has: () => false },
    declaresHid: () => false,
    appPatterns: () => undefined,
    siteBlocked: () => false,
    requestAsk: vi.fn(),
    integrations: { approvals: { has: (_principal, key) => approved.includes(key) }, patterns: () => patterns ?? undefined }
  })
  const hid = createIntegrationHid({ gate, approved: () => [{ name: 'Nano X' }, {}], approve: (_principal, device) => { if (approve) approved.push(integrationDeviceKey(device)); return approve }, forget })
  return { hid, approved, forget }
}

describe('select (requestDevice in a panel)', () => {
  it('lists only the devices its filters match, hands Chromium the picked one and records the approval', async () => {
    const { hid, approved } = setup()
    const specs: DeviceStripSpec[] = []
    const id = await hid.select(LEDGER, [nano, mouse], async (spec) => { specs.push(spec); return '0' })
    expect(id).toBe('dev-1')
    expect(specs[0]?.items).toEqual([{ id: '0', title: 'Nano X', sub: 'USB 2c97:4011, serial number 0001' }])
    expect(approved).toEqual([integrationDeviceKey(nano)])
  })

  it('cancels on Cancel, on a row the strip never listed, and when no device matches', async () => {
    expect(await setup().hid.select(LEDGER, [nano], async () => null)).toBe('')
    expect(await setup().hid.select(LEDGER, [nano], async () => '7')).toBe('')
    const none = setup()
    const strip = vi.fn(async () => '0')
    expect(await none.hid.select(LEDGER, [mouse], strip)).toBe('')
    expect(strip).not.toHaveBeenCalled()
  })

  it('draws nothing for a device with no serial number', async () => {
    const strip = vi.fn(async () => '0')
    const bare = { deviceId: 'dev-3', vendorId: 0x2c97, productId: 0x4011, serialNumber: '', productName: 'x', name: 'Nano X' }
    expect(await setup().hid.select(LEDGER, [bare], strip)).toBe('')
    expect(strip).not.toHaveBeenCalled()
  })

  it('cancels while the grant is off, without drawing anything', async () => {
    const off = setup(null)
    const strip = vi.fn(async () => '0')
    expect(await off.hid.select(LEDGER, [nano], strip)).toBe('')
    expect(strip).not.toHaveBeenCalled()
  })

  it('cancels a pick whose approval could not be kept', async () => {
    expect(await setup(['vendor=2c97'], false).hid.select(LEDGER, [nano], async () => '0')).toBe('')
  })
})

describe('approvedNames', () => {
  it('names each approved device, and says USB device for one the store has no name for', () => {
    expect(setup().hid.approvedNames(LEDGER)).toEqual(['Nano X', 'USB device'])
  })
})

describe('devicePermission and forget', () => {
  it('allows only an approved matching device, and reads anything that is not a device as no', async () => {
    const { hid } = setup()
    expect(hid.devicePermission(LEDGER, nano)).toBe(false)
    await hid.select(LEDGER, [nano], async () => '0')
    expect(hid.devicePermission(LEDGER, { ...nano, productId: 0x4015 })).toBe(true)
    expect(hid.devicePermission(LEDGER, mouse)).toBe(false)
    expect(hid.devicePermission(LEDGER, 'device')).toBe(false)
    expect(hid.devicePermission(LEDGER, null)).toBe(false)
  })

  it('forgets by the integration key', () => {
    const { hid, forget } = setup()
    hid.forget(LEDGER, nano)
    hid.forget(LEDGER, 'nonsense')
    expect(forget).toHaveBeenCalledTimes(1)
    expect(forget).toHaveBeenCalledWith(LEDGER, integrationDeviceKey(nano))
  })
})
