// The page's `orivon.fetch`: a real `Response` whose body streams from the browser's port, built in the main world over the closures
// the isolated world bridged (./fetch.ts). A `Response` crossing `contextBridge` would arrive as a dead copy with no body, and the port
// itself must never leave the isolated world, so the page's object is made here from plain data and proxied closures.
//
// SERIALISED into the main world: it takes what it needs from the shared slot (./main-world-errors.ts makes it), and saves the
// platform's own `Response` and friends as it is installed, before a page script has run. The child host does not install it, so its
// `orivon.fetch` rejects `unavailable`; a Worker's never reaches this file, its own client rejects `unavailable` first.

import type { OrivonErrorCode } from '../../contracts/errors.js'
import type { CreditedReadHooks, MainWorldBridge, MainWorldFetchBridge, MainWorldFetchPayload, OrivonLimits, SurfaceBuilders } from './main-world-bridges.js'

export function installSurfaceFetch (
  limits: OrivonLimits,
  target: object = typeof window === 'undefined' ? {} : window
): void {
  'strict in the page'
  const builders = (target as Record<symbol, SurfaceBuilders>)[Symbol.for('orivon.surface-builders')] as SurfaceBuilders
  const { toOrivonError, callRevived, creditedReadable, linkBody, abortOf } = builders
  const { ownProperty, field, setField, isArray, charCodeAt, ownKeys } = builders.values
  const NativeResponse = Response
  const { apply: applyOwn, defineProperty: defineOwn, getOwnPropertyDescriptor: ownDescriptor, getPrototypeOf: getProtoOf } = Reflect
  // The accessors and methods the builder calls on the page's objects, saved so a page replacing a prototype later changes none of them.
  const responseHeaders = ownDescriptor(Response.prototype, 'headers')?.get as (() => Headers) | undefined
  const appendHeader = Headers.prototype.append
  const signalAborted = ownDescriptor(AbortSignal.prototype, 'aborted')?.get as (() => boolean) | undefined
  const { addEventListener: addListener, removeEventListener: removeListener } = EventTarget.prototype

  /** The page's `orivon.fetch` over the bridge's `open`. It never throws: every failure is a rejection of the closed set of `OrivonError` codes. */
  function makeFetch (open: MainWorldBridge['fetchOpen']): (input: unknown, init?: unknown) => Promise<unknown> {
    /** An `OrivonError` of this code. Its options are made without a prototype, so a getter a page put on `Object.prototype` is not read for `platformCode`. */
    const refused = (code: OrivonErrorCode, message: string): Error => toOrivonError(code, { __proto__: null, message: `orivon.fetch: ${message}` } as { message: string })
    const invalid = (message: string): Error => refused('invalid', message)
    /** An own data property of `value`, read without a getter or the prototype chain; an accessor is a refusal, since dropping it would change what the call means. */
    function ownData (value: object, key: string): unknown {
      const descriptor = ownProperty(value, key)
      if (descriptor === undefined) return undefined
      if (!('value' in descriptor)) throw invalid(`${key} must be a data property`)
      return descriptor.value
    }
    /** A plain object: no prototype, or one that has none (`Object.prototype`, whichever realm made it). */
    function isPlain (value: object): boolean {
      const proto = getProtoOf(value)
      return proto === null || getProtoOf(proto) === null
    }
    /** The grammar the browser's `fetch.open` takes, so a call it would refuse is refused here: `bytes=first-last`, `bytes=first-` or `bytes=-suffix`, decimal, at most fifteen digits a number. */
    function isByteRange (value: unknown): value is string {
      const prefix = 'bytes='
      if (typeof value !== 'string' || value.length <= prefix.length || value.length > prefix.length + 31) return false
      const code = (index: number): number => charCodeAt(value, index)
      for (let i = 0; i < prefix.length; i++) if (code(i) !== charCodeAt(prefix, i)) return false
      let dash = -1
      for (let i = prefix.length; i < value.length; i++) {
        const c = code(i)
        if (c === 45) {
          if (dash !== -1) return false
          dash = i
        } else if (c < 48 || c > 57) return false
      }
      if (dash === -1) return false
      const firstDigits = dash - prefix.length
      const lastDigits = value.length - dash - 1
      return firstDigits <= 15 && lastDigits <= 15 && firstDigits + lastDigits > 0
    }
    /** What an HTTP reason phrase may hold: tab, space, visible ASCII and the latin-1 range. A server's other text becomes an empty one. */
    function reasonPhrase (value: unknown): string {
      if (typeof value !== 'string') return ''
      for (let i = 0; i < value.length; i++) {
        const c = charCodeAt(value, i)
        if (c !== 9 && !(c >= 32 && c <= 126) && !(c >= 128 && c <= 255)) return ''
      }
      return value
    }
    interface Options { method?: string, range?: string, signal?: unknown }
    /** `init` from own data properties only: `method`, `signal` and `headers.range`. Anything else is refused, so a later option cannot mean something new to a page that already passes it. */
    function readInit (init: unknown): Options {
      const options = { __proto__: null } as Options
      if (init === undefined || init === null) return options
      if (typeof init !== 'object') throw invalid('init must be an object')
      for (let i = 0, keys = ownKeys(init); i < keys.length; i++) if (keys[i] !== 'method' && keys[i] !== 'signal' && keys[i] !== 'headers') throw invalid('init has only method, signal and headers.range')
      const method = ownData(init, 'method')
      if (method !== undefined) {
        if (method !== 'GET' && method !== 'HEAD') throw invalid("method must be 'GET' or 'HEAD'")
        setField(options, 'method', method)
      }
      const signal = ownData(init, 'signal')
      if (signal !== undefined) {
        // The saved `aborted` getter is the brand check: it refuses anything that is not an AbortSignal, a Proxy of one included.
        try { applyOwn(signalAborted as () => boolean, signal, []) } catch { throw invalid('signal must be an AbortSignal') }
        setField(options, 'signal', signal)
      }
      const headers = ownData(init, 'headers')
      if (headers !== undefined) {
        if (typeof headers !== 'object' || headers === null || !isPlain(headers)) throw invalid('headers must be a plain object holding range only')
        for (let i = 0, keys = ownKeys(headers); i < keys.length; i++) if (keys[i] !== 'range') throw invalid('the only header a page may choose is range')
        const range = ownData(headers, 'range')
        if (range !== undefined) {
          if (!isByteRange(range)) throw invalid("range must be one byte range such as 'bytes=0-99'")
          setField(options, 'range', range)
        }
      }
      return options
    }
    /** The head's status line as the `Response` constructor takes it, from the answer's own fields. */
    function responseInit (head: unknown): { status: number, statusText: string } {
      const status = field(head, 'status')
      if (typeof status !== 'number' || !(status >= 200 && status <= 599) || status % 1 !== 0) throw refused('internal', 'the browser answered with a status no response has')
      return { __proto__: null, status, statusText: reasonPhrase(field(head, 'statusText')) } as { status: number, statusText: string }
    }
    /** Adds the answer's headers, in order and repeats included, to the response's own `Headers`; one the platform refuses is left out. */
    function addHeaders (response: Response, list: unknown): void {
      const headers = applyOwn(responseHeaders as () => Headers, response, [])
      for (let i = 0, count = isArray(list) ? field(list, 'length') as number : 0; i < count; i++) {
        const pair = field(list, i)
        const name = field(pair, 0)
        const value = field(pair, 1)
        if (typeof name !== 'string' || typeof value !== 'string') continue
        try { applyOwn(appendHeader, headers, [name, value]) } catch { /* a header the platform does not take */ }
      }
    }
    function closedError (when: string): Error { return refused('closed', `the read was aborted ${when}`) }
    // Made here and not at the read: a signal keeps it, and a closure of the read's own would keep the body with it.
    const abortedInBody = (): Error => closedError('while its body was read')

    return async function orivonFetch (input: unknown, init?: unknown): Promise<unknown> {
      if (typeof input !== 'string' || input.length > 2048) throw invalid('the address must be a string of at most 2048 characters')
      const options = readInit(init)
      const signal = options.signal as AbortSignal | undefined
      const aborted = (): boolean => signal !== undefined && applyOwn(signalAborted as () => boolean, signal, []) === true
      if (aborted()) throw closedError('before it began')

      const payload = { __proto__: null } as object
      setField(payload, 'input', input)
      if (options.method !== undefined) setField(payload, 'method', options.method)
      if (options.range !== undefined) setField(payload, 'range', options.range)

      // Before the head, the abort is a cancel of the pending open (the isolated world sends it); the broker answers the call `closed`.
      let hook: (() => void) | undefined
      const onAbandon = signal === undefined
        ? undefined
        : (listener: () => void): void => { hook = () => { listener() }; applyOwn(addListener, signal, ['abort', hook, { __proto__: null, once: true }]) }
      let opened: MainWorldFetchBridge
      try {
        opened = await callRevived(open(payload as MainWorldFetchPayload, onAbandon))
      } finally {
        if (signal !== undefined && hook !== undefined) applyOwn(removeListener, signal, ['abort', hook, { __proto__: null }])
      }
      const head = field(opened, 'head')
      const cancel = (): void => { try { opened.cancel() } catch { /* a cancel never fails the call */ } }
      // An abort that came after the answer left the isolated world but before this turn: the page has no head yet, so the call is closed.
      if (aborted()) { cancel(); throw closedError('before the head arrived') }

      let body: ReadableStream<Uint8Array> | null = null
      let abortHook: (() => void) | undefined
      const detach = (): void => {
        if (signal !== undefined && abortHook !== undefined) applyOwn(removeListener, signal, ['abort', abortHook, { __proto__: null }])
      }
      // What the registry runs for a body collected unread. The registry holds it, so what it closes over may reach the stream only through `cell`.
      const giveUp = (): void => { cancel(); detach() }
      let release: (() => void) | undefined
      try {
        const statusLine = responseInit(head)
        if (field(head, 'hasBody') === true) {
          const link = linkBody(opened, limits.readWindowBytes, giveUp)
          release = link.release
          const read = creditedReadable(link.port, limits, { __proto__: null, onCancel: cancel, onSettled: () => { detach(); link.release() } } as CreditedReadHooks)
          link.sink.fail = read.fail
          body = read.readable
          // After the head, the abort cancels the body and errors the page's stream with the same `closed`.
          if (signal !== undefined) {
            abortHook = abortOf(link.cell, cancel, abortedInBody)
            applyOwn(addListener, signal, ['abort', abortHook, { __proto__: null, once: true }])
          }
        }
        const response = new NativeResponse(body, statusLine)
        addHeaders(response, field(head, 'headers'))
        for (let i = 0, keys = ['url', 'redirected', 'checked']; i < keys.length; i++) {
          const key = keys[i] as string
          const value = field(head, key)
          if (typeof value !== (key === 'url' ? 'string' : 'boolean')) throw refused('internal', `the browser answered without ${key}`)
          defineOwn(response, key, { __proto__: null, value, enumerable: true, writable: false, configurable: false } as PropertyDescriptor)
        }
        return response
      } catch (error) {
        detach()
        cancel()
        release?.()
        // What was thrown here is ours (an `OrivonError` carries a string `code`), or the platform's, which is no business of the page's.
        throw typeof field(error, 'code') === 'string' ? error : refused('internal', 'the response could not be built')
      }
    }
  }

  builders.makeFetch = makeFetch
}
