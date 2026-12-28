import { describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createDashboardService } from '../dashboard-service.js'
import type { DashboardDeps } from '../dashboard-service.js'
import { builtinRow, DASH_ID, installedRow } from './dashboard-fixtures.js'

const HASH = 'c'.repeat(64)

function rig (initial: readonly IntegrationEntry[], prepare: DashboardDeps['prepare'] = async () => {}, forget?: DashboardDeps['forget']) {
  let rows = initial
  const listeners = new Set<() => void>()
  const set = (next: readonly IntegrationEntry[]): void => { rows = next; for (const listener of [...listeners]) listener() }
  const service = createDashboardService({
    integrations: {
      privateSession: false,
      entries: () => rows,
      grants: { get: () => ({ bundleHash: HASH }) } as never,
      onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
    },
    healthOf: () => ({ status: 'working' }),
    prepare,
    ...(forget === undefined ? {} : { forget }),
    log: () => {}
  })
  return { service, set }
}

const chosen = [builtinRow({ state: 'idle' }), installedRow()]

describe('the dashboard service', () => {
  it('shows the built-in until the session of the chosen dashboard is ready, then the dashboard', async () => {
    let finish: () => void = () => {}
    const prepare = vi.fn(async () => await new Promise<void>((resolve) => { finish = resolve }))
    const { service } = rig(chosen, prepare)
    expect(service.pick().kind).toBe('builtin')
    expect(service.notice()).toBeUndefined()
    finish()
    await service.settled()
    expect(service.pick()).toMatchObject({ kind: 'integration', bundleHash: HASH })
    expect(prepare).toHaveBeenCalledTimes(1)
  })

  it('makes a session once for a choice, however often the registry changes', async () => {
    const prepare = vi.fn(async () => {})
    const { service, set } = rig([builtinRow()], prepare)
    await service.settled()
    expect(prepare).not.toHaveBeenCalled()
    set(chosen)
    await service.settled()
    set([...chosen])
    await service.settled()
    expect(prepare).toHaveBeenCalledTimes(1)
  })

  it('shows the built-in with the reason when the session cannot be made, and when a page did not load, until the person tries again', async () => {
    const { service } = rig(chosen, async () => { throw new Error('no pin') })
    await service.settled()
    expect(service.pick().kind).toBe('builtin')
    expect(service.notice()).toMatchObject({ id: DASH_ID, reason: 'did-not-load' })

    const ok = rig(chosen)
    await ok.service.settled()
    expect(ok.service.pick().kind).toBe('integration')
    const told = vi.fn()
    ok.service.onChange(told)
    ok.service.loadFailed(DASH_ID)
    ok.service.loadFailed(DASH_ID)
    expect(told).toHaveBeenCalledTimes(1)
    expect(ok.service.pick().kind).toBe('builtin')
    expect(ok.service.notice()).toMatchObject({ reason: 'did-not-load' })
    ok.service.tryAgain()
    await ok.service.settled()
    expect(ok.service.pick().kind).toBe('integration')
    expect(ok.service.notice()).toBeUndefined()
  })

  it('goes back to the built-in without a notice when the dashboard is removed', async () => {
    const { service, set } = rig(chosen)
    await service.settled()
    set([builtinRow()])
    expect(service.pick().kind).toBe('builtin')
    expect(service.notice()).toBeUndefined()
  })

  it('clears what the session of a dashboard held once the dashboard is removed, and not before', async () => {
    const forget = vi.fn(async () => {})
    const { service, set } = rig(chosen, async () => {}, forget)
    await service.settled()
    set([builtinRow(), installedRow({ state: 'idle' })])
    expect(forget).not.toHaveBeenCalled()
    set([builtinRow()])
    expect(forget).toHaveBeenCalledTimes(1)
    expect(forget).toHaveBeenCalledWith(expect.stringMatching(/^persist:dashboard-[0-9a-f]{32}$/))
    set([builtinRow()])
    expect(forget).toHaveBeenCalledTimes(1)
  })

  it('clears the data of a dashboard that was never prepared in this run when it is removed', async () => {
    const forget = vi.fn(async () => {})
    const { service, set } = rig([builtinRow(), installedRow({ state: 'idle' })], async () => {}, forget)
    await service.settled()
    set([builtinRow()])
    expect(forget).toHaveBeenCalledTimes(1)
    set([builtinRow()])
    expect(forget).toHaveBeenCalledTimes(1)
  })

  it('stops following the registry when disposed', async () => {
    const prepare = vi.fn(async () => {})
    const { service, set } = rig([builtinRow()], prepare)
    service.dispose()
    set(chosen)
    expect(prepare).not.toHaveBeenCalled()
  })
})
