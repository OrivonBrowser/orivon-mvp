// The page's `orivon.fetch`: a real `Response` whose body streams from the browser's port, built in the main world over the closures
// the isolated world bridged (./fetch.ts). A `Response` crossing `contextBridge` would arrive as a dead copy with no body, and the port
// itself must never leave the isolated world, so the page's object is made here from plain data and proxied closures.
//
// `installFetchBuilder` is handed to `contextBridge.executeInMainWorld` and re-evaluated in the main world from its source text, so
// everything it needs is declared INSIDE its body: no free variables, no imports. It saves the platform's own `Response` and
// friends at that moment, before a page script has run, and leaves one function on `target` under Symbol.for('orivon.fetch'), which
// `installOrivon` takes from there in the same synchronous preload turn (./README.md's Design notes). The child host leaves the slot
// unread, so its `orivon.fetch` rejects `unavailable`; a Worker's never reaches this file, its own client rejects `unavailable` first.

import type { OrivonErrorCode } from '../../contracts/errors.js'
import type { MainWorldFetchBridge, MainWorldFetchPayload, OrivonLimits } from './main-world-bridges.js'
import type { CreditedReadable, CreditedReadHooks, CreditedReadPort } from './main-world-streams.js'

/** What `makeFetch` needs from `installOrivon`: its error construction, its rejection revival, the bridge's open and the stream builder. */
export interface FetchHelpers {
  toOrivonError: (code: OrivonErrorCode, options?: { message?: string, platformCode?: string }) => Error & { code: OrivonErrorCode, platformCode?: string }
  callRevived: <T>(promise: Promise<T>) => Promise<T>
  open: (payload: MainWorldFetchPayload, onAbandon?: (listener: () => void) => void) => Promise<MainWorldFetchBridge>
  creditedReadable: CreditedReadable
}

/** The page's `orivon.fetch`. It never throws: every failure is a rejection of the closed set of `OrivonError` codes. */
export type MakeFetch = (helpers: FetchHelpers, limits: OrivonLimits) => (input: unknown, init?: unknown) => Promise<unknown>

export function installFetchBuilder (target: object = typeof window === 'undefined' ? {} : window): void {
  const NativeResponse = Response
  const { apply: applyOwn, defineProperty: defineOwn, getOwnPropertyDescriptor: ownDescriptor, getPrototypeOf: getProtoOf, ownKeys: ownKeysOf, setPrototypeOf: setProtoOf } = Reflect
  const isArrayOwn = Array.isArray
  const charCodeAtOwn = String.prototype.charCodeAt
  // The accessors and methods the builder calls on the page's objects, saved so a page replacing a prototype later changes none of them.
  const responseHeaders = ownDescriptor(Response.prototype, 'headers')?.get as (() => Headers) | undefined
  const appendHeader = Headers.prototype.append
  const signalAborted = ownDescriptor(AbortSignal.prototype, 'aborted')?.get as (() => boolean) | undefined
  const { addEventListener: addListener, removeEventListener: removeListener } = EventTarget.prototype
  // What lets a body the page dropped unread be collected and its read given up (`linkBody`). Without them a body keeps its place until it ends.
  const weak = typeof WeakRef === 'function' && typeof FinalizationRegistry === 'function'
    ? {
        Ref: WeakRef,
        deref: WeakRef.prototype.deref as () => object | undefined,
        register: FinalizationRegistry.prototype.register,
        unregister: FinalizationRegistry.prototype.unregister,
        unread: new FinalizationRegistry<() => void>((giveUp) => { giveUp() })
      }
    : undefined

  function makeFetch ({ toOrivonError, callRevived, open, creditedReadable }: FetchHelpers, limits: OrivonLimits): (input: unknown, init?: unknown) => Promise<unknown> {
    /** An `OrivonError` of this code. Its options are made without a prototype, so a getter a page put on `Object.prototype` is not read for `platformCode`. */
    const refused = (code: OrivonErrorCode, message: string): Error => toOrivonError(code, { __proto__: null, message: `orivon.fetch: ${message}` } as { message: string })
    const invalid = (message: string): Error => refused('invalid', message)
    /** A descriptor is read through its prototype chain for any field it lacks, so every one read here has none. */
    function bare (d: PropertyDescriptor | undefined): PropertyDescriptor | undefined { if (d !== undefined) setProtoOf(d, null); return d }
    /** An own data property of `value`, read without a getter or the prototype chain; an accessor is a refusal, since dropping it would change what the call means. */
    function ownData (value: object, key: string): unknown {
      const descriptor = bare(ownDescriptor(value, key))
      if (descriptor === undefined) return undefined
      if (!('value' in descriptor)) throw invalid(`${key} must be a data property`)
      return descriptor.value
    }
    /** An own data property of the bridge's answer, or undefined: a field of data the isolated world sent, checked again by the caller. */
    function field (value: unknown, key: PropertyKey): unknown {
      return typeof value === 'object' && value !== null ? bare(ownDescriptor(value, key))?.value : undefined
    }
    function setField (to: object, key: string, value: unknown): void { defineOwn(to, key, { __proto__: null, value, writable: true, enumerable: true, configurable: true } as PropertyDescriptor) }
    /** A plain object: no prototype, or one that has none (`Object.prototype`, whichever realm made it). */
    function isPlain (value: object): boolean {
      const proto = getProtoOf(value)
      return proto === null || getProtoOf(proto) === null
    }
    /** The grammar the browser's `fetch.open` takes, so a call it would refuse is refused here: `bytes=first-last`, `bytes=first-` or `bytes=-suffix`, decimal, at most fifteen digits a number. */
    function isByteRange (value: unknown): value is string {
      const prefix = 'bytes='
      if (typeof value !== 'string' || value.length <= prefix.length || value.length > prefix.length + 31) return false
      const code = (index: number): number => applyOwn(charCodeAtOwn, value, [index]) as number
      for (let i = 0; i < prefix.length; i++) if (code(i) !== (applyOwn(charCodeAtOwn, prefix, [i]) as number)) return false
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
        const c = applyOwn(charCodeAtOwn, value, [i]) as number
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
      for (let i = 0, keys = ownKeysOf(init); i < keys.length; i++) if (keys[i] !== 'method' && keys[i] !== 'signal' && keys[i] !== 'headers') throw invalid('init has only method, signal and headers.range')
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
        for (let i = 0, keys = ownKeysOf(headers); i < keys.length; i++) if (keys[i] !== 'range') throw invalid('the only header a page may choose is range')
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
      for (let i = 0, count = isArrayOwn(list) ? field(list, 'length') as number : 0; i < count; i++) {
        const pair = field(list, i)
        const name = field(pair, 0)
        const value = field(pair, 1)
        if (typeof name !== 'string' || typeof value !== 'string') continue
        try { applyOwn(appendHeader, headers, [name, value]) } catch { /* a header the platform does not take */ }
      }
    }
    function closedError (when: string): Error { return refused('closed', `the read was aborted ${when}`) }

    /** Where a body's chunks, its end and a failure are delivered. Once the read's window is full the page's stream is its only strong holder. */
    interface Sink { data?: (chunk: Uint8Array) => void, end?: (code: OrivonErrorCode | undefined, platformCode?: string) => void, fail?: (error: Error) => void }
    /** How the isolated world's callbacks reach a `Sink`: strongly while the read wants more bytes, through a `WeakRef` alone once its window is full. */
    interface Cell { ref: WeakRef<Sink> | undefined, strong: Sink | undefined }
    interface Link { port: CreditedReadPort, sink: Sink, cell: Cell, release: () => void }
    function sinkOf (cell: Cell): Sink | undefined {
      return cell.strong ?? (cell.ref === undefined || weak === undefined ? undefined : applyOwn(weak.deref, cell.ref, []) as Sink | undefined)
    }
    /** The two callbacks the isolated world keeps. Made apart from `linkBody` so that what they close over is `cell` alone. */
    function forwardersOf (cell: Cell): { data: (chunk: Uint8Array) => void, end: (code: OrivonErrorCode | undefined, platformCode?: string) => void } {
      return {
        data: (chunk) => { sinkOf(cell)?.data?.(chunk) },
        end: (code, platformCode) => { sinkOf(cell)?.end?.(code, platformCode) }
      }
    }
    /** The abort listener of a body. It reaches the stream through `cell`, so a signal that outlives the body does not keep it. */
    function abortOf (cell: Cell, cancel: () => void): () => void {
      return () => { cancel(); sinkOf(cell)?.fail?.(closedError('while its body was read')) }
    }
    /**
     * The read half of a body as `creditedReadable` takes it. The isolated world keeps the callbacks it is handed while the port is open, so they reach the
     * stream through `cell`: strongly while the window has room, through a `WeakRef` alone once it is full. A stream the page drops then is collected and
     * the registry runs `giveUp`. DESIGN.md says why.
     */
    function linkBody (opened: MainWorldFetchBridge, windowBytes: number, giveUp: () => void): Link {
      const sink = { __proto__: null } as Sink
      const cell = { __proto__: null, ref: weak === undefined ? undefined : new weak.Ref(sink), strong: sink } as Cell
      const forward = forwardersOf(cell)
      // The bytes sent and not yet credited back, as the browser counts them: at the window it sends no more.
      let held = 0
      let over = false
      const port = {
        __proto__: null,
        onData: (listener: (chunk: Uint8Array) => void) => {
          sink.data = (chunk) => {
            held += chunk.byteLength
            if (weak !== undefined && held >= windowBytes) cell.strong = undefined
            listener(chunk)
          }
          opened.onData(forward.data)
        },
        onReadEnd: (listener: (code: OrivonErrorCode | undefined, platformCode?: string) => void) => { sink.end = listener; opened.onReadEnd(forward.end) },
        reportConsumed: (bytes: number) => {
          held -= bytes
          if (!over && held < windowBytes) cell.strong = sink
          opened.reportConsumed(bytes)
        }
      } as CreditedReadPort
      if (weak !== undefined) applyOwn(weak.register, weak.unread, [sink, giveUp, sink])
      return {
        port,
        sink,
        cell,
        release: () => {
          over = true
          if (weak === undefined) return
          cell.strong = undefined
          applyOwn(weak.unregister, weak.unread, [sink])
        }
      }
    }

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
            abortHook = abortOf(link.cell, cancel)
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
  if (!Reflect.defineProperty(target, Symbol.for('orivon.fetch'), { value: makeFetch, writable: false, configurable: true, enumerable: false })) {
    throw new Error('orivon: the fetch slot is taken')
  }
}
