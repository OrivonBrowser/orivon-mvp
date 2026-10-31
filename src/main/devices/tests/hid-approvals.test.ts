import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HidApprovals, INTEGRATION_SUBJECTS, integrationHidApprovals, MAX_PER_ORIGIN, parseHidApprovals } from '../hid-approvals.js'
import { deviceKey, integrationDeviceKey } from '../hid-policy.js'

const APP = 'https://wallet.example'
const OTHER = 'https://other.example'
const NANO = { vendorId: 0x2c97, productId: 0x4011, serialNumber: '0001', name: 'Nano X' }
const SECOND = { ...NANO, serialNumber: '0002' }

let dir: string | undefined
afterEach(() => { if (dir !== undefined) rmSync(dir, { recursive: true, force: true }); dir = undefined })
const fileIn = (): string => { dir = mkdtempSync(join(tmpdir(), 'hid-approvals-')); return join(dir, 'hid-devices.json') }

describe('HidApprovals', () => {
  it('remembers an approval for the origin and device only', () => {
    const store = new HidApprovals(null, () => 7)
    store.approve(APP, NANO)
    expect(store.has(APP, deviceKey(NANO))).toBe(true)
    expect(store.has(APP, deviceKey(SECOND))).toBe(false)
    expect(store.has(OTHER, deviceKey(NANO))).toBe(false)
    expect(store.list(APP)).toEqual([{ key: deviceKey(NANO), vendorId: 0x2c97, productId: 0x4011, serialNumber: '0001', name: 'Nano X', approvedAt: 7 }])
  })

  it('approving twice keeps one row, and reports a change only the first time', () => {
    const store = new HidApprovals(null)
    const changed = vi.fn()
    store.onChange(changed)
    store.approve(APP, NANO)
    store.approve(APP, NANO)
    expect(store.list(APP)).toHaveLength(1)
    expect(changed).toHaveBeenCalledTimes(1)
    expect(changed).toHaveBeenCalledWith(APP)
  })

  it('says so when an origin holds as many as it may, and still reports an approved one as approved', () => {
    const store = new HidApprovals(null)
    for (let serial = 0; serial < MAX_PER_ORIGIN; serial += 1) expect(store.approve(APP, { ...NANO, serialNumber: String(serial) })).toBe(true)
    expect(store.approve(APP, { ...NANO, serialNumber: 'one too many' })).toBe(false)
    expect(store.has(APP, deviceKey({ ...NANO, serialNumber: 'one too many' }))).toBe(false)
    expect(store.approve(APP, { ...NANO, serialNumber: '0' })).toBe(true)
  })

  it('forgets one device, then every device of an origin', () => {
    const store = new HidApprovals(null)
    store.approve(APP, NANO)
    store.approve(APP, SECOND)
    store.approve(OTHER, NANO)
    expect(store.forget(APP, deviceKey(NANO))).toBe(true)
    expect(store.forget(APP, deviceKey(NANO))).toBe(false)
    expect(store.has(APP, deviceKey(SECOND))).toBe(true)
    expect(store.forgetOrigin(APP)).toBe(true)
    expect(store.list(APP)).toEqual([])
    expect(store.has(OTHER, deviceKey(NANO))).toBe(true)
    expect(store.forgetOrigin(APP)).toBe(false)
  })

  it('survives a restart for an origin that may be persisted', () => {
    const path = fileIn()
    const first = new HidApprovals(path)
    first.approve(APP, NANO)
    expect(new HidApprovals(path).has(APP, deviceKey(NANO))).toBe(true)
    first.forget(APP, deviceKey(NANO))
    expect(new HidApprovals(path).has(APP, deviceKey(NANO))).toBe(false)
  })

  it('writes nothing for a loopback or plain-http origin', () => {
    const path = fileIn()
    const store = new HidApprovals(path)
    store.approve('http://127.0.0.1:8080', NANO)
    expect(store.has('http://127.0.0.1:8080', deviceKey(NANO))).toBe(true)
    expect(() => readFileSync(path, 'utf8')).toThrow()
  })

  it('keeps a private session in memory', () => {
    const store = new HidApprovals(null)
    store.approve(APP, NANO)
    expect(new HidApprovals(null).has(APP, deviceKey(NANO))).toBe(false)
  })

  it('starts empty from a file it cannot read', () => {
    const path = fileIn()
    writeFileSync(path, '{not json')
    expect(new HidApprovals(path).list(APP)).toEqual([])
  })
})

describe('parseHidApprovals', () => {
  it('keeps only well-formed rows under a canonical origin, with the key it recomputes', () => {
    const raw = JSON.stringify({
      version: 1,
      origins: {
        [APP]: [
          { vendorId: 1, productId: 2, serialNumber: 's', name: 'n', approvedAt: 5, key: 'forged' },
          { vendorId: 'x', productId: 2 },
          { vendorId: 70000, productId: 2 },
          'junk'
        ],
        'https://Wallet.Example/path': [{ vendorId: 1, productId: 2 }]
      }
    })
    const parsed = parseHidApprovals(raw)
    expect([...parsed.keys()]).toEqual([APP])
    expect(parsed.get(APP)).toEqual([{ key: deviceKey({ vendorId: 1, productId: 2, serialNumber: 's', name: 'n' }), vendorId: 1, productId: 2, serialNumber: 's', name: 'n', approvedAt: 5 }])
  })

  it('refuses another version', () => {
    expect(parseHidApprovals(JSON.stringify({ version: 2, origins: { [APP]: [{ vendorId: 1, productId: 2 }] } })).size).toBe(0)
  })
})

describe('HidApprovals of integrations', () => {
  const LEDGER = 'integration:https://ledger.example#ledger'
  const ELSEWHERE = 'integration:https://ledger.example#other'
  const REENUMERATED = { ...NANO, productId: 0x4015, name: 'Nano X (Ethereum)' }

  it('files an approval under the principal and the integration key, so a device that re-enumerates stays approved', () => {
    const store = new HidApprovals(null, () => 3, INTEGRATION_SUBJECTS)
    store.approve(LEDGER, NANO)
    expect(store.has(LEDGER, integrationDeviceKey(REENUMERATED))).toBe(true)
    expect(store.has(ELSEWHERE, integrationDeviceKey(NANO))).toBe(false)
    expect(store.list(LEDGER)).toHaveLength(1)
  })

  it('refuses a subject that is not exactly an integration principal, and an integration subject in a store of origins', () => {
    const integrations = new HidApprovals(null, () => 3, INTEGRATION_SUBJECTS)
    expect(integrations.approve(APP, NANO)).toBe(false)
    expect(integrations.approve('integration:https://ledger.example', NANO)).toBe(false)
    expect(integrations.approve('integration:https://ledger.example#Bad Id', NANO)).toBe(false)
    expect(integrations.origins()).toEqual([])
    expect(new HidApprovals(null).approve(LEDGER, NANO)).toBe(false)
  })

  it('is kept across a restart under a principal key, which the store of origins would drop', () => {
    const path = fileIn()
    const first = new HidApprovals(path, () => 3, INTEGRATION_SUBJECTS)
    first.approve(LEDGER, NANO)
    const again = new HidApprovals(path, () => 4, INTEGRATION_SUBJECTS)
    expect(again.has(LEDGER, integrationDeviceKey(REENUMERATED))).toBe(true)
    expect(new HidApprovals(path).list(LEDGER)).toEqual([])
  })

  it('writes nothing for an integration offered from a loopback or plain-http origin', () => {
    const path = fileIn()
    const store = new HidApprovals(path, () => 3, INTEGRATION_SUBJECTS)
    store.approve('integration:http://127.0.0.1:8080#ledger', NANO)
    store.approve(LEDGER, NANO)
    const written = readFileSync(path, 'utf8')
    expect(written).toContain(LEDGER)
    expect(written).not.toContain('127.0.0.1')
  })

  it('forgets one device, or every device of the principal, and tells its listeners', () => {
    const store = new HidApprovals(null, () => 3, INTEGRATION_SUBJECTS)
    const changed = vi.fn()
    store.approve(LEDGER, NANO)
    store.approve(LEDGER, SECOND)
    store.onChange(changed)
    expect(store.forget(LEDGER, integrationDeviceKey(NANO))).toBe(true)
    expect(store.forgetOrigin(LEDGER)).toBe(true)
    expect(store.list(LEDGER)).toEqual([])
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it('rebuilds each key from the row when a file is read, so a hand-edited key grants nothing', () => {
    const parsed = parseHidApprovals(JSON.stringify({ version: 1, origins: { [LEDGER]: [{ key: 'forged', vendorId: 0x2c97, productId: 0x4011, serialNumber: '0001', approvedAt: 1 }] } }), INTEGRATION_SUBJECTS)
    expect(parsed.get(LEDGER)?.[0]?.key).toBe(integrationDeviceKey(NANO))
  })
})

describe('integrationHidApprovals', () => {
  const PRINCIPAL = 'integration:https://site.example#ledger'

  it('keeps a private session in memory: it approves, writes no file, and a new store is empty', () => {
    const folder = fileIn()
    const privateStore = integrationHidApprovals(join(folder, '..'), true)
    expect(privateStore.approve(PRINCIPAL, NANO)).toBe(true)
    expect(privateStore.has(PRINCIPAL, integrationDeviceKey(NANO))).toBe(true)
    expect(() => readFileSync(join(folder, '..', 'hid-integration-devices.json'), 'utf8')).toThrow()
    expect(integrationHidApprovals(join(folder, '..'), true).list(PRINCIPAL)).toEqual([])
  })

  it('persists in a normal session', () => {
    const folder = join(fileIn(), '..')
    integrationHidApprovals(folder, false).approve(PRINCIPAL, NANO)
    expect(integrationHidApprovals(folder, false).has(PRINCIPAL, integrationDeviceKey(NANO))).toBe(true)
  })
})
