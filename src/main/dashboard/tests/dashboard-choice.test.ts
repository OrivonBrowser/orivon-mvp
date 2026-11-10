import { describe, expect, it } from 'vitest'
import type { IntegrationHealth } from '../../../integrations/health.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { hostPartition } from '../../integration-host/host-partition.js'
import { chooseDashboard, dashboardOriginLeft, dashboardPartition } from '../dashboard-choice.js'
import type { DashboardInputs } from '../dashboard-choice.js'
import { builtinRow, DASH_ID, installedRow, SITE } from './dashboard-fixtures.js'

const WORKING: IntegrationHealth = { status: 'working' }
const HASH = 'b'.repeat(64)

const inputs = (entries: readonly IntegrationEntry[], over: Partial<DashboardInputs> = {}): DashboardInputs => ({
  entries, privateSession: false, healthOf: () => WORKING, bundleHashOf: () => HASH, failedToLoad: new Set(), ...over
})

describe('which dashboard a new tab opens', () => {
  it('is Orivon\'s own new tab while it is the active row, whatever else is installed', () => {
    expect(chooseDashboard(inputs([builtinRow(), installedRow({ state: 'idle' })]))).toEqual({ pick: { kind: 'builtin' } })
    expect(chooseDashboard(inputs([builtinRow()]))).toEqual({ pick: { kind: 'builtin' } })
  })

  it('is the installed dashboard when it is the active row: its page in its own origin, its own session, the files that were accepted', () => {
    const { pick, notice } = chooseDashboard(inputs([builtinRow({ state: 'idle' }), installedRow()]))
    expect(notice).toBeUndefined()
    expect(pick).toMatchObject({ kind: 'integration', origin: SITE, declarationId: 'home', url: `${SITE}/home.html`, bundleHash: HASH })
    expect(pick.kind === 'integration' && pick.partition).toBe(dashboardPartition(SITE, 'home'))
    expect(dashboardPartition(SITE, 'home')).toMatch(/^persist:dashboard-[0-9a-f]{32}$/)
    expect(dashboardPartition('not an origin', 'home')).toBeNull()
  })

  it('names its session no longer than a host\'s, so its folder fits the path budget a host\'s does on Windows', () => {
    const folder = (partition: string | null): string => (partition ?? '').replace(/^persist:/, '')
    expect(folder(dashboardPartition(SITE, 'home')).length).toBeLessThanOrEqual(folder(hostPartition(SITE, 'home')).length)
  })

  it('falls back to the built-in with a reason when the dashboard fails its health', () => {
    const choice = chooseDashboard(inputs([builtinRow({ state: 'idle' }), installedRow()], { healthOf: () => ({ status: 'failing', reason: 'no answer', since: 1, strikes: 3 }) }))
    expect(choice).toEqual({ pick: { kind: 'builtin' }, notice: { id: DASH_ID, name: 'Home', origin: 'dash.eth', reason: 'failing' } })
  })

  it('falls back to the built-in with a reason when its page did not load, until the person tries again', () => {
    const choice = chooseDashboard(inputs([builtinRow({ state: 'idle' }), installedRow()], { failedToLoad: new Set([DASH_ID]) }))
    expect(choice.pick).toEqual({ kind: 'builtin' })
    expect(choice.notice).toMatchObject({ reason: 'did-not-load' })
    expect(chooseDashboard(inputs([builtinRow({ state: 'idle' }), installedRow()])).pick.kind).toBe('integration')
  })

  it('says nothing when the dashboard is gone: the built-in is the active row again, or no row is', () => {
    expect(chooseDashboard(inputs([builtinRow()]))).toEqual({ pick: { kind: 'builtin' } })
    expect(chooseDashboard(inputs([builtinRow({ state: 'idle' })]))).toEqual({ pick: { kind: 'builtin' } })
  })

  it('has nothing to open without the record of the files the person accepted, or without a page', () => {
    expect(chooseDashboard(inputs([installedRow()], { bundleHashOf: () => undefined })).pick.kind).toBe('builtin')
    const { entry: _entry, ...noPage } = installedRow().declaration as unknown as Record<string, unknown>
    expect(chooseDashboard(inputs([installedRow({ declaration: noPage as never })])).pick.kind).toBe('builtin')
  })

  it('is the built-in in a private window unless the dashboard is allowed there', () => {
    const rows = (privateWindows?: boolean): IntegrationEntry[] => [builtinRow({ state: 'idle' }), installedRow(privateWindows === undefined ? {} : { privateWindows })]
    expect(chooseDashboard(inputs(rows(), { privateSession: true })).pick.kind).toBe('builtin')
    expect(chooseDashboard(inputs(rows(false), { privateSession: true })).pick.kind).toBe('builtin')
    expect(chooseDashboard(inputs(rows(true), { privateSession: true })).pick.kind).toBe('integration')
    expect(chooseDashboard(inputs(rows(), { privateSession: false })).pick.kind).toBe('integration')
  })
})

describe('the dashboard origin a registry change leaves', () => {
  const OTHER = installedRow({ id: `${SITE}#other`, state: 'idle', order: 2 })

  it('is the origin of the dashboard that stopped being the active row: replaced by Orivon\'s own, switched off, or removed', () => {
    const before = [builtinRow({ state: 'idle' }), installedRow()]
    expect(dashboardOriginLeft(before, [builtinRow(), installedRow({ state: 'idle' })])).toBe(SITE)
    expect(dashboardOriginLeft(before, [builtinRow({ state: 'idle' }), installedRow({ state: 'off' })])).toBe(SITE)
    expect(dashboardOriginLeft(before, [builtinRow()])).toBe(SITE)
    expect(dashboardOriginLeft(before, [builtinRow({ state: 'idle' }), installedRow({ id: 'https://two.eth#home', origin: 'https://two.eth' })])).toBe(SITE)
  })

  it('is nothing while the origin still has an active dashboard, or none was active', () => {
    const before = [builtinRow({ state: 'idle' }), installedRow(), OTHER]
    expect(dashboardOriginLeft(before, before)).toBeUndefined()
    expect(dashboardOriginLeft(before, [builtinRow({ state: 'idle' }), installedRow({ state: 'idle' }), { ...OTHER, state: 'on' }])).toBeUndefined()
    expect(dashboardOriginLeft([builtinRow(), installedRow({ state: 'idle' })], [builtinRow({ state: 'idle' }), installedRow()])).toBeUndefined()
  })
})
