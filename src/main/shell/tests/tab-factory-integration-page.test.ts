// The tab a dashboard's page opens as: the dashboard's own session, the ordinary preload, the page's address as its mark, and nothing of a new tab.
import { describe, expect, it, vi } from 'vitest'
import type { IntegrationDashboard } from '../../newtab/dashboard-choice.js'

const appTabArgsFor = vi.fn((_target: string, _broker: unknown) => undefined as string[] | undefined)
const makeTabView = vi.fn((_preload: string, _partition: string | undefined, _args: string[] | undefined, _options?: { target: string }) => ({ webContents: { id: 1, once: vi.fn(), on: vi.fn(), off: vi.fn() } }))
const wireView = vi.fn()
vi.mock('../tab-view.js', () => ({
  appTabArgsFor: (target: string, broker: unknown) => appTabArgsFor(target, broker),
  makeDashboardView: vi.fn(),
  makeTabView: (preload: string, partition: string | undefined, args: string[] | undefined, options?: { target: string }) => makeTabView(preload, partition, args, options),
  partitionForTarget: vi.fn(),
  partitionForTab: vi.fn(),
  wireView: (...args: unknown[]) => wireView(...args)
}))
vi.mock('../tab-backing.js', () => ({ paintBacking: vi.fn() }))
vi.mock('../theme-colors.js', () => ({ DASHBOARD_BACKGROUND: 'a', INTERNAL_PAGE_BACKGROUND: 'b', onThemeUpdated: vi.fn(), resolveThemeColor: () => '#000' }))
vi.mock('../../pages/internal-tab.js', () => ({ guardInternalView: vi.fn() }))
vi.mock('electron', () => ({ session: { defaultSession: {} } }))

const { TabFactory } = await import('../tab-factory.js')

const PAGE = { kind: 'integration', url: 'https://site.example/records.html', partition: 'persist:dashboard-sealed' } as unknown as IntegrationDashboard

describe('TabFactory.integrationPage', () => {
  it('builds the view in the dashboard\'s session with the ordinary preload, and marks the record by the page, not as a new tab', () => {
    const host = { tabLifecycle: undefined, window: undefined }
    const built = new TabFactory(host as never, () => undefined, 'http://localhost:5999/newtab/', undefined).integrationPage(PAGE)
    expect(makeTabView.mock.calls.at(-1)?.slice(1, 2)).toEqual(['persist:dashboard-sealed'])
    expect(makeTabView.mock.calls.at(-1)?.[3]).toEqual({ target: 'https://site.example/records.html' })
    expect(built.record.partition).toBe('persist:dashboard-sealed')
    expect(built.record.dashboardUrl).toBe('https://site.example/records.html')
    expect(built.record.isDashboardTab).toBe(false)
    expect(wireView).toHaveBeenCalledWith(built.id, built.record)
  })
})
