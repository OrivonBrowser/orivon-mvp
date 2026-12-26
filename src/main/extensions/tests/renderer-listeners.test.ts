import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createContext, runInContext } from 'node:vm'

// The page's `electron` is a bridge: a callback it passes arrives in the preload as a fresh
// function on every call, so removal can only match through what the page holds.
const emitter = new EventEmitter()
const send = vi.fn()
let page: any

const crossBridge = (value: unknown): unknown =>
  typeof value === 'function' ? (...args: unknown[]) => value(...args) : value

vi.mock('electron', () => ({
  ipcRenderer: {
    invoke: vi.fn(),
    send,
    addListener: (name: string, fn: (...a: unknown[]) => void) => emitter.addListener(name, fn),
    removeListener: (name: string, fn: (...a: unknown[]) => void) => emitter.removeListener(name, fn),
    on: vi.fn(),
    once: vi.fn(),
    off: vi.fn()
  },
  contextBridge: {
    exposeInMainWorld: (name: string, value: Record<string, (...a: unknown[]) => unknown>) => {
      page[name] = name === 'electron'
        ? Object.fromEntries(Object.entries(value).map(([k, fn]) => [k, (...args: unknown[]) => fn(...args.map(crossBridge))]))
        : value
    },
    executeInMainWorld: ({ func }: { func: () => unknown }) => runInContext(`(${func.toString()})()`, page)
  },
  webFrame: {}
}))


const ID = 'a'.repeat(32)

function newPage (): any {
  const g: any = createContext({ console, Object, Array, Error, Promise, Function, Map, Set })
  g.chrome = { runtime: { id: ID, getManifest: () => ({ manifest_version: 3, permissions: ['tabs'] }) }, i18n: { getMessage: () => '' } }
  g.location = { href: `chrome-extension://${ID}/page.html`, pathname: '/page.html' }
  g.document = {}
  g.globalThis = g
  return g
}

const sentFor = (channel: string): unknown[][] => send.mock.calls.filter((c) => c[0] === channel)

beforeEach(async () => {
  // The registrations live in module state, one per realm; each test is a new realm.
  vi.resetModules()
  const { injectExtensionAPIs } = await import('../../../../vendor/electron-chrome-extensions/src/renderer/index.js')
  emitter.removeAllListeners()
  send.mockReset()
  page = newPage()
  Object.defineProperty(process, 'contextIsolated', { value: true, configurable: true })
  injectExtensionAPIs([])
})

describe('a library event\'s listeners', () => {
  it('stops calling a listener once it is removed', () => {
    const l = vi.fn()
    page.chrome.tabs.onUpdated.addListener(l)
    emitter.emit('crx-tabs.onUpdated', {}, 1)
    page.chrome.tabs.onUpdated.removeListener(l)
    emitter.emit('crx-tabs.onUpdated', {}, 2)
    expect(l.mock.calls).toEqual([[1]])
  })

  it('keeps the other listeners and the subscription when a stale remove repeats', () => {
    const temporary = vi.fn()
    const permanent = vi.fn()
    page.chrome.tabs.onUpdated.addListener(permanent)
    page.chrome.tabs.onUpdated.addListener(temporary)
    page.chrome.tabs.onUpdated.removeListener(temporary)
    page.chrome.tabs.onUpdated.removeListener(temporary)
    page.chrome.tabs.onUpdated.removeListener(temporary)
    emitter.emit('crx-tabs.onUpdated', {}, 3)
    expect(permanent).toHaveBeenCalledWith(3)
    expect(sentFor('crx-remove-listener')).toEqual([])
  })

  it('subscribes once per event and unsubscribes when the last listener goes', () => {
    const a = vi.fn()
    const b = vi.fn()
    page.chrome.tabs.onUpdated.addListener(a)
    page.chrome.tabs.onUpdated.addListener(b)
    expect(sentFor('crx-add-listener')).toEqual([['crx-add-listener', ID, 'tabs.onUpdated']])
    page.chrome.tabs.onUpdated.removeListener(a)
    expect(sentFor('crx-remove-listener')).toEqual([])
    page.chrome.tabs.onUpdated.removeListener(b)
    expect(sentFor('crx-remove-listener')).toEqual([['crx-remove-listener', ID, 'tabs.onUpdated']])
  })

  it('registers the same callback once, as Chrome does', () => {
    const l = vi.fn()
    page.chrome.tabs.onUpdated.addListener(l)
    page.chrome.tabs.onUpdated.addListener(l)
    emitter.emit('crx-tabs.onUpdated', {}, 4)
    expect(l).toHaveBeenCalledTimes(1)
  })

  it('answers hasListener and hasListeners from what is registered', () => {
    const l = vi.fn()
    const event = page.chrome.tabs.onUpdated
    expect(event.hasListeners()).toBe(false)
    expect(event.hasListener(l)).toBe(false)
    event.addListener(l)
    expect(event.hasListeners()).toBe(true)
    expect(event.hasListener(l)).toBe(true)
    event.removeListener(l)
    expect(event.hasListener(l)).toBe(false)
    expect(event.hasListeners()).toBe(false)
  })
})

describe('a webNavigation listener\'s url filters', () => {
  const emit = (url: string): void => { emitter.emit('crx-webNavigation.onCompleted', {}, { url }) }

  async function navigation (): Promise<any> {
    vi.resetModules()
    const { injectExtensionAPIs } = await import('../../../../vendor/electron-chrome-extensions/src/renderer/index.js')
    emitter.removeAllListeners()
    page = newPage()
    page.chrome.runtime.getManifest = () => ({ manifest_version: 3, permissions: ['webNavigation'] })
    page.URL = URL
    injectExtensionAPIs([])
    return page.chrome.webNavigation.onCompleted
  }

  const heard = async (filter: unknown, url: string): Promise<boolean> => {
    const event = await navigation()
    const listener = vi.fn()
    event.addListener(listener, { url: [filter] })
    emit(url)
    return listener.mock.calls.length === 1
  }

  it.each([
    [{ hostSuffix: '.example.com' }, 'https://example.com/'],
    [{ hostSuffix: 'example.com' }, 'https://a.example.com/'],
    [{ hostEquals: 'example.com' }, 'http://example.com/x'],
    [{ hostContains: '.exam' }, 'https://example.com/'],
    [{ hostPrefix: 'www.' }, 'https://www.example.com/'],
    [{ pathPrefix: '/a' }, 'https://x.test/a/b'],
    [{ queryContains: 'q=1' }, 'https://x.test/?q=1'],
    [{ queryEquals: 'q=1' }, 'https://x.test/?q=1'],
    [{ urlEquals: 'https://x.test/p' }, 'https://x.test/p#part'],
    [{ urlMatches: '^https://x\\.test/' }, 'https://x.test/'],
    [{ originAndPathMatches: '/p$' }, 'https://x.test/p?q'],
    [{ schemes: ['https'] }, 'https://x.test/'],
    [{ ports: [80, [3000, 3010]] }, 'http://x.test:3005/'],
    [{ ports: [443] }, 'https://x.test/'],
    [{ cidrBlocks: ['10.0.0.0/8'] }, 'http://10.200.3.4/'],
    [{ cidrBlocks: ['192.168.1.7/32', '127.0.0.0/8'] }, 'http://127.1/'],
    [{ cidrBlocks: ['fd00::/8'] }, 'http://[fd12::1]/'],
    [{ cidrBlocks: ['::1/128'] }, 'http://[::1]:8080/']
  ])('delivers %j for %s', async (filter, url) => {
    expect(await heard(filter, url)).toBe(true)
  })

  it.each([
    [{ hostSuffix: '.example.com' }, 'https://notexample.com/'],
    [{ hostEquals: 'example.com' }, 'https://a.example.com/'],
    [{ hostSuffix: 'example.com', schemes: ['https'] }, 'http://example.com/'],
    [{ pathPrefix: '/a' }, 'https://x.test/b'],
    [{ ports: [80] }, 'https://x.test/'],
    [{ cidrBlocks: ['10.0.0.0/8'] }, 'http://11.0.0.1/'],
    [{ cidrBlocks: ['10.0.0.0/8'] }, 'http://10.example.com/'],
    [{ cidrBlocks: ['0.0.0.0/0'] }, 'http://[fd12::1]/'],
    [{ cidrBlocks: [] }, 'http://10.0.0.1/']
  ])('does not deliver %j for %s', async (filter, url) => {
    expect(await heard(filter, url)).toBe(false)
  })

  it('delivers when any one of the filters matches, and stops once removed', async () => {
    const event = await navigation()
    const listener = vi.fn()
    event.addListener(listener, { url: [{ hostEquals: 'a.test' }, { hostEquals: 'b.test' }] })
    emit('https://b.test/')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(event.hasListener(listener)).toBe(true)
    event.removeListener(listener)
    emit('https://b.test/')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(event.hasListeners()).toBe(false)
  })

  it('delivers everything to a listener with no filter', async () => {
    const event = await navigation()
    const listener = vi.fn()
    event.addListener(listener)
    emit('https://x.test/')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it.each([{}, { url: [] }, { url: [{}] }])('delivers everything for %j, which names no address', async (filters) => {
    const event = await navigation()
    const listener = vi.fn()
    event.addListener(listener, filters)
    emit('https://x.test/')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it.each([{ url: 'x.test' }, { url: [{ hostname: 'x' }] }, { url: [{ cidrBlocks: ['10.0.0.0'] }] }, { url: [{ cidrBlocks: ['10.0.0.0/33'] }] }, { url: [{ urlMatches: '(' }] }])('refuses the filter %j', async (filters) => {
    const event = await navigation()
    expect(() => event.addListener(vi.fn(), filters)).toThrow()
    expect(event.hasListeners()).toBe(false)
  })
})
