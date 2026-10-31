import { describe, expect, it } from 'vitest'
import type { CallingPage } from '../../../standards/call-context.js'
import type { ProviderContext, ServedParties } from '../../standards/standard-router.js'
import { createWidgetsProvider } from '../widget-provider.js'
import type { WidgetPlacer } from '../widget-placement.js'
import { CLOCK, WEATHER, added } from './widget-fixtures.js'

const TAB = { name: 'the dashboard tab' }
const DASHBOARD = 'https://dash.eth'
const CONTEXT = {} as ProviderContext

function rig (parties: Partial<ServedParties> | null = { caller: DASHBOARD as never, page: { contents: () => TAB, stillOn: (origin) => origin === DASHBOARD } }) {
  const calls: unknown[][] = []
  const placer: WidgetPlacer = {
    place: (...args) => { calls.push(['place', ...args]); return 'p1' },
    move: (...args) => { calls.push(['move', ...args]); return true },
    remove: (...args) => { calls.push(['remove', ...args]); return true }
  }
  const provider = createWidgetsProvider({ widgets: () => [added(WEATHER), added(CLOCK)], placer, partiesOf: () => parties === null ? undefined : parties as ServedParties })
  return { provider, calls, call: async (fn: string, ...args: unknown[]) => await provider.call('WIDGETS_0_1', fn, args, CONTEXT) }
}

describe('WIDGETS_0_1 answered by the browser', () => {
  it('is a provider of that code only, and nothing else answers a function the module does not have', async () => {
    const { provider, call } = rig()
    expect(provider.codes).toEqual(['WIDGETS_0_1'])
    await expect(call('other')).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('lists each added widget with its site and the smallest size it needs, null where it says nothing', async () => {
    expect(await rig().call('list')).toEqual([
      { id: 'https://weather.eth#widget:weather', name: 'Weather', origin: 'https://weather.eth', minWidth: 200, minHeight: 100 },
      { id: 'https://weather.eth#widget:clock', name: 'Clock', origin: 'https://weather.eth', minWidth: null, minHeight: null }
    ])
  })

  it('places a widget by its id for the tab that made the call, and moves and removes it by the handle', async () => {
    const { call, calls } = rig()
    expect(await call('place', 'https://weather.eth#widget:clock', 10, 20, 300, 200)).toEqual({ placement: 'p1' })
    expect(await call('move', 'p1', 10, 60, 300, 200)).toBe(true)
    expect(await call('remove', 'p1')).toBe(true)
    expect(calls).toEqual([
      ['place', TAB, added(CLOCK), { x: 10, y: 20, width: 300, height: 200 }],
      ['move', TAB, 'p1', { x: 10, y: 60, width: 300, height: 200 }],
      ['remove', TAB, 'p1']
    ])
  })

  it('refuses an id that is not an added widget, a rectangle that is not one and a widget a rectangle is too small for', async () => {
    const { call, calls } = rig()
    await expect(call('place', 'https://weather.eth#widget:nope', 0, 0, 300, 200)).rejects.toMatchObject({ code: 'invalid' })
    await expect(call('place', 'https://weather.eth#widget:clock', 0, 0, NaN, 200)).rejects.toMatchObject({ code: 'invalid' })
    await expect(call('place', 'https://weather.eth#widget:weather', 0, 0, 150, 200)).rejects.toMatchObject({ code: 'invalid' })
    await expect(call('move', 'p1', 0, 0, 0, 0)).rejects.toMatchObject({ code: 'invalid' })
    expect(calls).toEqual([])
  })

  it('places nothing for a call with no tab behind it, or whose page has left the origin that holds the grant', async () => {
    const none = rig({ caller: DASHBOARD as never })
    await expect(none.call('place', 'https://weather.eth#widget:clock', 0, 0, 300, 200)).rejects.toMatchObject({ code: 'denied' })
    const noParties = rig(null)
    await expect(noParties.call('remove', 'p1')).rejects.toMatchObject({ code: 'denied' })
    const left: CallingPage = { contents: () => TAB, stillOn: () => false }
    const gone = rig({ caller: DASHBOARD as never, page: left })
    await expect(gone.call('move', 'p1', 0, 0, 10, 10)).rejects.toMatchObject({ code: 'denied' })
    const noContents = rig({ caller: DASHBOARD as never, page: { contents: () => undefined, stillOn: () => true } })
    await expect(noContents.call('remove', 'p1')).rejects.toMatchObject({ code: 'denied' })
    expect([none, noParties, gone, noContents].flatMap((each) => each.calls)).toEqual([])
    // Listing needs no tab.
    expect(await none.call('list')).toHaveLength(2)
  })
})
