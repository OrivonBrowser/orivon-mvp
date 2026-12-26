import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installWebNavigation } from '../web-navigation.js'
import { fakeTab, fakeWindow, setup } from './window-fakes.js'

const frames = new Map<number, any>()
vi.mock('electron', () => ({ webFrameMain: { fromId: (_pid: number, routing: number) => frames.get(routing) } }))

function frame (node: number, url: string, parent: any): any {
  return Object.assign(new EventEmitter(), { frameTreeNodeId: node, processId: 9, url, parent, isDestroyed: () => false })
}

let main: any, inner: any, deep: any
beforeEach(() => {
  main = frame(1, 'https://a.example/', null)
  inner = frame(2, 'https://player.example/', main)
  deep = frame(3, 'https://deep.example/', inner)
  main.framesInSubtree = [main, inner, deep]
  frames.clear()
  for (const one of main.framesInSubtree) frames.set(one.frameTreeNodeId, one)
})

function navigation () {
  const s = setup()
  const api = installWebNavigation(s.core)
  const tab = Object.assign(fakeTab(), { mainFrame: main })
  s.add(fakeWindow(), tab)
  s.notice('tab-added', tab)
  const named = (name: string): any[] => s.sent(`webNavigation.${name}`)
  return { ...s, api, tab, named }
}

const EVENTS = ['did-start-navigation', 'did-frame-navigate', 'did-navigate-in-page', 'did-frame-finish-load', 'did-fail-provisional-load', 'dom-ready', 'frame-created']

describe('chrome.webNavigation events', () => {
  it('attaches one set of listeners however often a tab is added', () => {
    const s = navigation()
    s.notice('tab-added', s.tab)
    s.notice('tab-added', s.tab)
    expect(EVENTS.map((name) => s.tab.listenerCount(name))).toEqual(EVENTS.map(() => 1))
  })

  it('tells a load in order, with the frame it happens in', () => {
    const s = navigation()
    s.tab.emit('did-start-navigation', { url: 'https://go.example/', isSameDocument: false, frame: main })
    s.tab.emit('did-frame-navigate', {}, 'https://a.example/', 200, 'OK', true, 9, 1)
    s.tab.emit('dom-ready')
    s.tab.emit('did-frame-finish-load', {}, true, 9, 1)
    expect(s.events.map(([name]) => name.split('.')[1]).filter((name) => name !== 'onCreated'))
      .toEqual(['onBeforeNavigate', 'onCommitted', 'onDOMContentLoaded', 'onCompleted'])
    expect(s.named('onBeforeNavigate')).toMatchObject([{ tabId: s.tab.id, frameId: 0, parentFrameId: -1, url: 'https://go.example/', frameType: 'outermost_frame', documentLifecycle: 'active', processId: 9 }])
    expect(s.named('onCommitted')).toMatchObject([{ url: 'https://a.example/', transitionType: '', transitionQualifiers: [] }])
    expect(s.named('onCompleted')[0].timeStamp).toBeGreaterThan(0)
  })

  it.each(['onDOMContentLoaded', 'onCompleted'])('names the frame and its process in %s', (event) => {
    const s = navigation()
    s.tab.emit('frame-created', {}, { frame: inner })
    if (event === 'onCompleted') {
      s.tab.emit('did-frame-finish-load', {}, true, 9, 1)
      s.tab.emit('did-frame-finish-load', {}, false, 9, 2)
    } else {
      s.tab.emit('dom-ready')
      inner.emit('dom-ready')
    }
    const common = { tabId: s.tab.id, documentLifecycle: 'active', processId: 9, timeStamp: expect.any(Number) }
    expect(s.named(event)).toEqual([
      { ...common, frameId: 0, parentFrameId: -1, frameType: 'outermost_frame', url: 'https://a.example/' },
      { ...common, frameId: 2, parentFrameId: 0, frameType: 'sub_frame', url: 'https://player.example/' }
    ])
  })

  it('tells a same-document change as a history update and no new navigation', () => {
    const s = navigation()
    s.tab.emit('did-start-navigation', { url: 'https://a.example/#x', isSameDocument: true, frame: main })
    s.tab.emit('did-navigate-in-page', {}, 'https://a.example/#x', true, 9, 1)
    expect(s.named('onBeforeNavigate')).toEqual([])
    expect(s.named('onHistoryStateUpdated')).toMatchObject([{ url: 'https://a.example/#x', frameId: 0, transitionType: '' }])
  })

  it("completes each frame once, with the frame's own address", () => {
    const s = navigation()
    s.tab.emit('did-frame-finish-load', {}, false, 9, 2)
    s.tab.emit('did-frame-finish-load', {}, true, 9, 1)
    expect(s.named('onCompleted').map((d) => [d.frameId, d.url])).toEqual([[2, 'https://player.example/'], [0, 'https://a.example/']])
  })

  it('tells each subframe its DOM is ready, once a document, and the top frame by the tab', () => {
    const s = navigation()
    for (const one of [main, inner, inner]) s.tab.emit('frame-created', {}, { frame: one })
    s.tab.emit('frame-created', {}, { frame: null })
    main.emit('dom-ready')
    inner.emit('dom-ready')
    expect(s.named('onDOMContentLoaded')).toMatchObject([{ frameId: 2, url: 'https://player.example/' }])
  })

  it('says nothing of a frame that is gone when it is read', () => {
    const s = navigation()
    s.tab.emit('did-frame-navigate', {}, 'https://x.example/', 200, 'OK', false, 9, 99)
    s.tab.emit('did-frame-finish-load', {}, false, 9, 99)
    s.tab.emit('did-fail-provisional-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://x.example/', false, 9, 99)
    s.tab.emit('did-start-navigation', { url: 'https://x.example/', isSameDocument: false, frame: null })
    expect(s.events.filter(([name]) => name.startsWith('webNavigation.'))).toEqual([])
  })

  it('reports a failed navigation, the main frame even when it is gone', () => {
    const s = navigation()
    frames.delete(1)
    s.tab.emit('did-fail-provisional-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://nowhere.example/', true, 9, 1)
    s.tab.emit('did-fail-provisional-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://nowhere.example/f', false, 9, 3)
    s.tab.emit('did-fail-provisional-load', {}, 0, '', 'https://nowhere.example/', true, 9, 1)
    expect(s.named('onErrorOccurred')).toMatchObject([
      { tabId: s.tab.id, frameId: 0, parentFrameId: -1, processId: 9, url: 'https://nowhere.example/', error: 'net::ERR_NAME_NOT_RESOLVED' },
      { frameId: 3, parentFrameId: 2, frameType: 'sub_frame', url: 'https://nowhere.example/f' }
    ])
  })

  it('never lets a throw leave a listener, and reads nothing of a destroyed tab', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const s = navigation()
    Object.defineProperty(main, 'parent', { get: () => { throw new Error('gone') } })
    expect(() => s.tab.emit('dom-ready')).not.toThrow()
    s.tab.isDestroyed = () => true
    s.tab.emit('did-frame-finish-load', {}, false, 9, 2)
    expect(s.named('onCompleted')).toEqual([])
    logged.mockRestore()
  })
})

describe('chrome.webNavigation.onCreatedNavigationTarget', () => {
  it('takes a link followed in the tab for no new tab', () => {
    const s = navigation()
    s.tab.emit('will-navigate', { url: 'https://b.example/', frame: main })
    expect(s.named('onCreatedNavigationTarget')).toEqual([])
  })

  it('names the tab a page opened and the tab it came from, between tabs of this session only', () => {
    const s = navigation()
    const target = s.add(fakeWindow())
    s.api.targetCreated(s.tab, target, 'https://b.example/')
    s.api.targetCreated(s.tab, fakeTab(), 'https://c.example/')
    s.api.targetCreated(fakeTab(), target, 'https://c.example/')
    expect(s.named('onCreatedNavigationTarget')).toMatchObject([{ sourceTabId: s.tab.id, sourceProcessId: 9, sourceFrameId: 0, tabId: target.id, url: 'https://b.example/' }])
  })
})

describe('chrome.webNavigation.getFrame and getAllFrames', () => {
  it('asks for the webNavigation permission', () => {
    const s = navigation()
    expect(s.handlers.get('webNavigation.getFrame')?.permission).toBe('webNavigation')
    expect(s.handlers.get('webNavigation.getAllFrames')?.permission).toBe('webNavigation')
  })

  it('describes every frame of the tab', () => {
    const s = navigation()
    expect(s.call('webNavigation.getAllFrames', { tabId: s.tab.id }).map((f: any) => [f.frameId, f.parentFrameId, f.url])).toEqual([
      [0, -1, 'https://a.example/'], [2, 0, 'https://player.example/'], [3, 2, 'https://deep.example/']
    ])
    expect(s.call('webNavigation.getFrame', { tabId: s.tab.id, frameId: 2 })).toEqual({
      url: 'https://player.example/', documentId: 'not-implemented', documentLifecycle: 'active', errorOccurred: false,
      frameType: 'sub_frame', frameId: 2, parentDocumentId: undefined, parentFrameId: 0, processId: 9
    })
  })

  it('answers nothing for an unknown tab or frame, and leaves out a frame that cannot be read', () => {
    const s = navigation()
    expect(s.call('webNavigation.getAllFrames', { tabId: 9999 })).toEqual([])
    expect(s.call('webNavigation.getAllFrames')).toEqual([])
    expect(s.call('webNavigation.getFrame', { tabId: 9999, frameId: 0 })).toBeNull()
    expect(s.call('webNavigation.getFrame', { tabId: s.tab.id, documentId: 'd' })).toBeNull()
    expect(s.call('webNavigation.getFrame', { tabId: s.tab.id, frameId: 77 })).toBeNull()
    Object.defineProperty(inner, 'url', { get: () => { throw new Error('gone') } })
    expect(s.call('webNavigation.getAllFrames', { tabId: s.tab.id })).toHaveLength(2)
  })
})
