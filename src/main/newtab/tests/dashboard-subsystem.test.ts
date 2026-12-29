import { describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { SubsystemContext } from '../../registry.js'
import { endListGrantWithDashboard, seedPrivateGrants } from '../dashboard-subsystem.js'
import { INTEGRATION_LIST_CODE } from '../dashboard-commands.js'
import { builtinRow, installedRow, SITE } from './dashboard-fixtures.js'
import { widgetRow } from './widget-fixtures.js'

function brokerRig () {
  const grant = vi.fn()
  const plan = vi.fn((_origin: string, codes: readonly string[]) => ({ codes: codes.map((code) => ({ code, known: true })) }))
  return { grant, plan, ctx: { broker: { use: { plan, grant } } } as unknown as SubsystemContext }
}

describe('the list grant a private window gives its dashboards', () => {
  it('is given to an allowed dashboard and never to a widget row, which asks for nothing', () => {
    const { ctx, grant } = brokerRig()
    seedPrivateGrants(ctx, [installedRow({ privateWindows: true }), widgetRow(undefined, { privateWindows: true })])
    expect(grant).toHaveBeenCalledTimes(1)
    expect(grant.mock.calls[0]?.[2]).toMatchObject({ groups: [{ code: INTEGRATION_LIST_CODE, groups: ['read'] }] })
  })
})

describe('the list grant a private window gives its dashboards, narrowed to the one in use', () => {
  it('goes to the active dashboard alone: a row that is idle, or a second one, is given nothing', () => {
    const second = installedRow({ id: 'https://two.eth#home', origin: 'https://two.eth', privateWindows: true })
    const idle = installedRow({ id: 'https://three.eth#home', origin: 'https://three.eth', state: 'idle', privateWindows: true })
    const { ctx, grant } = brokerRig()
    seedPrivateGrants(ctx, [builtinRow({ state: 'idle' }), idle, installedRow({ privateWindows: true }), second])
    expect(grant.mock.calls.map((call) => call[0])).toEqual([SITE])
  })

  it('goes to no one while Orivon\'s own new tab is in use, or no dashboard is', () => {
    const { ctx, grant } = brokerRig()
    seedPrivateGrants(ctx, [builtinRow(), installedRow({ state: 'idle', privateWindows: true })])
    seedPrivateGrants(ctx, [builtinRow({ state: 'idle' }), installedRow({ state: 'idle', privateWindows: true })])
    expect(grant).not.toHaveBeenCalled()
  })
})

describe('the list grant ends with its dashboard', () => {
  function rig (first: readonly IntegrationEntry[]) {
    let rows = first
    let listener = (): void => {}
    const revoke = vi.fn(() => true)
    const stop = vi.fn()
    const watch = endListGrantWithDashboard({ entries: () => rows, onChange: (each) => { listener = each; return stop } }, () => ({ use: { revoke } }) as never)
    return { revoke, stop, watch, change: (next: readonly IntegrationEntry[]) => { rows = next; listener() } }
  }
  const using = [builtinRow({ state: 'idle' }), installedRow()]

  it('is taken from the origin when the person goes back to Orivon\'s new tab, switches the dashboard off or removes it', () => {
    for (const after of [[builtinRow(), installedRow({ state: 'idle' })], [builtinRow({ state: 'idle' }), installedRow({ state: 'off' })], [builtinRow()]]) {
      const { revoke, change } = rig(using)
      change(after)
      expect(revoke).toHaveBeenCalledWith(SITE, INTEGRATION_LIST_CODE)
    }
  })

  it('stays while the origin still has the dashboard in use, and when nothing about the dashboard changed', () => {
    const { revoke, change } = rig(using)
    change([builtinRow({ state: 'idle' }), installedRow({ name: 'Renamed' })])
    change(using)
    expect(revoke).not.toHaveBeenCalled()
  })

  it('is taken once: a later change that leaves the origin out again revokes nothing more, and the watch can be stopped', () => {
    const { revoke, change, watch, stop } = rig(using)
    change([builtinRow(), installedRow({ state: 'idle' })])
    change([builtinRow(), installedRow({ state: 'idle' }), installedRow({ id: 'https://two.eth#home', origin: 'https://two.eth', state: 'idle' })])
    expect(revoke).toHaveBeenCalledTimes(1)
    watch()
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('does nothing when the browser has no broker yet', () => {
    let rows: readonly IntegrationEntry[] = using
    let listener = (): void => {}
    endListGrantWithDashboard({ entries: () => rows, onChange: (each) => { listener = each; return () => {} } }, () => undefined)
    rows = [builtinRow(), installedRow({ state: 'idle' })]
    expect(() => { listener() }).not.toThrow()
  })
})
