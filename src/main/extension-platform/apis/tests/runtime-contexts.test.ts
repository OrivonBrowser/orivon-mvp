import { describe, expect, it, vi } from 'vitest'
import { EXT, OTHER, fakeCore } from './small-fakes.js'

vi.mock('electron', () => ({ app: { name: 'Orivon' }, nativeImage: {} }))

const { installRuntime } = await import('../runtime.js')

const origin = `chrome-extension://${EXT}`
const own = (path: string): string => `${origin}/${path}`

interface World {
  panels?: any[] | undefined
  tabs?: any[]
  popup?: any
  offscreen?: any
  workers?: Record<number, { scope: string }>
}

function setup (world: (session: unknown) => World) {
  let state: World = {}
  const host: Record<string, unknown> = {}
  const record = { tabs: () => state.tabs ?? [], windowOf: (tab: any) => tab.window }
  const fake = fakeCore({ host, record, workers: {} })
  state = world(fake.session)
  if (state.panels !== undefined) host['extensionContexts'] = (id: string) => (id === EXT ? state.panels : [])
  fake.session.serviceWorkers.getAllRunning = () => state.workers ?? {}
  installRuntime(fake.core, { documentOf: () => state.offscreen }, { openPopup: () => state.popup })
  return async (filter?: unknown): Promise<any[]> => await fake.call('runtime.getContexts', { id: EXT, manifest: {} }, filter)
}

const page = (session: unknown, id: number, url: string, more: Record<string, unknown> = {}): any =>
  ({ id, session, mainFrame: { url }, getURL: () => url, isDestroyed: () => false, ...more })
const window4 = { id: 4, isDestroyed: () => false }
const popupOf = (session: unknown, extensionId: string, tabId: number): any =>
  ({ tabId, popup: { extensionId, parent: window4, isDestroyed: () => false, webContents: page(session, 12, own('popup.html')) } })

const everything = (session: unknown): World => ({
  workers: { 3: { scope: own('') }, 5: { scope: `chrome-extension://${OTHER}/` } },
  offscreen: page(session, 11, own('off.html')),
  popup: popupOf(session, EXT, -1),
  panels: [{ contextType: 'SIDE_PANEL', contents: page(session, 9, own('panel.html')), windowId: 4 }],
  tabs: [
    page(session, 20, own('tab.html'), { window: window4 }),
    page(session, 21, 'https://example.com/'),
    page(session, 22, `chrome-extension://${OTHER}/x.html`),
    page(session, 23, own('gone.html'), { window: { id: 7, isDestroyed: () => true } }),
    { isDestroyed: () => true }
  ]
})

describe('chrome.runtime.getContexts', () => {
  it('lists the worker, the offscreen document, the popup, the side panel and the tabs, and nothing of another extension', async () => {
    const contexts = await setup(everything)()
    expect(contexts.map((c) => c.contextId)).toEqual(['background:3', 'offscreen:11', 'popup:12', 'sidepanel:9', 'tab:20', 'tab:23'])
    expect(contexts[0]).toEqual({ contextId: 'background:3', contextType: 'BACKGROUND', frameId: -1, incognito: false, tabId: -1, windowId: -1 })
    expect(contexts[1]).toEqual({ contextId: 'offscreen:11', contextType: 'OFFSCREEN_DOCUMENT', documentOrigin: origin, documentUrl: own('off.html'), frameId: 0, incognito: false, tabId: -1, windowId: -1 })
    expect(contexts[2]).toMatchObject({ contextType: 'POPUP', tabId: -1, windowId: 4, frameId: 0 })
    expect(contexts[3]).toMatchObject({ contextType: 'SIDE_PANEL', documentUrl: own('panel.html'), tabId: -1, windowId: 4, frameId: 0, incognito: false })
    expect(contexts[4]).toMatchObject({ contextType: 'TAB', tabId: 20, windowId: 4 })
    expect(contexts[5]).toMatchObject({ tabId: 23, windowId: -1 })
  })

  it('gives the popup the tab it was opened over, and none of another extension\'s popup', async () => {
    expect((await setup((s) => ({ popup: popupOf(s, EXT, 8) }))())[0]).toMatchObject({ tabId: 8 })
    expect(await setup((s) => ({ popup: popupOf(s, OTHER, 8) }))()).toEqual([])
  })

  it('leaves out a page of another session or one that holds no document of the extension', async () => {
    const contents = (s: unknown, url: string): any => ({ contextType: 'SIDE_PANEL', contents: page(s, 9, url), windowId: 1 })
    expect(await setup(() => ({ panels: [contents({}, own('p.html'))] }))()).toEqual([])
    expect(await setup((s) => ({ panels: [contents(s, ''), contents(s, `${origin}x/p.html`)] }))()).toEqual([])
  })

  it('counts a page with no document yet by the extension address it is loading', async () => {
    const loading = (s: unknown, id: number, to: string): any => page(s, id, '', { getURL: () => to })
    const contexts = await setup((s) => ({
      offscreen: loading(s, 11, own('off.html')),
      tabs: [loading(s, 20, own('tab.html')), loading(s, 21, 'https://example.com/'), page(s, 22, 'https://example.com/', { getURL: () => own('next.html') })]
    }))()
    expect(contexts.map((c) => [c.contextId, c.documentUrl])).toEqual([['offscreen:11', own('off.html')], ['tab:20', own('tab.html')]])
  })

  it('lists no side panel when the host reports none or cannot', async () => {
    expect(await setup(() => ({ panels: [] }))()).toEqual([])
    expect(await setup(() => ({}))()).toEqual([])
  })

  it('filters by every field given', async () => {
    const get = setup(everything)
    const ids = async (filter: unknown): Promise<string[]> => (await get(filter)).map((c) => c.contextId)
    expect(await ids({ contextTypes: ['TAB'], windowIds: [4] })).toEqual(['tab:20'])
    expect(await ids({ contextTypes: ['SIDE_PANEL'], windowIds: [4] })).toEqual(['sidepanel:9'])
    expect(await ids({ windowIds: [5] })).toEqual([])
    expect(await ids({ contextIds: ['popup:12'] })).toEqual(['popup:12'])
    expect(await ids({ tabIds: [20] })).toEqual(['tab:20'])
    expect(await ids({ documentUrls: [own('off.html')] })).toEqual(['offscreen:11'])
    expect(await ids({ documentOrigins: [origin] })).toHaveLength(5)
    expect(await ids({ incognito: true })).toEqual([])
    expect(await ids({ incognito: false, frameIds: [99] })).toHaveLength(6)
    expect(await ids({})).toHaveLength(6)
  })

  it.each(['x', [], { tabIds: 20 }])('refuses the filter %o', async (filter) => {
    await expect(setup(everything)(filter)).rejects.toThrow('Invalid context filter')
  })
})
