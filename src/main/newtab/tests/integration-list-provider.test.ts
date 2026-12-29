import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createIntegrationListProvider, listIntegrations } from '../integration-list-provider.js'
import { SITE } from './dashboard-fixtures.js'
import { widgetRow } from './widget-fixtures.js'

const DASHBOARD_PAGE = { name: 'the dashboard\'s page' }
const ORDINARY_PAGE = { name: 'an ordinary tab of the same site' }
const CONTEXT = {} as never

/** The browser's view of a call made by `page` as `SITE`: the page is the dashboard's only when it is the one handed in as the dashboard. */
const callFrom = (page: object, over: { stillOn?: boolean } = {}) => ({
  partiesOf: () => ({ caller: SITE as never, page: { contents: () => page, stillOn: () => over.stillOn !== false } }),
  isDashboardPage: (contents: unknown) => contents === DASHBOARD_PAGE
})

const row = (over: Partial<IntegrationEntry>): IntegrationEntry => ({
  id: 'builtin:x', type: 'crypto', key: 'BTC_0_1', builtIn: true, name: 'X', scope: 'browser', state: 'on', order: 0, installedAt: 0, ...over
})

describe('the integration list', () => {
  it('is one record for each integration, however many keys it is installed under, with its origin, codes and health', () => {
    const entries = [
      row({ id: 'https://a.eth#d', key: 'BTC_0_1', builtIn: false, origin: 'https://a.eth', name: 'A', type: 'crypto', provides: ['BTC_0_1'] }),
      row({ id: 'https://a.eth#d', key: 'ETH_0_1', builtIn: false, origin: 'https://a.eth', name: 'A', type: 'crypto', provides: ['BTC_0_1'] }),
      row({ id: 'builtin:newtab', type: 'dashboard', key: 'dashboard', name: 'Orivon new tab' })
    ]
    const listed = listIntegrations({ entries: () => entries, healthOf: (entry) => entry.builtIn ? { status: 'working' } : { status: 'failing', reason: 'no answer', since: 1, strikes: 3 } })
    expect(listed.map((each) => each.id)).toEqual(['https://a.eth#d', 'builtin:newtab'])
    expect(listed[0]).toMatchObject({ origin: 'https://a.eth', builtIn: false, health: 'failing', healthReason: 'no answer' })
    expect(listed[1]).toMatchObject({ origin: null, builtIn: true, type: 'dashboard', health: 'working', healthReason: null, codes: [] })
  })

  it('leaves out a widget: WIDGETS_0_1 tells of it, and it is not a dashboard', () => {
    const listed = listIntegrations({ entries: () => [row({ id: 'builtin:newtab', type: 'dashboard', key: 'dashboard' }), widgetRow()], healthOf: () => ({ status: 'working' }) })
    expect(listed.map((each) => each.id)).toEqual(['builtin:newtab'])
  })

  it('answers list and nothing else, under the core provider id', async () => {
    const provider = createIntegrationListProvider({ entries: () => [row({})], healthOf: () => ({ status: 'working' }) }, callFrom(DASHBOARD_PAGE))
    expect(provider.codes).toEqual(['INTEGRATION_LIST_0_1'])
    expect(await provider.call('INTEGRATION_LIST_0_1', 'list', [], CONTEXT)).toHaveLength(1)
    await expect(provider.call('INTEGRATION_LIST_0_1', 'other', [], CONTEXT)).rejects.toMatchObject({ code: 'unavailable' })
  })

  describe('answers only the page of the dashboard in use', () => {
    const source = { entries: () => [row({})], healthOf: () => ({ status: 'working' as const }) }

    it('refuses an ordinary page of the same origin, which holds the grant the dashboard was chosen with', async () => {
      const provider = createIntegrationListProvider(source, callFrom(ORDINARY_PAGE))
      await expect(provider.call('INTEGRATION_LIST_0_1', 'list', [], CONTEXT)).rejects.toMatchObject({ code: 'denied' })
    })

    it('refuses a dashboard page that has left its origin, and a call no page made', async () => {
      const left = createIntegrationListProvider(source, callFrom(DASHBOARD_PAGE, { stillOn: false }))
      await expect(left.call('INTEGRATION_LIST_0_1', 'list', [], CONTEXT)).rejects.toMatchObject({ code: 'denied' })
      const none = createIntegrationListProvider(source, { partiesOf: () => undefined, isDashboardPage: () => true })
      await expect(none.call('INTEGRATION_LIST_0_1', 'list', [], CONTEXT)).rejects.toMatchObject({ code: 'denied' })
      const internal = createIntegrationListProvider(source, { partiesOf: () => ({ caller: SITE as never, internal: true }), isDashboardPage: () => true })
      await expect(internal.call('INTEGRATION_LIST_0_1', 'list', [], CONTEXT)).rejects.toMatchObject({ code: 'denied' })
    })

    it('asks whether the page is the dashboard of the origin that holds the grant', async () => {
      const asked: unknown[][] = []
      const provider = createIntegrationListProvider(source, { ...callFrom(DASHBOARD_PAGE), isDashboardPage: (...args) => { asked.push(args); return true } })
      await provider.call('INTEGRATION_LIST_0_1', 'list', [], CONTEXT)
      expect(asked).toEqual([[DASHBOARD_PAGE, SITE]])
    })
  })
})
