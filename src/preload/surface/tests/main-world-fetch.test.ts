import { getEventListeners } from 'node:events'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { installFetchBuilder } from '../main-world-fetch.js'
import { installOrivon } from '../main-world-socket.js'
import { installStreamBuilders } from '../main-world-streams.js'
import type { MainWorldFetchBridge, MainWorldFetchHead } from '../main-world-bridges.js'
import { LIMITS, asPage, fakeBridge, fakeSocketBridgeResult } from './main-world-socket.test-helpers.js'
import { fakeRead, pageWith, plant, text } from './main-world-fetch.test-helpers.js'
import type { Open, PageFetch, PageResponse } from './main-world-fetch.test-helpers.js'

// `orivon.fetch` as a page calls it (main-world-fetch.ts, installed by installOrivon from the slot installFetchBuilder leaves): what it
// accepts, what it sends over the bridge, the Response it builds and how an abort ends it. The isolated half (./fetch.ts) is held by
// fetch.test.ts, and both together through exposeOrivon by orivon-fetch.test.ts.

const FETCH_SLOT = Symbol.for('orivon.fetch')

describe('orivon.fetch -- the Response a page gets', () => {
  it('is a real Response with the answer\'s status line and headers, and its body reads as a fetch body does', async () => {
    const read = fakeRead({ status: 201, statusText: 'Created', url: 'ipfs://bafy/p', checked: true })
    const { fetch } = pageWith(async () => read.bridge)

    const response = await fetch('ipfs://bafy/p')
    read.data(text('hel'))
    read.data(text('lo'))
    read.end()

    expect(response).toBeInstanceOf(Response)
    expect(response.status).toBe(201)
    expect(response.statusText).toBe('Created')
    expect(response.headers.get('content-type')).toBe('text/plain')
    expect(response.headers.get('x-a')).toBe('1, 2')
    expect(response.type).toBe('default')
    expect(await response.text()).toBe('hello')
  })

  it('carries url, redirected and checked as own properties no page script can assign or redefine', async () => {
    const { fetch } = pageWith(async () => fakeRead({ url: 'https://vitalik.eth/x', redirected: true, checked: true, hasBody: false }).bridge)

    const response = await fetch('vitalik.eth/x')

    expect(Object.getOwnPropertyNames(response)).toEqual(['url', 'redirected', 'checked'])
    expect([response.url, response.redirected, response.checked]).toEqual(['https://vitalik.eth/x', true, true])
    for (const key of ['url', 'redirected', 'checked']) {
      expect(Object.getOwnPropertyDescriptor(response, key)).toMatchObject({ writable: false, configurable: false })
      expect(() => { (response as unknown as Record<string, unknown>)[key] = 'x' }).toThrow(TypeError)
      expect(Reflect.defineProperty(response, key, { value: 'x' })).toBe(false)
    }
  })

  it('answers a null body for a read that has none, 404 and 204 included', async () => {
    for (const status of [200, 204, 404]) {
      const { fetch } = pageWith(async () => fakeRead({ status, statusText: '', hasBody: false }).bridge)
      const response = await fetch('example.com')
      expect(response.body).toBeNull()
      expect(response.status).toBe(status)
    }
  })

  it('answers an empty status text for words a response cannot carry, and keeps repeated headers apart', async () => {
    const { fetch } = pageWith(async () => fakeRead({ statusText: 'Ok \u{1F600}', headers: [['link', '<a>'], ['link', '<b>']], hasBody: false }).bridge)

    const response = await fetch('example.com')

    expect(response.statusText).toBe('')
    expect(response.headers.get('link')).toBe('<a>, <b>')
  })

  it('errors the body with the code and platform code of a read that ends abruptly', async () => {
    const read = fakeRead()
    const { fetch } = pageWith(async () => read.bridge)
    const response = await fetch('example.com')

    read.end('reset', 'ECONNRESET')

    await expect(response.text()).rejects.toMatchObject({ name: 'OrivonError', code: 'reset', platformCode: 'ECONNRESET' })
  })

  it('gives the read up when the page cancels the body, once', async () => {
    const read = fakeRead()
    const { fetch } = pageWith(async () => read.bridge)
    const response = await fetch('example.com')

    await response.body?.cancel()

    expect(read.cancels).toBe(1)
  })

  it('credits the broker only for the bytes the page has taken', async () => {
    const read = fakeRead()
    const { fetch } = pageWith(async () => read.bridge)
    const response = await fetch('example.com')
    read.data(new Uint8Array(30))
    read.data(new Uint8Array(70))
    expect(read.credited).toEqual([])

    const reader = response.body?.getReader()
    await reader?.read()
    await reader?.read()
    await Promise.resolve()

    expect(read.credited.reduce((a, b) => a + b, 0)).toBe(100)
  })

  it('refuses a head no response has, and gives the read up', async () => {
    const heads: Array<Partial<MainWorldFetchHead>> = [{ status: 99 }, { status: 600 }, { status: 200.5 }, { status: 204, hasBody: true }, { url: 5 as unknown as string }, { redirected: 'no' as unknown as boolean }]
    for (const head of heads) {
      const read = fakeRead(head)
      const { fetch } = pageWith(async () => read.bridge)

      await expect(fetch('example.com')).rejects.toMatchObject({ name: 'OrivonError', code: 'internal' })

      expect(read.cancels).toBe(1)
    }
  })

  it('carries nothing of the browser\'s: the response and its body are the platform\'s own objects, with no port, handle id or closure of the isolated world on them', async () => {
    const read = fakeRead()
    const { fetch } = pageWith(async () => ({ ...read.bridge, id: 'fetch-7', port: {} } as MainWorldFetchBridge))
    const response = await fetch('example.com')

    expect(Object.getPrototypeOf(response)).toBe(Response.prototype)
    expect(Object.getPrototypeOf(response.body)).toBe(ReadableStream.prototype)
    expect(Object.getOwnPropertyNames(response)).toEqual(['url', 'redirected', 'checked'])
    expect(Object.values(response).filter((value) => typeof value === 'object' || typeof value === 'function')).toEqual([])
  })
})

describe('orivon.fetch -- what it sends', () => {
  it('sends the address alone for a plain read', async () => {
    const open = vi.fn<Open>(async () => fakeRead({ hasBody: false }).bridge)
    const { fetch } = pageWith(open)

    await fetch('vitalik.eth')

    expect(open).toHaveBeenCalledOnce()
    expect(open.mock.calls[0]?.[0]).toEqual({ input: 'vitalik.eth' })
    expect(Object.keys(open.mock.calls[0]?.[0] as object)).toEqual(['input'])
  })

  it('sends the method and the one range a page chose', async () => {
    const open = vi.fn<Open>(async () => fakeRead({ hasBody: false }).bridge)
    const { fetch } = pageWith(open)

    await fetch('ipfs://bafy', { method: 'HEAD', headers: { range: 'bytes=0-99' } })
    await fetch('ipfs://bafy', { headers: { range: 'bytes=100-' } })
    await fetch('ipfs://bafy', { method: 'GET', headers: { range: 'bytes=-500' } })
    await fetch('ipfs://bafy', { headers: {} })

    expect(open.mock.calls.map(([payload]) => payload)).toEqual([
      { input: 'ipfs://bafy', method: 'HEAD', range: 'bytes=0-99' },
      { input: 'ipfs://bafy', range: 'bytes=100-' },
      { input: 'ipfs://bafy', method: 'GET', range: 'bytes=-500' },
      { input: 'ipfs://bafy' }
    ])
  })

  it('reads the call from own data properties, so a setter a page put on Object.prototype swallows nothing', async () => {
    const open = vi.fn<Open>(async () => fakeRead({ hasBody: false }).bridge)
    const { fetch } = pageWith(open)
    const swallowed: string[] = []
    for (const key of ['input', 'method', 'range']) plant(Object.prototype, key, { set () { swallowed.push(key) }, configurable: true })
    try {
      await fetch('example.com', { method: 'HEAD', headers: { range: 'bytes=0-1' } })
    } finally {
      for (const key of ['input', 'method', 'range']) delete (Object.prototype as unknown as Record<string, unknown>)[key]
    }

    expect(open.mock.calls[0]?.[0]).toEqual({ input: 'example.com', method: 'HEAD', range: 'bytes=0-1' })
    expect(swallowed).toEqual([])
  })

  it('takes no option from a getter a page put on Object.prototype: a call that names none sends the address alone', async () => {
    const open = vi.fn<Open>(async () => fakeRead({ hasBody: false }).bridge)
    const { fetch } = pageWith(open)
    for (const key of ['method', 'range', 'signal']) plant(Object.prototype, key, { get: () => (key === 'signal' ? AbortSignal.abort() : 'HEAD'), configurable: true })
    try {
      await fetch('example.com', {})
    } finally {
      for (const key of ['method', 'range', 'signal']) delete (Object.prototype as unknown as Record<string, unknown>)[key]
    }

    expect(open.mock.calls[0]?.[0]).toEqual({ input: 'example.com' })
  })
})

describe('orivon.fetch -- a call the page got wrong rejects invalid before anything is sent', () => {
  const refused: Array<[string, unknown, unknown]> = [
    ['a number', 5, undefined], ['a URL object', new URL('https://example.com'), undefined], ['no address', undefined, undefined], ['a Request', new Request('https://example.com'), undefined],
    ['init that is not an object', 'x.example', 'GET'],
    ['an init key it does not name: body', 'x.example', { body: 'x' }],
    ['an init key it does not name: credentials', 'x.example', { credentials: 'omit' }],
    ['an init key a symbol names', 'x.example', { [Symbol('x')]: 1 }],
    ['a method that is neither GET nor HEAD', 'x.example', { method: 'POST' }],
    ['a method in the wrong case', 'x.example', { method: 'get' }],
    ['a signal that is not an AbortSignal', 'x.example', { signal: {} }],
    ['a null signal', 'x.example', { signal: null }],
    ['headers that are a Headers object', 'x.example', { headers: new Headers({ range: 'bytes=0-1' }) }],
    ['headers that are a list', 'x.example', { headers: [['range', 'bytes=0-1']] }],
    ['a header it does not allow', 'x.example', { headers: { accept: 'text/html' } }],
    ['the range header spelt in capitals', 'x.example', { headers: { Range: 'bytes=0-1' } }],
    ['a range that is not text', 'x.example', { headers: { range: 5 } }],
    ['a range of another unit', 'x.example', { headers: { range: 'items=0-1' } }],
    ['a range with no numbers', 'x.example', { headers: { range: 'bytes=-' } }],
    ['a range with nothing after the unit', 'x.example', { headers: { range: 'bytes=' } }],
    ['two ranges', 'x.example', { headers: { range: 'bytes=0-1,5-6' } }],
    ['a range with a space', 'x.example', { headers: { range: 'bytes=0-1 ' } }],
    ['a range with a sign', 'x.example', { headers: { range: 'bytes=+1-2' } }],
    ['a range whose first number is too long to be one', 'x.example', { headers: { range: `bytes=${'9'.repeat(16)}-` } }],
    ['a range whose last number is too long to be one', 'x.example', { headers: { range: `bytes=0-${'9'.repeat(16)}` } }],
    ['a suffix range whose number is too long to be one', 'x.example', { headers: { range: `bytes=-${'9'.repeat(16)}` } }],
    ['a range with a line end after it', 'x.example', { headers: { range: 'bytes=0-1\n' } }],
    ['a range with a second dash', 'x.example', { headers: { range: 'bytes=0-1-2' } }],
    ['an address longer than the browser takes', `https://x.example/${'a'.repeat(2048 - 'https://x.example/'.length + 1)}`, undefined]
  ]
  it.each(refused)('%s', async (_name, input, init) => {
    const open = vi.fn<Open>(async () => fakeRead().bridge)
    const { fetch } = pageWith(open)

    await expect(fetch(input, init)).rejects.toMatchObject({ name: 'OrivonError', code: 'invalid' })

    expect(open).not.toHaveBeenCalled()
  })

  it('takes what the browser takes, at the edge of each bound: 2048 characters of address, fifteen digits a number, any order of the two', async () => {
    const open = vi.fn<Open>(async () => fakeRead().bridge)
    const { fetch } = pageWith(open)
    const longest = `https://x.example/${'a'.repeat(2048 - 'https://x.example/'.length)}`
    const nines = '9'.repeat(15)

    await fetch(longest)
    await fetch('x.example', { headers: { range: `bytes=${nines}-${nines}` } })
    await fetch('x.example', { headers: { range: `bytes=${nines}-` } })
    await fetch('x.example', { headers: { range: `bytes=-${nines}` } })
    await fetch('x.example', { headers: { range: 'bytes=5-3' } })
    await fetch('x.example', { headers: { range: 'bytes=0-0' } })

    expect(open.mock.calls.map(([payload]) => payload)).toEqual([
      { input: longest },
      { input: 'x.example', range: `bytes=${nines}-${nines}` },
      { input: 'x.example', range: `bytes=${nines}-` },
      { input: 'x.example', range: `bytes=-${nines}` },
      { input: 'x.example', range: 'bytes=5-3' },
      { input: 'x.example', range: 'bytes=0-0' }
    ])
  })

  it('never runs a getter an init holds, and refuses it as invalid', async () => {
    const open = vi.fn<Open>(async () => fakeRead().bridge)
    const { fetch } = pageWith(open)
    const getter = vi.fn(() => 'HEAD')

    await expect(fetch('x.example', { get method () { return getter() } })).rejects.toMatchObject({ code: 'invalid' })
    await expect(fetch('x.example', { headers: { get range () { return getter() } } })).rejects.toMatchObject({ code: 'invalid' })

    expect(getter).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
  })

  it('ignores what an init inherits: only its own properties are read', async () => {
    const open = vi.fn<Open>(async () => fakeRead({ hasBody: false }).bridge)
    const { fetch } = pageWith(open)

    await fetch('x.example', Object.create({ method: 'HEAD', body: 'x' }))

    expect(open.mock.calls[0]?.[0]).toEqual({ input: 'x.example' })
  })

  it('takes a null init and an init with nothing in it as no init', async () => {
    const open = vi.fn<Open>(async () => fakeRead({ hasBody: false }).bridge)
    const { fetch } = pageWith(open)

    await fetch('x.example', null)
    await fetch('x.example', {})
    await fetch('x.example', { method: undefined, signal: undefined, headers: undefined })

    expect(open.mock.calls.map(([payload]) => payload)).toEqual([{ input: 'x.example' }, { input: 'x.example' }, { input: 'x.example' }])
  })

  it('passes a refusal of the browser on as it came, closed set and platform code included', async () => {
    const { fetch } = pageWith(async () => await Promise.reject({ name: 'OrivonError', code: 'unreachable', message: 'orivon: unreachable', platformCode: 'ENOTFOUND' }))

    await expect(fetch('x.example')).rejects.toMatchObject({ name: 'OrivonError', code: 'unreachable', platformCode: 'ENOTFOUND' })
  })
})

describe('orivon.fetch -- an abort', () => {
  it('rejects closed before the call is sent when the signal was already aborted', async () => {
    const open = vi.fn<Open>(async () => fakeRead().bridge)
    const { fetch } = pageWith(open)

    await expect(fetch('x.example', { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'OrivonError', code: 'closed' })

    expect(open).not.toHaveBeenCalled()
  })

  it('before the head hands the browser a cancel for the pending read, which answers closed, and leaves no listener on the signal', async () => {
    const controller = new AbortController()
    let cancelPending: () => void = () => {}
    const { fetch } = pageWith(async (_payload, onAbandon) => await new Promise((_resolve, reject) => {
      cancelPending = () => { reject({ code: 'closed', message: 'orivon: closed' }) }
      onAbandon?.(() => { cancelPending() })
    }))

    const pending = fetch('x.example', { signal: controller.signal })
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(1)
    controller.abort()

    await expect(pending).rejects.toMatchObject({ name: 'OrivonError', code: 'closed' })
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0)
  })

  it('after the head cancels the body and errors the page\'s stream closed, and takes its listener off when the body ends', async () => {
    const controller = new AbortController()
    const read = fakeRead()
    const { fetch } = pageWith(async () => read.bridge)
    const response = await fetch('x.example', { signal: controller.signal })
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(1)
    const reading = response.text()

    controller.abort()

    await expect(reading).rejects.toMatchObject({ name: 'OrivonError', code: 'closed' })
    expect(read.cancels).toBe(1)
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0)
  })

  it('after a body that ended does nothing: no listener is left, and a later abort cancels nothing', async () => {
    const controller = new AbortController()
    const read = fakeRead()
    const { fetch } = pageWith(async () => read.bridge)
    const response = await fetch('x.example', { signal: controller.signal })
    read.data(text('done'))
    read.end()
    expect(await response.text()).toBe('done')

    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0)
    controller.abort()
    expect(read.cancels).toBe(0)
  })

  it('that came in the turn the head did rejects closed and gives the read up', async () => {
    const controller = new AbortController()
    const read = fakeRead()
    const { fetch } = pageWith(async () => { controller.abort(); return read.bridge })

    await expect(fetch('x.example', { signal: controller.signal })).rejects.toMatchObject({ code: 'closed' })

    expect(read.cancels).toBe(1)
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0)
  })

  it('on a read with no body ends nothing once the head has come', async () => {
    const controller = new AbortController()
    const { fetch } = pageWith(async () => fakeRead({ hasBody: false }).bridge)

    const response = await fetch('x.example', { signal: controller.signal, method: 'HEAD' })
    controller.abort()

    expect(response.body).toBeNull()
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0)
  })
})

describe('orivon.fetch -- what a page that changed the platform before the call cannot reach', () => {
  /** Plants a getter that records its key, runs `during`, and removes the getters before anything else runs; returns what the getters saw. */
  async function withGetters (keys: string[], during: () => Promise<void>): Promise<string[]> {
    const ran: string[] = []
    for (const key of keys) plant(Object.prototype, key, { get () { ran.push(key); return undefined }, configurable: true })
    try {
      await during()
    } finally {
      for (const key of keys) delete (Object.prototype as unknown as Record<string, unknown>)[key]
    }
    return ran
  }

  it('runs no getter planted on Object.prototype for the stream hooks: an abrupt end and a cancel', async () => {
    const abrupt = fakeRead()
    const cancelled = fakeRead()
    const reads = [abrupt, cancelled]
    const { fetch } = pageWith(async () => (reads.shift() as typeof abrupt).bridge)
    let ended: unknown
    const ran = await withGetters(['onError', 'onCancel', 'onSettled'], async () => {
      const response = await fetch('x.example')
      abrupt.end('reset', 'ECONNRESET')
      ended = await response.text().catch((error: unknown) => error)
      await (await fetch('x.example')).body?.cancel()
    })

    expect(ran).toEqual([])
    expect(ended).toMatchObject({ code: 'reset', platformCode: 'ECONNRESET' })
    expect(cancelled.cancels).toBe(1)
  })

  it('runs no getter planted on Object.prototype for the options of an error it makes, and gives the error no platform code', async () => {
    const { fetch } = pageWith(async () => fakeRead().bridge)
    let refused: unknown
    const ran = await withGetters(['platformCode'], async () => {
      refused = await fetch('x.example', { method: 'POST' }).catch((error: unknown) => error)
    })

    expect(ran).toEqual([])
    expect(refused).toMatchObject({ code: 'invalid' })
  })

  it('sends the browser a payload with no prototype', async () => {
    const open = vi.fn<Open>(async () => fakeRead({ hasBody: false }).bridge)
    const { fetch } = pageWith(open)

    await fetch('x.example', { method: 'HEAD' })

    expect(Object.getPrototypeOf(open.mock.calls[0]?.[0])).toBeNull()
  })

  it('never iterates an array through the iterator a page replaced: url, redirected and checked are all there', async () => {
    const { fetch } = pageWith(async () => fakeRead({ url: 'https://x.example/', redirected: true, checked: true, hasBody: false }).bridge)
    const original = Array.prototype[Symbol.iterator]
    let hijacked = 0
    plant(Array.prototype, Symbol.iterator, { value: function (this: unknown[]) { if (this[0] === 'url') { hijacked++; return [][Symbol.iterator]() } return original.call(this) }, writable: true, configurable: true })
    let response: PageResponse
    try {
      response = await fetch('x.example')
    } finally {
      plant(Array.prototype, Symbol.iterator, { value: original, writable: true, configurable: true })
    }

    expect(hijacked).toBe(0)
    expect(Object.getOwnPropertyNames(response)).toEqual(['url', 'redirected', 'checked'])
    expect([response.url, response.redirected, response.checked]).toEqual(['https://x.example/', true, true])
  })
})

describe('the fetch builder installFetchBuilder leaves', () => {
  it('leaves one function on the target, not enumerable, and nothing else', () => {
    const target: Record<PropertyKey, unknown> = {}
    installFetchBuilder(target)

    const descriptor = Object.getOwnPropertyDescriptor(target, FETCH_SLOT)
    expect(typeof descriptor?.value).toBe('function')
    expect(descriptor?.enumerable).toBe(false)
    expect(Reflect.ownKeys(target)).toEqual([FETCH_SLOT])
  })

  it('throws when a non-configurable property already sits in the slot, so installOrivon never takes a planted value', () => {
    const target: Record<PropertyKey, unknown> = {}
    Reflect.defineProperty(target, FETCH_SLOT, { value: () => ({}), configurable: false })
    expect(() => installFetchBuilder(target)).toThrow('the fetch slot is taken')
  })

  it('is taken off the target by installOrivon in the same turn, so no script that runs later can read it', () => {
    const { target } = pageWith(async () => fakeRead().bridge)
    expect(Reflect.ownKeys(target).filter((key) => typeof key === 'symbol' && key.description === 'orivon.fetch')).toEqual([])
  })

  it('refuses unavailable, without reaching the bridge, where no builder was left (the child host, a failed install)', async () => {
    const target: Record<PropertyKey, unknown> = {}
    const open = vi.fn<Open>(async () => fakeRead().bridge)
    installStreamBuilders(target)
    installOrivon({ ...fakeBridge(fakeSocketBridgeResult()), fetchOpen: open }, LIMITS, target)

    await expect((asPage(target.orivon) as { fetch: PageFetch }).fetch('x.example')).rejects.toMatchObject({ name: 'OrivonError', code: 'unavailable' })
    expect(open).not.toHaveBeenCalled()
  })

  it('declares no free identifier: it runs in a context that holds the platform\'s globals and nothing of this module\'s', () => {
    const sandbox = vm.createContext({ Response, Headers, AbortSignal, EventTarget })
    const install = vm.runInContext(`(${installFetchBuilder.toString()})`, sandbox) as typeof installFetchBuilder
    const target: Record<PropertyKey, unknown> = {}

    install(target)

    expect(typeof Reflect.getOwnPropertyDescriptor(target, FETCH_SLOT)?.value).toBe('function')
  })

  it('saves the platform\'s own Response, Headers and AbortSignal members at install, so a page that replaces them afterwards changes nothing', async () => {
    const read = fakeRead({ hasBody: false })
    const { fetch } = pageWith(async () => read.bridge)
    const OriginalResponse = globalThis.Response
    const headersGetter = Object.getOwnPropertyDescriptor(OriginalResponse.prototype, 'headers') as PropertyDescriptor
    const abortedGetter = Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'aborted') as PropertyDescriptor
    const { append } = Headers.prototype
    const { addEventListener, removeEventListener } = EventTarget.prototype
    const boom = (): never => { throw new Error('the page\'s replacement ran') }
    const controller = new AbortController()
    let response: PageResponse
    let abortedAtOnce: unknown
    // @ts-expect-error -- a page's replacement, restored in `finally`
    globalThis.Response = class { constructor () { boom() } }
    plant(OriginalResponse.prototype, 'headers', { get: boom, configurable: true })
    plant(AbortSignal.prototype, 'aborted', { get: () => false, configurable: true })
    Headers.prototype.append = boom
    EventTarget.prototype.addEventListener = boom
    EventTarget.prototype.removeEventListener = boom
    try {
      response = await fetch('x.example', { signal: controller.signal })
      abortedAtOnce = await fetch('x.example', { signal: AbortSignal.abort() }).catch((error: unknown) => error)
    } finally {
      globalThis.Response = OriginalResponse
      plant(OriginalResponse.prototype, 'headers', headersGetter)
      plant(AbortSignal.prototype, 'aborted', abortedGetter)
      Headers.prototype.append = append
      EventTarget.prototype.addEventListener = addEventListener
      EventTarget.prototype.removeEventListener = removeEventListener
    }

    expect(response).toBeInstanceOf(OriginalResponse)
    expect(response.headers.get('x-a')).toBe('1, 2')
    expect(abortedAtOnce).toMatchObject({ name: 'OrivonError', code: 'closed' })
  })
})
