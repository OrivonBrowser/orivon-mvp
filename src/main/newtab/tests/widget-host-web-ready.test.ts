// A widget is a page of the web: one placed before web pages may load is placed at once, and its page is made once they may.
import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { createWidgetHost } from '../widget-host.js'
import { openWebContent } from '../../startup/web-ready.js'
import { CLOCK, WEATHER, added } from './widget-fixtures.js'

const made = vi.hoisted(() => [] as Array<{ partition: string | undefined, url: string }>)

vi.mock('../../shell/tab-view.js', () => ({
  appTabArgsFor: () => [],
  partitionForTab: (_url: string, choice: string | undefined) => choice === undefined ? undefined : `persist:${choice}`,
  makeTabView: (_preload: string, partition: string | undefined, _args: unknown, options: { target: string }) => {
    made.push({ partition, url: options.target })
    let bounds = { x: 0, y: 0, width: 0, height: 0 }
    return {
      webContents: { isDestroyed: () => false, close: () => {}, setWindowOpenHandler: () => {}, on: () => {}, loadURL: async () => {}, ipc: { on: () => {} } },
      setBounds: (box: typeof bounds) => { bounds = box },
      getBounds: () => bounds,
      getVisible: () => true
    }
  }
}))
vi.mock('../../shell/attach-view.js', () => ({
  attachShown: (parent: { children: unknown[] }, view: unknown, index: number) => { parent.children.splice(index, 0, view) }
}))
vi.mock('../../shell/tab-tunnel-facts.js', () => ({ noteTabVisit: () => {} }))

describe('a widget placed before web pages may load', () => {
  it('is placed at once, and its page is made in its tab\'s session only once web pages may load', async () => {
    const tab = { getBounds: () => ({ x: 0, y: 76, width: 880, height: 474 }), getVisible: () => true }
    const content = { children: [tab] as unknown[], removeChildView: () => {} }
    const shell = {
      window: { contentView: content, on: () => {}, off: () => {}, isDestroyed: () => false },
      tabs: { record: () => ({ tunnelChoice: 'nym', view: tab }), onStateChange: () => () => {} }
    }
    const owner = { isDestroyed: () => false, getURL: () => 'https://dash.example/', getZoomFactor: () => 1, on: () => {}, once: () => {}, off: () => {} } as unknown as WebContents
    const host = createWidgetHost({
      windows: { findTab: () => ({ window: shell, tabId: 'tab-1' }) } as never,
      broker: () => undefined,
      widgets: () => [added(WEATHER), added(CLOCK)],
      onWidgetsChanged: () => () => {}
    })

    const handle = host.place(owner, added(CLOCK), { x: 10, y: 10, width: 200, height: 100 })
    expect(handle).toEqual(expect.any(String))
    host.move(owner, handle, { x: 20, y: 10, width: 200, height: 100 })
    expect(made).toEqual([])

    openWebContent()
    await vi.waitFor(() => { expect(made).toEqual([{ partition: 'persist:nym', url: 'https://weather.eth/clock.html' }]) })
    expect(content.children).toHaveLength(2)
    host.dispose()
  })
})
