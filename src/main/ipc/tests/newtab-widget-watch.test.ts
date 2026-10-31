import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { NEWTAB_WIDGETS_CHANGED_CHANNEL } from '../../channels.js'
import { createWidgetWatch } from '../newtab-widget-watch.js'

const DASHBOARD_URL = 'http://localhost:5999/newtab/'

function page (url = DASHBOARD_URL) {
  const state = { url, gone: false, throws: false }
  const send = vi.fn(() => { if (state.throws) throw new Error('Object has been destroyed') })
  const destroyed: Array<() => void> = []
  const contents = { send, isDestroyed: () => state.gone, get mainFrame () { return { url: state.url } }, once: (_event: string, listener: () => void) => { destroyed.push(listener) } } as unknown as WebContents
  return { contents, send, state, destroyed }
}

function source () {
  const listeners = new Set<() => void>()
  return { onChange: vi.fn((listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }), change: () => { for (const listener of [...listeners]) listener() } }
}

describe('telling the new-tab pages that the widgets changed', () => {
  it('tells every page that asked, on every change, and listens once however many ask', () => {
    const widgets = source()
    const watch = createWidgetWatch(DASHBOARD_URL, () => widgets)
    const a = page()
    const b = page()
    watch.watch(a.contents)
    watch.watch(a.contents)
    watch.watch(b.contents)
    expect(widgets.onChange).toHaveBeenCalledTimes(1)
    widgets.change()
    widgets.change()
    expect(a.send).toHaveBeenCalledTimes(2)
    expect(a.send).toHaveBeenCalledWith(NEWTAB_WIDGETS_CHANGED_CHANNEL)
    expect(b.send).toHaveBeenCalledTimes(2)
  })

  it('starts listening when the widgets are published, not before', () => {
    const widgets = source()
    let published: ReturnType<typeof source> | undefined
    const watch = createWidgetWatch(DASHBOARD_URL, () => published)
    const first = page()
    watch.watch(first.contents)
    published = widgets
    watch.watch(first.contents)
    expect(widgets.onChange).toHaveBeenCalledTimes(1)
    widgets.change()
    expect(first.send).toHaveBeenCalledTimes(1)
  })

  it('drops a page that has left the dashboard, one that is gone and one that throws, and tells the rest', () => {
    const widgets = source()
    const watch = createWidgetWatch(DASHBOARD_URL, () => widgets)
    const left = page()
    const gone = page()
    const breaks = page()
    const stays = page()
    for (const each of [left, gone, breaks, stays]) watch.watch(each.contents)
    left.state.url = 'https://elsewhere.example/'
    gone.state.gone = true
    breaks.state.throws = true
    widgets.change()
    expect(stays.send).toHaveBeenCalledTimes(1)
    widgets.change()
    expect(left.send).not.toHaveBeenCalled()
    expect(gone.send).not.toHaveBeenCalled()
    expect(breaks.send).toHaveBeenCalledTimes(1)
    expect(stays.send).toHaveBeenCalledTimes(2)
  })

  it('stops telling a page once it is destroyed', () => {
    const widgets = source()
    const watch = createWidgetWatch(DASHBOARD_URL, () => widgets)
    const closing = page()
    watch.watch(closing.contents)
    closing.destroyed.forEach((listener) => { listener() })
    widgets.change()
    expect(closing.send).not.toHaveBeenCalled()
  })
})
