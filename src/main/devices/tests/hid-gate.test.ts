import { describe, expect, it, vi } from 'vitest'
import { createHidGate } from '../hid-gate.js'
import { deviceKey, integrationDeviceKey, type HidDeviceInfo } from '../hid-policy.js'

const APP = 'https://wallet.example'
const SITE = 'https://shop.example'
const NANO: HidDeviceInfo = { vendorId: 0x2c97, productId: 0x4011, serialNumber: '0001', name: 'Nano X' }
const OTHER: HidDeviceInfo = { vendorId: 0x046d, productId: 0xc52b, name: 'Receiver' }

function setup (options: { patterns?: readonly string[], approved?: string[], blocked?: boolean } = {}) {
  const approved = new Set((options.approved ?? []).map((origin) => origin))
  const keys = new Set<string>()
  const requestAsk = vi.fn()
  const gate = createHidGate({
    approvals: { has: (origin, key) => approved.has(origin) && keys.has(key) },
    declaresHid: (origin) => origin === APP,
    appPatterns: (origin) => origin === APP ? options.patterns : undefined,
    siteBlocked: () => options.blocked === true,
    requestAsk
  })
  return { gate, requestAsk, approve: (device: HidDeviceInfo) => { keys.add(deviceKey(device)) } }
}

describe('mayUse (the permission check)', () => {
  it('is true for an app holding the grant and false for one that does not', () => {
    expect(setup({ patterns: ['vendor=2c97'] }).gate.mayUse(APP)).toBe(true)
    expect(setup({}).gate.mayUse(APP)).toBe(false)
  })

  it('is true for a website unless its devices setting is Block', () => {
    expect(setup().gate.mayUse(SITE)).toBe(true)
    expect(setup({ blocked: true }).gate.mayUse(SITE)).toBe(false)
  })
})

describe('devicePermission', () => {
  it('asks once for a matching device of an app, answers no meanwhile, and never asks about another vendor', () => {
    const { gate, requestAsk } = setup({ patterns: ['vendor=2c97'] })
    expect(gate.devicePermission(APP, NANO)).toBe(false)
    expect(requestAsk).toHaveBeenCalledWith(APP, NANO)
    requestAsk.mockClear()
    expect(gate.devicePermission(APP, OTHER)).toBe(false)
    expect(requestAsk).not.toHaveBeenCalled()
  })

  it('allows a device the person approved, and does not ask', () => {
    const { gate, requestAsk, approve } = setup({ patterns: ['vendor=2c97'], approved: [APP] })
    approve(NANO)
    expect(gate.devicePermission(APP, NANO)).toBe(true)
    expect(requestAsk).not.toHaveBeenCalled()
  })

  it('does not allow an approved device once the grant no longer matches it', () => {
    const { gate, approve } = setup({ patterns: ['vendor=1209'], approved: [APP] })
    approve(NANO)
    expect(gate.devicePermission(APP, NANO)).toBe(false)
  })

  it('stops asking about a device the person declined, until the session ends', () => {
    const { gate, requestAsk } = setup({ patterns: ['vendor=2c97'] })
    gate.decline(APP, NANO)
    expect(gate.devicePermission(APP, NANO)).toBe(false)
    expect(requestAsk).not.toHaveBeenCalled()
    expect(gate.devicePermission(APP, { ...NANO, serialNumber: '0002' })).toBe(false)
    expect(requestAsk).toHaveBeenCalledOnce()
  })

  it('never asks about a device for a website, and allows only one it approved', () => {
    const { gate, requestAsk, approve } = setup({ approved: [SITE] })
    expect(gate.devicePermission(SITE, NANO)).toBe(false)
    expect(requestAsk).not.toHaveBeenCalled()
    approve(NANO)
    expect(gate.devicePermission(SITE, NANO)).toBe(true)
    expect(gate.devicePermission(APP, NANO)).toBe(false)
  })
})

describe('chooserDevices', () => {
  it('offers an app only the devices its grant matches', () => {
    const { gate } = setup({ patterns: ['vendor=2c97'] })
    expect(gate.chooserDevices(APP, [NANO, OTHER])).toEqual([NANO])
  })

  it('offers a website every device Chromium listed, and nothing when it is blocked', () => {
    expect(setup().gate.chooserDevices(SITE, [NANO, OTHER])).toEqual([NANO, OTHER])
    expect(setup({ blocked: true }).gate.chooserDevices(SITE, [NANO])).toBeNull()
  })

  it('offers an app without the grant no chooser at all', () => {
    expect(setup({}).gate.chooserDevices(APP, [NANO])).toBeNull()
  })

  it('offers an empty list for an app whose devices are not connected', () => {
    expect(setup({ patterns: ['vendor=2c97'] }).gate.chooserDevices(APP, [OTHER])).toEqual([])
  })
})

describe('the person\'s block', () => {
  it('wins over an app\'s grant: no chooser, no approved device, and no question', () => {
    const { gate, approve, requestAsk } = setup({ patterns: ['vendor=2c97'], approved: [APP], blocked: true })
    approve(NANO)
    expect(gate.mayUse(APP)).toBe(false)
    expect(gate.chooserDevices(APP, [NANO])).toBeNull()
    expect(gate.devicePermission(APP, NANO)).toBe(false)
    expect(requestAsk).not.toHaveBeenCalled()
  })
})

describe('an integration', () => {
  const LEDGER = 'integration:https://ledger.example#ledger'
  const REENUMERATED: HidDeviceInfo = { ...NANO, productId: 0x4015, name: 'Nano X (Ethereum)' }

  function integrationGate (options: { patterns?: readonly string[], approved?: HidDeviceInfo[] } = {}) {
    const approved = new Set((options.approved ?? []).map((device) => integrationDeviceKey(device)))
    const requestAsk = vi.fn()
    const gate = createHidGate({
      approvals: { has: () => true },
      declaresHid: () => true,
      appPatterns: () => ['vendor=2c97'],
      siteBlocked: () => false,
      requestAsk,
      integrations: {
        approvals: { has: (principal, key) => principal === LEDGER && approved.has(key) },
        patterns: (principal) => principal === LEDGER ? options.patterns : undefined
      }
    })
    return { gate, requestAsk }
  }

  it('may use hid only while its grant row hands out filters', () => {
    expect(integrationGate({ patterns: ['vendor=2c97'] }).gate.integrationMayUse(LEDGER)).toBe(true)
    expect(integrationGate({}).gate.integrationMayUse(LEDGER)).toBe(false)
    expect(integrationGate({ patterns: ['vendor=2c97'] }).gate.integrationMayUse('integration:https://other.example#ledger')).toBe(false)
  })

  it('is handed an approved device that re-enumerated, and never asked about a device that was not approved', () => {
    const { gate, requestAsk } = integrationGate({ patterns: ['vendor=2c97'], approved: [NANO] })
    expect(gate.integrationDevicePermission(LEDGER, REENUMERATED)).toBe(true)
    expect(gate.integrationDevicePermission(LEDGER, { ...NANO, serialNumber: '0002' })).toBe(false)
    expect(requestAsk).not.toHaveBeenCalled()
  })

  it('is handed nothing of what an origin of the same name approved, and the origin nothing of its own', () => {
    const { gate } = integrationGate({ patterns: ['vendor=2c97'], approved: [] })
    expect(gate.integrationDevicePermission(LEDGER, NANO)).toBe(false)
    const siteApproved = createHidGate({ approvals: { has: () => true }, declaresHid: () => false, appPatterns: () => undefined, siteBlocked: () => false, requestAsk: vi.fn() })
    expect(siteApproved.devicePermission('https://ledger.example', NANO)).toBe(true)
    expect(siteApproved.integrationDevicePermission(LEDGER, NANO)).toBe(false)
  })

  it('lists in the chooser only the devices its declared filters match, and nothing while the row is off', () => {
    const listed = [NANO, OTHER]
    expect(integrationGate({ patterns: ['vendor=2c97'] }).gate.integrationChooserDevices(LEDGER, listed)).toEqual([NANO])
    expect(integrationGate({}).gate.integrationChooserDevices(LEDGER, listed)).toBeNull()
  })

  it('offers and hands over only a device that has a serial number, since without one an approval would stand for every device of the model', () => {
    const bare: HidDeviceInfo = { vendorId: 0x2c97, productId: 0x4011, name: 'Nano X' }
    const empty: HidDeviceInfo = { ...bare, serialNumber: '' }
    const { gate } = integrationGate({ patterns: ['vendor=2c97'], approved: [bare, empty] })
    expect(gate.integrationChooserDevices(LEDGER, [bare, empty, NANO])).toEqual([NANO])
    expect(gate.integrationDevicePermission(LEDGER, bare)).toBe(false)
    expect(gate.integrationDevicePermission(LEDGER, empty)).toBe(false)
    expect(gate.integrationDevicePermission(LEDGER, NANO)).toBe(false)
  })
})
