// The widget host over fakes of the window, its tabs and the views: which session a widget's page runs in, when it is made again,
// and when too little of it is in view for it to be in the window. A real window cannot show the first: a widget's site is
// a loopback address in every end-to-end run, and a loopback address never goes through a tunnel.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import type { Broker } from '../../../broker/broker-contracts.js'
import { releaseOriginDocument, trackDocumentOrigin } from '../../shell/tab-origin-liveness.js'
import { widgetUrl } from '../widget-entries.js'
import type { TabTunnelChoice } from '../../route/tab-tunnel.js'
import { createWidgetHost } from '../widget-host.js'
import type { WidgetHost } from '../widget-host.js'
import { isWidgetPage } from '../widget-pages.js'
import { CLOCK, WEATHER, added } from './widget-fixtures.js'
import { openWebContent } from '../../startup/web-ready.js'

// Web pages may load: widget-host-web-ready.test.ts is the one that holds the gate shut.
openWebContent()

interface Box { x: number, y: number, width: number, height: number }
interface FakeView {
  readonly partition: string | undefined
  readonly url: string
  readonly options: { noDialogs?: boolean }
  readonly heard: Map<string, (event: { returnValue?: unknown }) => void>
  readonly closed: () => boolean
  readonly webContents: { isDestroyed: () => boolean, close: () => void, setWindowOpenHandler: () => void, on: (name: string, listener: (...args: unknown[]) => void) => void, loadURL: () => Promise<void>, ipc: { on: (channel: string, listener: (event: { returnValue?: unknown }) => void) => void } }
  readonly setBounds: (box: Box) => void
  readonly getBounds: () => Box
  readonly getVisible: () => boolean
}

const seen = vi.hoisted(() => ({
  views: [] as unknown[],
  partitionAsked: [] as Array<{ url: string, choice: string | undefined }>,
  visits: [] as Array<{ tab: { tunnelChoice?: string | undefined, partition?: string | undefined }, url: string }>
}))

vi.mock('../../shell/tab-view.js', () => ({
  appTabArgsFor: () => [],
  partitionForTab: (url: string, choice: string | undefined) => {
    seen.partitionAsked.push({ url, choice })
    return choice === undefined ? undefined : `persist:${choice}`
  },
  makeTabView: (_preload: string, partition: string | undefined, _args: unknown, options: { target: string, noDialogs?: boolean }) => {
    const heard = new Map<string, (event: { returnValue?: unknown }) => void>()
    let closed = false
    const listeners = new Map<string, (...args: unknown[]) => void>()
    let bounds: Box = { x: 0, y: 0, width: 0, height: 0 }
    const view: FakeView = {
      partition,
      url: options.target,
      options,
      heard,
      closed: () => closed,
      webContents: { isDestroyed: () => closed, close: () => { closed = true; listeners.get('destroyed')?.() }, setWindowOpenHandler: () => {}, on: (name: string, listener: (...args: unknown[]) => void) => { if (name === 'did-navigate') listener({}, options.target); else listeners.set(name, listener) }, loadURL: async () => {}, ipc: { on: (channel: string, listener: (event: { returnValue?: unknown }) => void) => { heard.set(channel, listener) } } },
      setBounds: (box) => { bounds = box },
      getBounds: () => bounds,
      getVisible: () => true
    }
    seen.views.push(view)
    return view
  }
}))
vi.mock('../../shell/attach-view.js', () => ({
  attachShown: (parent: { children: unknown[] }, view: unknown, index: number) => { parent.children.splice(index, 0, view) }
}))
vi.mock('../../shell/tab-tunnel-facts.js', () => ({
  noteTabVisit: (tab: { tunnelChoice?: string | undefined, partition?: string | undefined }, url: string) => { seen.visits.push({ tab, url }) }
}))

const made = (): FakeView[] => seen.views as FakeView[]
const AREA: Box = { x: 0, y: 76, width: 880, height: 474 }

let host: WidgetHost
const ended: string[] = []
const broker = { dropOrigin: async (origin: string) => { ended.push(origin) }, endVisit: async () => {} } as unknown as Broker
let owner: WebContents
let choice: TabTunnelChoice | undefined
let content: { children: unknown[] }

function tabView (): unknown {
  return { getBounds: () => AREA, getVisible: () => true }
}

beforeEach(() => {
  seen.views.length = 0
  seen.partitionAsked.length = 0
  seen.visits.length = 0
  choice = undefined
  const tab = tabView()
  content = { children: [tab] }
  const contentView = Object.assign(content, { removeChildView: (view: unknown) => { const at = content.children.indexOf(view); if (at >= 0) content.children.splice(at, 1) } })
  const shell = {
    window: { contentView, on: () => {}, off: () => {}, isDestroyed: () => false },
    tabs: { record: () => ({ tunnelChoice: choice, view: tab }), onStateChange: () => () => {} }
  }
  owner = { isDestroyed: () => false, getURL: () => 'https://dash.example/', getZoomFactor: () => 1, on: () => {}, once: () => {}, off: () => {} } as unknown as WebContents
  host = createWidgetHost({
    windows: { findTab: () => ({ window: shell, tabId: 'tab-1' }) } as never,
    broker: () => broker,
    widgets: () => [added(WEATHER), added(CLOCK)],
    onWidgetsChanged: () => () => {}
  })
})

afterEach(() => { host.dispose() })

describe('a widget as a page of its site', () => {
  const rect = { x: 10, y: 10, width: 200, height: 100 }
  const origin = new URL(widgetUrl(added(CLOCK)) ?? '').origin

  it('keeps the site\'s connections when the site\'s last tab closes, and they end with the widget', () => {
    const inTab = {} as WebContents
    trackDocumentOrigin(inTab, origin, broker)
    host.place(owner, added(CLOCK), rect)
    ended.length = 0
    releaseOriginDocument(inTab, broker)
    expect(ended).toEqual([])
    host.end(owner)
    expect(ended).toEqual([origin])
  })
})

describe('the session a widget runs in', () => {
  it('is the session its site has in the tab that placed it, the tab\'s tunnel choice included', () => {
    choice = 'nym'
    host.place(owner, added(CLOCK), { x: 10, y: 10, width: 200, height: 100 })
    const [view] = made()
    expect(seen.partitionAsked).toEqual([{ url: 'https://weather.eth/clock.html', choice: 'nym' }])
    expect(view?.partition).toBe('persist:nym')
    expect(seen.visits).toEqual([{ tab: { tunnelChoice: 'nym', partition: 'persist:nym' }, url: 'https://weather.eth/clock.html' }])
  })

  it('is the site\'s own session in a tab with no choice', () => {
    host.place(owner, added(CLOCK), { x: 10, y: 10, width: 200, height: 100 })
    expect(made().map((view) => view.partition)).toEqual([undefined])
  })

  it('marks the page as a widget\'s, which is in no tab', () => {
    host.place(owner, added(CLOCK), { x: 10, y: 10, width: 200, height: 100 })
    expect(isWidgetPage(made()[0]!.webContents as unknown as WebContents)).toBe(true)
  })

  it('is made again when the tab takes another choice, and the first page is closed and out of the window', () => {
    const handle = host.place(owner, added(CLOCK), { x: 10, y: 10, width: 200, height: 100 })
    choice = 'direct'
    expect(host.move(owner, handle, { x: 20, y: 10, width: 200, height: 100 })).toBe(true)
    const [first, second] = made()
    expect(made()).toHaveLength(2)
    expect(first?.closed()).toBe(true)
    expect(second?.partition).toBe('persist:direct')
    expect(content.children).toContain(second)
    expect(content.children).not.toContain(first)
  })

  it('is made again when the choice is taken away', () => {
    choice = 'nym'
    const handle = host.place(owner, added(CLOCK), { x: 10, y: 10, width: 200, height: 100 })
    choice = undefined
    host.move(owner, handle, { x: 20, y: 10, width: 200, height: 100 })
    expect(made().map((view) => view.partition)).toEqual(['persist:nym', undefined])
  })

  it('is kept while the choice stays, however the page moves the widget', () => {
    choice = 'nym'
    const handle = host.place(owner, added(CLOCK), { x: 10, y: 10, width: 200, height: 100 })
    host.move(owner, handle, { x: 20, y: 30, width: 200, height: 100 })
    host.move(owner, handle, { x: 40, y: 50, width: 200, height: 100 })
    expect(made()).toHaveLength(1)
  })
})

describe('a widget cut by the edge of its tab\'s area', () => {
  const inWindow = (): FakeView[] => made().filter((view) => content.children.includes(view))

  it('stays in the window while it keeps what it declares it needs, and cut to its size', () => {
    host.place(owner, added(WEATHER), { x: 600, y: 300, width: 300, height: 200 })
    expect(inWindow().map((view) => view.getBounds())).toEqual([{ x: 600, y: 376, width: 280, height: 174 }])
  })

  it('leaves the window when the cut leaves it less than the width it needs, and the placement lives on', () => {
    const handle = host.place(owner, added(WEATHER), { x: 700, y: 100, width: 300, height: 200 })
    expect(inWindow()).toEqual([])
    expect(made()[0]?.closed()).toBe(false)
    host.move(owner, handle, { x: 600, y: 100, width: 300, height: 200 })
    expect(inWindow()).toHaveLength(1)
  })

  it('leaves the window when the cut leaves it less than the height it needs', () => {
    host.place(owner, added(WEATHER), { x: 100, y: 400, width: 300, height: 200 })
    expect(inWindow()).toEqual([])
  })

  it('never puts a widget that declares no minimum in the window at a few pixels', () => {
    host.place(owner, added(CLOCK), { x: 10, y: 10, width: 2, height: 2 })
    expect(inWindow()).toEqual([])
  })

  it('leaves the window when only a sliver is in view, whatever it declares', () => {
    const handle = host.place(owner, added(CLOCK), { x: 878, y: 40, width: 300, height: 200 })
    expect(inWindow()).toEqual([])
    host.move(owner, handle, { x: 800, y: 40, width: 300, height: 200 })
    expect(inWindow()).toHaveLength(1)
  })
})

describe('a question a widget\'s page asks', () => {
  const answer = (channel: string): unknown => {
    const event: { returnValue?: unknown } = {}
    made()[0]!.heard.get(channel)!(event)
    return event.returnValue
  }

  it('raises no box of its own for alert and confirm', () => {
    host.place(owner, added(CLOCK), { x: 10, y: 10, width: 200, height: 100 })
    expect(made()[0]?.options.noDialogs).toBe(true)
  })

  it('answers prompt with nothing typed and refuses printing', () => {
    host.place(owner, added(CLOCK), { x: 10, y: 10, width: 200, height: 100 })
    expect(answer('orivon-page-dialog')).toBeNull()
    expect(answer('orivon-page-print')).toBe(false)
  })
})
