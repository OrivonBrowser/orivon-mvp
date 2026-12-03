import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { ORDER_HELD_WORDS } from '../../integrations/blocked-lists.js'
import { createNewTabWidgets, NEWTAB_WIDGET_LIMIT } from '../newtab-widgets.js'
import type { NewTabWidgetCommand, NewTabWidgetList } from '../newtab-widgets.js'
import { addedWidgets } from '../widget-entries.js'
import type { WidgetPlacer } from '../widget-placement.js'
import { CLOCK, WEATHER, WIDGET_SITE, widgetRow } from './widget-fixtures.js'

const TAB = { name: 'the new tab' }
const WEATHER_ID = `${WIDGET_SITE}#widget:weather`
const CLOCK_ID = `${WIDGET_SITE}#widget:clock`

function rig (rows: IntegrationEntry[] = [widgetRow(WEATHER), widgetRow(CLOCK)], privateSession = false, unreadable = false) {
  let current = rows
  const calls: unknown[][] = []
  const removed: string[] = []
  const listeners = new Set<() => void>()
  const placer: WidgetPlacer = {
    place: (...args) => { calls.push(['place', ...args]); return 'p1' },
    move: (...args) => { calls.push(['move', ...args]); return true },
    remove: (...args) => { calls.push(['remove', ...args]); return true }
  }
  const widgets = createNewTabWidgets({
    widgets: () => addedWidgets(current, privateSession),
    placer,
    integrations: {
      privateSession,
      onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      change: (edit) => {
        const result = edit(current)
        if (!result.ok) return result
        if (unreadable) return { ok: false, reason: 'list-unreadable' }
        current = [...result.entries]
        return result
      },
      wouldRefuse: (edit) => edit(current).ok && unreadable ? 'list-unreadable' : undefined
    },
    remove: async (id) => { removed.push(id); current = current.filter((row) => row.id !== id) }
  })
  const ask = async (command: NewTabWidgetCommand): Promise<unknown> => await widgets.answer(command, TAB)
  return { widgets, ask, calls, removed, listeners, names: () => addedWidgets(current, privateSession).map((each) => each.widget.name) }
}

describe('the widgets Orivon\'s new tab lists', () => {
  it('names each widget with its site as the Integrations page names it and the room it needs, in the person\'s order', async () => {
    const list = await rig().ask({ type: 'getWidgets' }) as NewTabWidgetList
    expect(list).toEqual({
      widgets: [
        { id: WEATHER_ID, name: 'Weather', origin: 'weather.eth', minWidth: 200, minHeight: 100 },
        { id: CLOCK_ID, name: 'Clock', origin: 'weather.eth', minWidth: null, minHeight: null }
      ],
      editable: true
    })
  })

  it('lists no more than a page can place, and none of a widget that is off', async () => {
    const many = Array.from({ length: NEWTAB_WIDGET_LIMIT + 3 }, (_, index) => widgetRow({ id: `w${String(index)}`, name: `W${String(index)}`, entry: 'w.html' }))
    const { ask } = rig([...many, widgetRow(CLOCK, { state: 'off' })])
    const list = await ask({ type: 'getWidgets' }) as NewTabWidgetList
    expect(list.widgets).toHaveLength(NEWTAB_WIDGET_LIMIT)
    expect(list.widgets.map((widget) => widget.name)).not.toContain('Clock')
  })

  it('is not editable in a private window, which lists only what the person let in', async () => {
    const { ask } = rig([widgetRow(WEATHER, { privateWindows: true }), widgetRow(CLOCK)], true)
    const list = await ask({ type: 'getWidgets' }) as NewTabWidgetList
    expect(list.editable).toBe(false)
    expect(list.widgets.map((widget) => widget.name)).toEqual(['Weather'])
  })
})

describe('placing a widget in the new tab', () => {
  it('places it for the tab that asked, and moves and ends it by the handle', async () => {
    const { ask, calls } = rig()
    expect(await ask({ type: 'placeWidget', id: CLOCK_ID, x: 10, y: 20, width: 300, height: 180 })).toEqual({ placement: 'p1' })
    expect(await ask({ type: 'moveWidget', placement: 'p1', x: 10, y: 60, width: 300, height: 180 })).toBe(true)
    expect(await ask({ type: 'unplaceWidget', placement: 'p1' })).toBe(true)
    expect(calls.map((call) => [call[0], call[1]])).toEqual([['place', TAB], ['move', TAB], ['remove', TAB]])
    expect(calls[0]?.[3]).toEqual({ x: 10, y: 20, width: 300, height: 180 })
  })

  it('refuses a widget that was not listed, a rectangle that is not one and a room smaller than the widget needs', async () => {
    const { ask, calls } = rig()
    expect(await ask({ type: 'placeWidget', id: 'https://elsewhere.example#widget:x', x: 0, y: 0, width: 300, height: 180 })).toBeNull()
    expect(await ask({ type: 'placeWidget', id: CLOCK_ID, x: Number.NaN, y: 0, width: 300, height: 180 })).toBeNull()
    expect(await ask({ type: 'placeWidget', id: CLOCK_ID, x: 0, y: 0, width: 0, height: 180 })).toBeNull()
    expect(await ask({ type: 'placeWidget', id: WEATHER_ID, x: 0, y: 0, width: 199, height: 180 })).toBeNull()
    expect(await ask({ type: 'placeWidget', id: WEATHER_ID, x: 0, y: 0, width: 300, height: 99 })).toBeNull()
    expect(await ask({ type: 'placeWidget', id: 7 as never, x: 0, y: 0, width: 300, height: 180 })).toBeNull()
    expect(await ask({ type: 'moveWidget', placement: 4 as never, x: 0, y: 0, width: 300, height: 180 })).toBe(false)
    expect(await ask({ type: 'moveWidget', placement: 'p1', x: 0, y: 0, width: -1, height: 180 })).toBe(false)
    expect(calls).toEqual([])
  })

  it('answers none when the host cannot place it (the tab is gone, or the page holds as many as it may)', async () => {
    const widgets = createNewTabWidgets({
      widgets: () => addedWidgets([widgetRow(CLOCK)], false),
      placer: { place: () => { throw new Error('too many widgets in this page') }, move: () => { throw new Error('no') }, remove: () => { throw new Error('no') } },
      integrations: { privateSession: false, onChange: () => () => {}, change: () => ({ ok: true, entries: [] }), wouldRefuse: () => undefined },
      remove: () => undefined
    })
    expect(await widgets.answer({ type: 'placeWidget', id: CLOCK_ID, x: 0, y: 0, width: 300, height: 180 }, TAB)).toBeNull()
    expect(await widgets.answer({ type: 'moveWidget', placement: 'p1', x: 0, y: 0, width: 300, height: 180 }, TAB)).toBe(false)
    expect(await widgets.answer({ type: 'unplaceWidget', placement: 'p1' }, TAB)).toBe(false)
  })
})

describe('moving and removing a widget from the new tab', () => {
  const order = async (ask: (command: NewTabWidgetCommand) => Promise<unknown>): Promise<string[]> => ((await ask({ type: 'getWidgets' })) as NewTabWidgetList).widgets.map((widget) => widget.name)

  it('moves a widget past the one beside it in the list, and answers the list as it is now', async () => {
    const { ask } = rig()
    const after = await ask({ type: 'shiftWidget', id: WEATHER_ID, by: 1 }) as NewTabWidgetList
    expect(after.widgets.map((widget) => widget.name)).toEqual(['Clock', 'Weather'])
    expect(await order(ask)).toEqual(['Clock', 'Weather'])
    await ask({ type: 'shiftWidget', id: WEATHER_ID, by: -1 })
    expect(await order(ask)).toEqual(['Weather', 'Clock'])
  })

  it('moves past the widget the list shows, not past one that is off', async () => {
    const third = { id: 'news', name: 'News', entry: 'news.html' }
    const { ask } = rig([widgetRow(WEATHER), widgetRow(CLOCK, { state: 'off' }), widgetRow(third)])
    await ask({ type: 'shiftWidget', id: WEATHER_ID, by: 1 })
    expect(await order(ask)).toEqual(['News', 'Weather'])
  })

  it('changes nothing at the ends of the list, for a step that is not one, for an unlisted widget or for an id that is no string', async () => {
    const { ask } = rig()
    for (const command of [
      { type: 'shiftWidget', id: WEATHER_ID, by: -1 }, { type: 'shiftWidget', id: CLOCK_ID, by: 1 }, { type: 'shiftWidget', id: WEATHER_ID, by: 2 },
      { type: 'shiftWidget', id: WEATHER_ID, by: 'down' }, { type: 'shiftWidget', id: 'builtin:newtab', by: 1 }, { type: 'shiftWidget', id: 5, by: 1 }
    ] as unknown as NewTabWidgetCommand[]) await ask(command)
    expect(await order(ask)).toEqual(['Weather', 'Clock'])
  })

  it('tells the page the order is held while a file of the integrations cannot be used, and moves nothing when it is asked to', async () => {
    const { ask } = rig(undefined, false, true)
    const list = await ask({ type: 'getWidgets' }) as NewTabWidgetList
    expect(list.orderHeld).toBe(ORDER_HELD_WORDS)
    expect(ORDER_HELD_WORDS).toContain('Integrations, Health says how')
    const after = await ask({ type: 'shiftWidget', id: WEATHER_ID, by: 1 }) as NewTabWidgetList
    expect(after.widgets.map((widget) => widget.name)).toEqual(['Weather', 'Clock'])
    expect(after.orderHeld).toBe(ORDER_HELD_WORDS)
  })

  it('says nothing of the order while it can be changed, in a private window, or with no widget to move past', async () => {
    expect(((await rig().ask({ type: 'getWidgets' })) as NewTabWidgetList).orderHeld).toBeUndefined()
    expect(((await rig(undefined, true, true).ask({ type: 'getWidgets' })) as NewTabWidgetList).orderHeld).toBeUndefined()
    expect(((await rig([widgetRow(WEATHER)], false, true).ask({ type: 'getWidgets' })) as NewTabWidgetList).orderHeld).toBeUndefined()
  })

  it('removes a widget by its id through the removal the Integrations page uses', async () => {
    const { ask, removed, names } = rig()
    const after = await ask({ type: 'removeWidget', id: WEATHER_ID }) as NewTabWidgetList
    expect(removed).toEqual([WEATHER_ID])
    expect(after.widgets.map((widget) => widget.name)).toEqual(['Clock'])
    expect(names()).toEqual(['Clock'])
  })

  it('removes nothing but a widget the list shows: a built-in, an installed dashboard and an id that is no string are left alone', async () => {
    const { ask, removed } = rig()
    for (const id of ['builtin:newtab', 'https://site.example#home', 9, '']) await ask({ type: 'removeWidget', id: id as string })
    expect(removed).toEqual([])
  })

  it('moves and removes nothing in a private window', async () => {
    const { ask, removed } = rig([widgetRow(WEATHER, { privateWindows: true }), widgetRow(CLOCK, { privateWindows: true })], true)
    await ask({ type: 'shiftWidget', id: WEATHER_ID, by: 1 })
    await ask({ type: 'removeWidget', id: WEATHER_ID })
    expect(removed).toEqual([])
    expect(await order(ask)).toEqual(['Weather', 'Clock'])
  })

  it('passes on the registry\'s changes so the page can draw the list again', () => {
    const { widgets, listeners } = rig()
    const stop = widgets.onChange(() => {})
    expect(listeners.size).toBe(1)
    stop()
    expect(listeners.size).toBe(0)
  })
})
