import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

// chrome.webNavigation tells each frame's own address, once, a failed load as an error, and a new tab only when a
// page opened one.
const frames = new Map<number, any>()
vi.mock('electron', () => ({ webFrameMain: { fromId: (_pid: number, routing: number) => frames.get(routing) } }))

const { WebNavigationAPI } = await import('../../../../vendor/electron-chrome-extensions/src/browser/api/web-navigation.js')

function setup (): { sent: Array<[string, any]>, tab: any, source: any, api: any } {
  const sent: Array<[string, any]> = []
  const store = new EventEmitter()
  const api = new WebNavigationAPI({
    router: { apiHandler: () => vi.fn(), broadcastEvent: (name: string, details: unknown) => { sent.push([name.replace('webNavigation.', ''), details]) } },
    store
  } as never)
  const main: any = { frameTreeNodeId: 1, processId: 9, url: 'https://a.example/', parent: null }
  main.top = main
  const inner = { frameTreeNodeId: 2, processId: 9, url: 'https://player.example/', parent: main, top: main }
  frames.clear()
  frames.set(1, main)
  frames.set(2, inner)
  const tab: any = Object.assign(new EventEmitter(), { id: 5, mainFrame: main, getURL: () => main.url, isLoadingMainFrame: () => false })
  store.emit('tab-added', tab)
  return { sent, tab, source: main, api }
}

const named = (sent: Array<[string, any]>, name: string): any[] => sent.filter(([event]) => event === name).map(([, details]) => details)

describe('chrome.webNavigation', () => {
  it("completes each frame once, with the frame's own address", () => {
    const { sent, tab } = setup()
    tab.emit('frame-created', {}, { frame: Object.assign(frames.get(2), { on: (_: string, ready: () => void) => { ready() } }) })
    tab.emit('did-frame-finish-load', {}, false, 9, 2)
    tab.emit('did-frame-finish-load', {}, true, 9, 1)
    expect(named(sent, 'onCompleted').map((d) => [d.frameId, d.url])).toEqual([[2, 'https://player.example/'], [0, 'https://a.example/']])
  })

  it('takes a link followed in the tab for no new tab', () => {
    const { sent, tab, source } = setup()
    tab.emit('will-navigate', { url: 'https://b.example/', frame: source })
    expect(named(sent, 'onCreatedNavigationTarget')).toEqual([])
  })

  it('names the tab a page opened and the tab it came from', () => {
    const { sent, tab, api } = setup()
    api.createdNavigationTarget(tab, { id: 6 }, 'https://b.example/')
    expect(named(sent, 'onCreatedNavigationTarget')).toMatchObject([{ sourceTabId: 5, sourceFrameId: 0, tabId: 6, url: 'https://b.example/' }])
  })

  it('reports a failed navigation', () => {
    const { sent, tab } = setup()
    tab.emit('did-fail-provisional-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://nowhere.example/', true, 9, 1)
    tab.emit('did-fail-provisional-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://nowhere.example/f', false, 9, 2)
    expect(named(sent, 'onErrorOccurred')).toMatchObject([
      { tabId: 5, frameId: 0, url: 'https://nowhere.example/', error: 'net::ERR_NAME_NOT_RESOLVED' },
      { frameId: 2, parentFrameId: 0, url: 'https://nowhere.example/f' }
    ])
  })
})
