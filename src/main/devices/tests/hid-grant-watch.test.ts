import { describe, expect, it } from 'vitest'
import { HidApprovals, INTEGRATION_SUBJECTS } from '../hid-approvals.js'
import { forgetDevicesWhenGrantEnds, forgetIntegrationDevicesWhenGrantEnds } from '../hid-grant-watch.js'

const APP = 'https://wallet.example'
const SITE = 'https://shop.example'
const NANO = { vendorId: 0x2c97, productId: 0x4011, serialNumber: '0001', name: 'Nano X' }

function setup (state: { live?: boolean, registered?: boolean, persisted?: boolean | 'record-only', patterns?: string[], declares?: boolean } = {}) {
  const approvals = new HidApprovals(null)
  approvals.approve(APP, NANO)
  approvals.approve(SITE, NANO)
  let fire: (origin: string) => void = () => {}
  const status = { live: state.live ?? true, registered: state.registered ?? true, persisted: state.persisted ?? true, patterns: state.patterns ?? ['vendor=2c97'] }
  forgetDevicesWhenGrantEnds({
    onGrantsChanged: (listener) => { fire = listener; return () => {} },
    app: {
      heldSync: (_origin, capability) => capability === 'devices.hid' && status.live,
      grantedPatternsSync: (_origin, capability) => capability === 'devices.hid' && status.live ? status.patterns : undefined,
      isRegisteredSync: () => status.registered,
      declaresSync: () => state.declares ?? true,
      persistedAppsSync: () => status.persisted === false
        ? []
        : [{ origin: APP, appName: 'Wallet', grants: status.persisted === true ? { 'devices.hid': { patterns: status.patterns, grantedAt: 0 } } : {}, pickedPaths: {} }]
    }
  }, approvals)
  return { approvals, status, fire: (origin: string) => { fire(origin) } }
}

describe('forgetDevicesWhenGrantEnds', () => {
  it('keeps an app\'s devices while it holds the grant', () => {
    const { approvals, fire } = setup()
    fire(APP)
    expect(approvals.list(APP)).toHaveLength(1)
  })

  it('forgets every device of an app once the grant is gone live and on disk', () => {
    const { approvals, status, fire } = setup()
    status.live = false
    status.persisted = 'record-only'
    fire(APP)
    expect(approvals.list(APP)).toEqual([])
  })

  it('forgets them for an app that was not opened this session, revoked through its record', () => {
    const { approvals, status, fire } = setup({ registered: false })
    status.live = false
    status.persisted = 'record-only'
    fire(APP)
    expect(approvals.list(APP)).toEqual([])
  })

  it('does not forget while either side still shows the grant', () => {
    const live = setup({ live: true, persisted: 'record-only' })
    live.fire(APP)
    expect(live.approvals.list(APP)).toHaveLength(1)
    const disk = setup({ live: false, registered: false, persisted: true })
    disk.fire(APP)
    expect(disk.approvals.list(APP)).toHaveLength(1)
  })

  it('keeps only the devices a replaced grant still matches', () => {
    const { approvals, status, fire } = setup()
    approvals.approve(APP, { vendorId: 0x046d, productId: 1, name: 'Mouse' })
    status.patterns = ['vendor=2c97,product=4012']
    fire(APP)
    expect(approvals.list(APP)).toEqual([])
    status.patterns = ['vendor=2c97']
    approvals.approve(APP, NANO)
    status.patterns = ['vendor=2c97,product=4011,usagePage=ffa0']
    fire(APP)
    expect(approvals.list(APP)).toHaveLength(1)
  })

  it('leaves alone the devices of an app that declares no HID, which uses it as a website does', () => {
    const { approvals, fire } = setup({ live: false, persisted: 'record-only', declares: false })
    fire(APP)
    expect(approvals.list(APP)).toHaveLength(1)
  })

  it('leaves a website\'s devices alone: it has no grant to lose', () => {
    const { approvals, status, fire } = setup()
    status.live = false
    status.registered = false
    status.persisted = false
    fire(SITE)
    expect(approvals.list(SITE)).toHaveLength(1)
  })
})

describe('forgetIntegrationDevicesWhenGrantEnds', () => {
  const LEDGER = 'integration:https://site.example#ledger'
  const SECOND = { vendorId: 0x2c97, productId: 0x4011, serialNumber: '0001', name: 'Nano X' }
  const account = { type: 'account', id: 'ledger', name: 'Ledger', descriptors: [], capabilities: { devices: { hid: [{ vendorId: 0x2c97 }] } } }

  function rig (options: { entries: unknown[], hidOn?: boolean | undefined }) {
    const rows = { current: options.entries }
    const record = { current: options.hidOn === undefined ? undefined : { type: 'account', grants: [] } }
    // The ledger holds the device grant for the Account while `held`, and says so to whoever listens when it changes.
    const held = { current: options.hidOn === true }
    const ledgerListeners: Array<(origin: string, scope?: 'code') => void> = []
    const registered = { current: true }
    const broker = { app: { isRegisteredSync: () => registered.current, grantedPatternsSync: (who: string, kind: string) => who === LEDGER && kind === 'devices.hid' && held.current ? ['vendor=2c97'] : undefined }, onGrantsChanged: (listener: (origin: string, scope?: 'code') => void) => { ledgerListeners.push(listener); return () => {} } }
    const listeners: Array<() => void> = []
    const integrations = {
      entries: () => rows.current,
      grants: { get: () => record.current, onChange: (listener: () => void) => { listeners.push(listener); return () => {} } },
      onChange: (listener: () => void) => { listeners.push(listener); return () => {} }
    }
    const approvals = new HidApprovals(null, () => 1, INTEGRATION_SUBJECTS)
    approvals.approve(LEDGER, SECOND)
    forgetIntegrationDevicesWhenGrantEnds(integrations as never, approvals, broker as never)
    return { approvals, rows, record, held, registered, change: () => { for (const listener of listeners) listener() }, ledgerChanged: (scope?: 'code') => { for (const listener of ledgerListeners) listener(LEDGER, scope) } }
  }

  it('keeps the devices while the row is on, and while the whole Account is only switched off', () => {
    const on = rig({ entries: [{ builtIn: false, principal: LEDGER, declaration: account, state: 'on' }], hidOn: true })
    on.change()
    expect(on.approvals.list(LEDGER)).toHaveLength(1)
    on.rows.current = [{ builtIn: false, principal: LEDGER, declaration: account, state: 'off' }]
    on.change()
    expect(on.approvals.list(LEDGER)).toHaveLength(1)
  })

  it('forgets them when the ledger no longer holds the grant, and not for a change of a standard code\'s grant', () => {
    const run = rig({ entries: [{ builtIn: false, principal: LEDGER, declaration: account, state: 'on' }], hidOn: true })
    run.held.current = false
    run.ledgerChanged('code')
    expect(run.approvals.list(LEDGER)).toHaveLength(1)
    run.ledgerChanged()
    expect(run.approvals.list(LEDGER)).toEqual([])
  })

  it('keeps them through a row, a record and a ledger change before the broker has registered the Account, and forgets them at the same changes once it has and holds no grant', () => {
    const run = rig({ entries: [{ builtIn: false, principal: LEDGER, declaration: account, state: 'on' }], hidOn: undefined })
    run.registered.current = false
    run.rows.current = [{ builtIn: false, principal: LEDGER, declaration: account, state: 'off' }]
    run.change()
    run.record.current = { type: 'account', grants: [] }
    run.change()
    run.ledgerChanged()
    expect(run.approvals.list(LEDGER)).toHaveLength(1)
    run.registered.current = true
    run.change()
    expect(run.approvals.list(LEDGER)).toEqual([])
  })

  it('forgets them when the Account is removed before the broker has registered it', () => {
    const run = rig({ entries: [{ builtIn: false, principal: LEDGER, declaration: account, state: 'on' }], hidOn: undefined })
    run.registered.current = false
    run.rows.current = []
    run.change()
    expect(run.approvals.list(LEDGER)).toEqual([])
  })

  it('forgets them when the Account is removed, or no longer lists device filters', () => {
    const removed = rig({ entries: [{ builtIn: false, principal: LEDGER, declaration: account, state: 'on' }], hidOn: true })
    removed.rows.current = []
    removed.change()
    expect(removed.approvals.list(LEDGER)).toEqual([])
    const narrowed = rig({ entries: [{ builtIn: false, principal: LEDGER, declaration: account, state: 'on' }], hidOn: true })
    narrowed.rows.current = [{ builtIn: false, principal: LEDGER, declaration: { ...account, capabilities: undefined }, state: 'on' }]
    narrowed.change()
    expect(narrowed.approvals.list(LEDGER)).toEqual([])
  })
})
