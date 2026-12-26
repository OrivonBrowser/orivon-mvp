import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ID, deliver, inject, reset, send, sentOn } from './harness.js'

vi.mock('electron', async () => (await import('./electron-mock.js')).electronMock)

const LISTEN = 'orivon-extensions:listen'
const UNLISTEN = 'orivon-extensions:unlisten'
const tabEvent = (): any => inject().chrome.tabs.onUpdated

beforeEach(reset)

describe('an event\'s listeners', () => {
  it('stops calling a listener once it is removed', () => {
    const event = tabEvent()
    const listener = vi.fn()
    event.addListener(listener)
    deliver('tabs.onUpdated', 1)
    event.removeListener(listener)
    deliver('tabs.onUpdated', 2)
    expect(listener.mock.calls).toEqual([[1]])
  })

  it('keeps the other listeners and the subscription when a stale remove repeats', () => {
    const event = tabEvent()
    const temporary = vi.fn()
    const permanent = vi.fn()
    event.addListener(permanent)
    event.addListener(temporary)
    event.removeListener(temporary)
    event.removeListener(temporary)
    event.removeListener(vi.fn())
    deliver('tabs.onUpdated', 3)
    expect(permanent).toHaveBeenCalledWith(3)
    expect(temporary).not.toHaveBeenCalled()
    expect(sentOn(UNLISTEN)).toEqual([])
  })

  it('subscribes once per event and unsubscribes when the last listener goes', () => {
    const event = tabEvent()
    const a = vi.fn()
    const b = vi.fn()
    event.addListener(a)
    event.addListener(b)
    expect(sentOn(LISTEN)).toEqual([[LISTEN, ID, 'tabs.onUpdated']])
    event.removeListener(a)
    expect(sentOn(UNLISTEN)).toEqual([])
    event.removeListener(b)
    expect(sentOn(UNLISTEN)).toEqual([[UNLISTEN, ID, 'tabs.onUpdated']])
    event.addListener(a)
    expect(sentOn(LISTEN)).toHaveLength(2)
  })

  it('shares one subscription between two event objects of a name, and tells their listeners apart', () => {
    const page = inject({}, [() => { (globalThis as any).__other = (globalThis as any).__crx.event('tabs.onUpdated') }])
    const a = vi.fn()
    const b = vi.fn()
    page.chrome.tabs.onUpdated.addListener(a)
    page.__other.addListener(b)
    expect(sentOn(LISTEN)).toHaveLength(1)
    page.__other.removeListener(b)
    deliver('tabs.onUpdated', 1)
    expect(a).toHaveBeenCalledWith(1)
    expect(b).not.toHaveBeenCalled()
    expect(sentOn(UNLISTEN)).toEqual([])
  })

  it('registers the same callback once and ignores what is not a function', () => {
    const event = tabEvent()
    const listener = vi.fn()
    event.addListener(listener)
    event.addListener(listener, { extra: true })
    event.addListener(undefined)
    deliver('tabs.onUpdated', 4)
    expect(listener.mock.calls).toEqual([[4]])
  })

  it('calls listeners in the order added, and one that throws does not stop the next', () => {
    const event = tabEvent()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const seen: number[] = []
    event.addListener(() => { seen.push(1); throw new Error('boom') })
    event.addListener(() => { seen.push(2) })
    expect(() => { deliver('tabs.onUpdated') }).not.toThrow()
    expect(seen).toEqual([1, 2])
    error.mockRestore()
  })

  it('answers hasListener and hasListeners from what is registered, and has no rules', () => {
    const event = tabEvent()
    const listener = vi.fn()
    expect(event.hasListeners()).toBe(false)
    event.addListener(listener)
    expect(event.hasListener(listener)).toBe(true)
    expect(event.hasListeners()).toBe(true)
    event.removeListener(listener)
    expect(event.hasListener(listener)).toBe(false)
    expect(event.hasListeners()).toBe(false)
    for (const name of ['getRules', 'addRules', 'removeRules']) expect(() => event[name]()).toThrow('Method not implemented.')
  })

  it('starts from nothing in a new document, sending no removal for the old one', () => {
    tabEvent().addListener(vi.fn())
    send.mockClear()
    tabEvent().addListener(vi.fn())
    expect(send.mock.calls).toEqual([[LISTEN, ID, 'tabs.onUpdated']])
  })
})

describe('a webNavigation listener\'s url filters', () => {
  const emit = (url: string): void => { deliver('webNavigation.onCompleted', { url }) }

  function navigation (): any {
    return inject({ manifest: { manifest_version: 3, permissions: ['webNavigation'] } }).chrome.webNavigation.onCompleted
  }

  const heard = (filter: unknown, url: string): boolean => {
    const event = navigation()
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
    [{ queryPrefix: '?q' }, 'https://x.test/?q=1'],
    [{ queryEquals: '' }, 'https://x.test/'],
    [{ queryEquals: '' , hostPrefix: '.x' }, 'https://x.test/'],
    [{ hostEquals: '.x.test', pathSuffix: 'b' }, 'https://x.test/a/b'],
    [{ urlSuffix: '/p' }, 'https://x.test/p#frag'],
    [{ urlContains: 'x.test/' }, 'https://x.test/'],
    [{ urlPrefix: 'https://x' }, 'https://x.test/'],
    [{ ports: [21] }, 'ftp://x.test/'],
    [{ ports: [443] }, 'wss://x.test/'],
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
  ])('delivers %j for %s', (filter, url) => {
    expect(heard(filter, url)).toBe(true)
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
  ])('does not deliver %j for %s', (filter, url) => {
    expect(heard(filter, url)).toBe(false)
  })

  it('delivers when any one of the filters matches, and stops once removed', () => {
    const event = navigation()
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

  it('delivers everything to a listener with no filter', () => {
    const event = navigation()
    const listener = vi.fn()
    event.addListener(listener)
    emit('https://x.test/')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it.each([{}, { url: [] }, { url: [{}] }])('delivers everything for %j, which names no address', (filters) => {
    const event = navigation()
    const listener = vi.fn()
    event.addListener(listener, filters)
    emit('https://x.test/')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it.each([{ url: 'x.test' }, { url: [{ hostname: 'x' }] }, { url: [{ cidrBlocks: ['10.0.0.0'] }] }, { url: [{ cidrBlocks: ['10.0.0.0/33'] }] }, { url: [{ urlMatches: '(' }] }])('refuses the filter %j', (filters) => {
    const event = navigation()
    expect(() => event.addListener(vi.fn(), filters)).toThrow()
    expect(event.hasListeners()).toBe(false)
  })
})

describe('a filtered listener\'s own rules', () => {
  const navigation = (): any => inject({ manifest: { manifest_version: 3, permissions: ['webNavigation'] } }).chrome.webNavigation

  it('an address that does not parse matches no filter, and every listener without one', () => {
    const event = navigation().onCommitted
    const filtered = vi.fn()
    const open = vi.fn()
    event.addListener(filtered, { url: [{ urlContains: '' }] })
    event.addListener(open, null)
    deliver('webNavigation.onCommitted', { url: 'not an address' })
    expect(filtered).not.toHaveBeenCalled()
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('keeps the first filter when the same callback is added again', () => {
    const event = navigation().onCompleted
    const listener = vi.fn()
    event.addListener(listener, { url: [{ hostEquals: 'a.test' }] })
    event.addListener(listener)
    deliver('webNavigation.onCompleted', { url: 'https://b.test/' })
    expect(listener).not.toHaveBeenCalled()
  })

  it('gives onTabReplaced no filter', () => {
    const listener = vi.fn()
    navigation().onTabReplaced.addListener(listener, { url: [{ hostEquals: 'a.test' }] })
    deliver('webNavigation.onTabReplaced', { replacedTabId: 1 })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it.each([
    [{ url: [{ urlEquals: 1 }] }, 'Invalid value'],
    [{ url: 'x' }, 'filters.url should be an array.'],
    [{ url: [{ hostname: 'x' }] }, "Unsupported url filter 'hostname'"],
    [{ url: [{ cidrBlocks: ['a.test/8'] }] }, "Invalid CIDR block 'a.test/8'"],
    [{ url: [{ cidrBlocks: ['::/129'] }] }, "Invalid CIDR block '::/129'"]
  ])('says why it refuses %j', (filters, message) => {
    expect(() => navigation().onCompleted.addListener(vi.fn(), filters)).toThrow(message)
  })
})
