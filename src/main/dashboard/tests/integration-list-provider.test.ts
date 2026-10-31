import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createIntegrationListProvider, listIntegrations } from '../integration-list-provider.js'
import { widgetRow } from './widget-fixtures.js'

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
    const provider = createIntegrationListProvider({ entries: () => [row({})], healthOf: () => ({ status: 'working' }) })
    expect(provider.codes).toEqual(['INTEGRATION_LIST_0_1'])
    expect(await provider.call('INTEGRATION_LIST_0_1', 'list', [], {} as never)).toHaveLength(1)
    await expect(provider.call('INTEGRATION_LIST_0_1', 'other', [], {} as never)).rejects.toMatchObject({ code: 'unavailable' })
  })
})
