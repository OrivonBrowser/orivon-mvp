// A dashboard's page opened as a tab of its own: built by the factory for that page, loaded at its address, in front, and refused at the limit.
import { describe, expect, it, vi } from 'vitest'
import { TabOpener } from '../tab-open.js'
import type { TabOpenerHost } from '../tab-open.js'
import type { TabFactory } from '../tab-factory.js'
import type { IntegrationDashboard } from '../../newtab/dashboard-choice.js'
import { openWebContent } from '../../startup/web-ready.js'

openWebContent()

const PAGE = { url: 'https://site.example/records.html', partition: 'persist:dashboard-sealed' } as unknown as IntegrationDashboard

function setup (capacity = false) {
  const contents = { loadURL: vi.fn(() => Promise.resolve()) }
  const host: TabOpenerHost = { add: vi.fn(), activate: vi.fn(), changed: vi.fn(), atCapacity: () => capacity, activeId: () => 'front', records: () => [], freshTabInFront: vi.fn() }
  const built = { id: 't1', record: { view: { webContents: contents } } }
  const integrationPage = vi.fn(() => built)
  const factory = { integrationPage, content: vi.fn(), trusted: vi.fn() }
  return { opener: new TabOpener(host, factory as unknown as TabFactory), host, contents, integrationPage, factory }
}

describe('TabOpener.openIntegrationPage', () => {
  it('builds the tab for the page, loads its address, brings it in front, and is no fresh tab', () => {
    const { opener, host, contents, integrationPage } = setup()
    expect(opener.openIntegrationPage(PAGE)?.[0]).toBe('t1')
    expect(integrationPage).toHaveBeenCalledWith(PAGE)
    expect(contents.loadURL).toHaveBeenCalledWith('https://site.example/records.html')
    expect(host.add).toHaveBeenCalledWith('t1', expect.anything())
    expect(host.activate).toHaveBeenCalledWith('t1')
    expect(host.freshTabInFront).not.toHaveBeenCalled()
  })

  it('opens nothing at the limit of tabs', () => {
    const { opener, host, integrationPage } = setup(true)
    expect(opener.openIntegrationPage(PAGE)).toBeUndefined()
    expect(integrationPage).not.toHaveBeenCalled()
    expect(host.add).not.toHaveBeenCalled()
  })
})
