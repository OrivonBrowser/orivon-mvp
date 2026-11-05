// The page's end of a Worker's orivon.* calls. A Worker has no window.orivon
// (contextBridge reaches documents only), so each call arrives here over a
// MessagePort and is made on the page's own orivon. The Worker is the app's
// own code: it reaches exactly what the page already could.
//
// A handle a call returns stays here, named by a number; the Worker calls
// its methods by that number. Its byte streams are transferred to the
// Worker whole. A stream whose chunks are themselves handles
// (TcpServer.connections) is pumped instead, one handle per chunk. A call
// marked `sync` is answered through sync-channel.ts instead of a message.

import { type WireError, toWireError } from './protocol.js'
import { ReplyWriter, encodeReply } from './sync-channel.js'

/** Streams whose chunks are handles, which structured clone cannot carry. */
const HANDLE_STREAMS = new Set(['connections'])

export type CallBody =
  | { readonly path: readonly string[], readonly args: readonly unknown[] }
  | { readonly handle: number, readonly method: string, readonly args: readonly unknown[] }
  /** What the page's promise on a handle came to (HandleDescriptor.awaited): one call that settles when it does. */
  | { readonly handle: number, readonly awaited: string }
  /**
   * child_process's spawnSync/execSync/execFileSync (SPAWN_SYNC,
   * sync-channel.ts): not an orivon.* call, so it carries its own opaque
   * payload rather than a `path` -- worker/ must never import
   * child-process/ (which already imports worker/, and the reverse would
   * cycle), so child-process/spawn-sync.ts casts both ends of this.
   * Always answered through the sync reply channel: the point of the call
   * is a Worker blocked on its grandchild, never a postMessage.
   */
  | { readonly spawnSync: unknown }

/** `abandonable`: the Worker's call carried an AbortSignal, which cannot cross the port; a later `{ abandon: id }` stands for its abort (ADR-0071). */
export type CallRequest = CallBody & { readonly id: number, readonly sync?: true, readonly abandonable?: true }

/** Everything call() dispatches through target() -- CallRequest minus the spawnSync variant, which call() answers through runSpawnSync instead, and the awaited one, which it answers from `awaiting`. */
type OrivonCallRequest = Exclude<CallRequest, { readonly spawnSync: unknown } | { readonly awaited: string }>

/**
 * child_process's spawnSync/execSync/execFileSync, served where a Worker's
 * orivon.* already is (child-process/spawn.ts's launch()). Payload and
 * result are opaque -- see CallBody's own spawnSync doc comment.
 * `registerChild`, called synchronously once the grandchild itself exists,
 * hands this server a way to kill it -- a Worker killed (or a page tab
 * closed) while blocked in spawnSync must not leave its own grandchild
 * running forever on the serving side (dispose()'s own doc comment).
 */
export type RunSpawnSync = (payload: unknown, registerChild: (kill: () => void) => void) => Promise<unknown>

export type Request =
  | CallRequest
  | { readonly pull: number }
  | { readonly cancel: number }
  | { readonly abandon: number }
  | { readonly syncBuffer: SharedArrayBuffer }
  | { readonly syncMore: true }

export interface HandleDescriptor {
  readonly __orivonHandle: number
  readonly methods: readonly string[]
  readonly data: Readonly<Record<string, unknown>>
  /** Property name to pumped-stream number. */
  readonly pumped: Readonly<Record<string, number>>
  /** A code handle (`orivon.use`'s): it never closes and has no `closed`, and the Worker builds it frozen with no prototype. */
  readonly code?: true
  /** Names of the handle's Promise-valued properties (a payment's `done`): not in `data`, each rebuilt in the Worker as one call that settles when the page's promise does. */
  readonly awaited?: readonly string[]
}

export type ServerMessage =
  | { readonly id: number, readonly ok: true, readonly value: unknown }
  | { readonly id: number, readonly ok: false, readonly error: WireError & { readonly platformCode?: string } }
  | { readonly closed: number, readonly error?: WireError & { readonly platformCode?: string } }
  | { readonly stream: number, readonly chunk?: unknown, readonly done?: true, readonly error?: WireError & { readonly platformCode?: string } }

interface LiveHandle {
  readonly handle: Record<string, unknown>
  /** A code handle: nothing to close; it lasts as long as the port. */
  readonly code?: true
}

export interface OrivonServer {
  /** Closes every handle the Worker still holds: a Worker that ends leaves nothing open in the broker. */
  dispose (): Promise<void>
}

function isHandle (value: unknown): value is Record<string, unknown> & { close: () => Promise<void> } {
  return typeof value === 'object' && value !== null &&
    typeof (value as { id?: unknown }).id === 'string' && typeof (value as { close?: unknown }).close === 'function'
}

/** What `orivon.use` hands out: frozen, no prototype, a string `code` and functions, nothing else (no getter, no symbol). */
function isCodeHandle (value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Object.getPrototypeOf(value) !== null || !Object.isFrozen(value)) return false
  let named = false
  for (const key of Reflect.ownKeys(value)) {
    const member = Object.getOwnPropertyDescriptor(value, key)?.value as unknown
    if (key === 'code') named = typeof member === 'string'
    else if (typeof key !== 'string' || typeof member !== 'function') return false
  }
  return named
}

/** What a code handle's function that streams its result gives: frozen, no prototype, `cancel`, and an async iterator a Worker's port cannot carry. */
function isCodeStream (value: unknown): value is { cancel: () => void } {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === null && Object.isFrozen(value) &&
    typeof (value as { cancel?: unknown }).cancel === 'function' && typeof (value as Record<symbol, unknown>)[Symbol.asyncIterator] === 'function'
}

/** The names a code handle's functions go by, in a fixed order. */
function codeHandleMethods (handle: Record<string, unknown>): string[] {
  return Object.keys(handle).filter((name) => name !== 'code').sort()
}

function isStream (value: unknown): value is ReadableStream | WritableStream {
  return value instanceof ReadableStream || value instanceof WritableStream
}

/** Own and inherited property names, since a handle may be a class instance. */
function propertyNames (value: object): string[] {
  const names = new Set<string>()
  for (let object: object | null = value; object !== null && object !== Object.prototype; object = Object.getPrototypeOf(object)) {
    for (const name of Object.getOwnPropertyNames(object)) if (name !== 'constructor') names.add(name)
  }
  return [...names]
}

function wireErrorOf (error: unknown): WireError & { platformCode?: string } {
  const platformCode = (error as { platformCode?: unknown } | null)?.platformCode
  return { ...toWireError(error), ...(typeof platformCode === 'string' ? { platformCode } : {}) }
}

/**
 * What a Worker sees when its reply could not be written at all: fixed and
 * short, never the failed write's own error text, which may be exactly what
 * made it too large to write in the first place. `'limit'`, not
 * `'unavailable'`: errors.ts documents `'unavailable'` as a call the SAME
 * grant may still succeed on later, but a reply this large crosses
 * ReplyWriter's fixed MAX_REPLY_LENGTH header on every retry, not just this one.
 */
const FALLBACK_REPLY_ERROR: WireError = { name: 'OrivonShimError', message: 'the reply to this call was too large to deliver', code: 'limit' }

function notSynchronous (): Error {
  return Object.assign(new Error('a stream, a code handle or a handle holding a promise cannot be returned by a synchronous call'), { name: 'OrivonShimError', reason: 'not-applicable' })
}

function isPlainData (value: unknown): boolean {
  return typeof value !== 'object' || value === null || ArrayBuffer.isView(value) || value instanceof ArrayBuffer
}

/** Whether a synchronous reply can carry `value`: no stream, no promise (which would arrive as `{}`), and no handle whose streams are pumped. */
function crossesSynchronously (value: unknown): boolean {
  if (isStream(value) || isCodeHandle(value) || value instanceof Promise) return false
  if (isHandle(value)) {
    return propertyNames(value).every((name) => !HANDLE_STREAMS.has(name) &&
      (name === 'closed' || typeof value[name] === 'function' || crossesSynchronously(value[name])))
  }
  if (Array.isArray(value)) return value.every(crossesSynchronously)
  return isPlainData(value) || Object.values(value as object).every(crossesSynchronously)
}

/** Closes what a refused synchronous reply would have carried, so the page keeps nothing open for it. */
function release (value: unknown): void {
  if (value instanceof ReadableStream) void value.cancel().catch(() => {})
  else if (value instanceof WritableStream) void value.abort().catch(() => {})
  else if (isCodeHandle(value)) return
  else if (isHandle(value)) void value.close().catch(() => {})
  else if (Array.isArray(value)) value.forEach(release)
  else if (!isPlainData(value)) Object.values(value as object).forEach(release)
}

/** A Worker's reply channel; one the page cannot write into is ignored, and that Worker's synchronous calls go unanswered. */
function channelOf (buffer: unknown): ReplyWriter | undefined {
  try {
    return new ReplyWriter(buffer)
  } catch {
    return undefined
  }
}

export function serveOrivon (port: MessagePort, orivon: object, runSpawnSync?: RunSpawnSync): OrivonServer {
  const handles = new Map<number, LiveHandle>()
  /** The number a code handle was given, by its code and function names: a handle's functions only ask the page for that code's function, so one stands for every later handle that looks the same, and a Worker that asks again and again adds nothing. */
  const codeHandles = new Map<string, number>()
  /** The promises on handles this server described, by handle number and property name: all a Worker's `awaited` call can reach, each served once. Kept apart from `handles` so a handle that closes before the Worker's call arrives still answers it. */
  const awaiting = new Map<number, Map<string, Promise<unknown>>>()
  const readers = new Map<number, ReadableStreamDefaultReader<unknown>>()
  /** Every spawnSync grandchild currently running on this server's behalf -- killed by dispose(), never otherwise (each entry removes itself once its own call finishes, win or lose). */
  const liveSpawnSync = new Set<() => void>()
  /** The calls a Worker may still abandon, by call id. */
  const abandoning = new Map<number, AbortController>()
  let replies: ReplyWriter | undefined
  let nextId = 1
  let disposed = false

  const post = (message: ServerMessage, transfer: Transferable[] = []): void => { port.postMessage(message, transfer) }

  const encode = (value: unknown, transfer: Transferable[]): unknown => {
    if (isStream(value)) { transfer.push(value as unknown as Transferable); return value }
    if (isCodeHandle(value)) return describeCode(value)
    if (isHandle(value)) return describe(value, transfer)
    if (Array.isArray(value)) return value.map((item) => encode(item, transfer))
    if (isPlainData(value)) return value
    return Object.fromEntries(Object.entries(value as object).map(([key, item]) => [key, encode(item, transfer)]))
  }

  const describe = (handle: Record<string, unknown>, transfer: Transferable[]): HandleDescriptor => {
    const id = nextId++
    handles.set(id, { handle })
    const methods: string[] = []
    const data: Record<string, unknown> = {}
    const pumped: Record<string, number> = {}
    const promises = new Map<string, Promise<unknown>>()
    for (const name of propertyNames(handle)) {
      if (name === 'closed') continue
      const value = handle[name]
      if (typeof value === 'function') methods.push(name)
      else if (value instanceof Promise) promises.set(name, value)
      else if (value instanceof ReadableStream && HANDLE_STREAMS.has(name)) pumped[name] = pump(value)
      else data[name] = encode(value, transfer)
    }
    if (promises.size > 0) awaiting.set(id, promises)
    const closed = handle.closed as Promise<void> | undefined
    void closed?.then(
      () => { handles.delete(id); post({ closed: id }) },
      (error: unknown) => { handles.delete(id); post({ closed: id, error: wireErrorOf(error) }) }
    )
    return { __orivonHandle: id, methods, data, pumped, ...(promises.size === 0 ? {} : { awaited: [...promises.keys()] }) }
  }

  const describeCode = (handle: Record<string, unknown>): HandleDescriptor => {
    const methods = codeHandleMethods(handle)
    const key = `${handle.code as string}\n${methods.join(',')}`
    let id = codeHandles.get(key)
    if (id === undefined) {
      id = nextId++
      codeHandles.set(key, id)
      handles.set(id, { handle, code: true })
    }
    return { __orivonHandle: id, methods, data: { code: handle.code }, pumped: {}, code: true }
  }

  const pump = (stream: ReadableStream<unknown>): number => {
    const id = nextId++
    readers.set(id, stream.getReader())
    return id
  }

  const pull = async (id: number): Promise<void> => {
    const reader = readers.get(id)
    if (reader === undefined) return
    try {
      const { done, value } = await reader.read()
      if (done) { readers.delete(id); post({ stream: id, done: true }); return }
      const transfer: Transferable[] = []
      post({ stream: id, chunk: encode(value, transfer) }, transfer)
    } catch (error) {
      readers.delete(id)
      post({ stream: id, error: wireErrorOf(error) })
    }
  }

  /** What a Worker's `awaited` call waits on: a promise recorded when its handle was described, taken once, and nothing it merely names. */
  const awaitedOf = (handle: number, name: string): Promise<unknown> => {
    const promises = typeof handle === 'number' ? awaiting.get(handle) : undefined
    const promise = promises?.get(name)
    if (promises === undefined || promise === undefined) throw Object.assign(new Error(`handle ${String(handle)} has no awaited value ${String(name)}`), { name: 'OrivonError', code: 'closed' })
    promises.delete(name)
    if (promises.size === 0) awaiting.delete(handle)
    return promise
  }

  const target = (request: OrivonCallRequest): { fn: unknown, self: unknown } => {
    if ('handle' in request) {
      const live = handles.get(request.handle)
      if (live === undefined) throw Object.assign(new Error('handle is closed'), { name: 'OrivonError', code: 'closed' })
      return { fn: live.handle[request.method], self: live.handle }
    }
    let self: unknown = orivon
    let fn: unknown = orivon
    for (const key of request.path) {
      self = fn
      fn = typeof fn === 'object' && fn !== null && Object.hasOwn(fn, key) ? (fn as Record<string, unknown>)[key] : undefined
    }
    return { fn, self }
  }

  /**
   * A synchronous reply that fails to encode becomes an error reply, never
   * silence: the Worker is waiting on it. `onEncodeFailure`, when given,
   * runs before that substitution -- the only place a SUCCESSFUL reply's own
   * encode failure (a BigInt property, say: crossesSynchronously accepts it,
   * encodeReply's JSON.stringify does not) is ever visible, since this
   * function recovers from it internally and the bytes it returns instead
   * normally reach `replies.send` and succeed.
   */
  const encodeSync = (reply: ServerMessage, onEncodeFailure?: () => void): Uint8Array => {
    try {
      return encodeReply(reply)
    } catch (error) {
      onEncodeFailure?.()
      return encodeReply({ id: 'id' in reply ? reply.id : 0, ok: false, error: wireErrorOf(error) })
    }
  }

  const call = async (request: CallRequest): Promise<void> => {
    const sync = request.sync === true
    const transfer: Transferable[] = []
    let reply: ServerMessage
    // What a SUCCESSFUL reply's `value` encodes, kept so a refused reply can release it --
    // encode() has already run by then (describe() registers a handle the moment it is seen,
    // never when the Worker actually receives its number), so this is the only reference left.
    let carried: unknown
    try {
      let value: unknown
      if ('spawnSync' in request) {
        if (runSpawnSync === undefined) throw new Error('orivon has no method child_process.spawnSync')
        let kill: (() => void) | undefined
        try {
          value = await runSpawnSync(request.spawnSync, (childKill) => { kill = childKill; liveSpawnSync.add(childKill) })
        } finally {
          if (kill !== undefined) liveSpawnSync.delete(kill)
        }
      } else if ('awaited' in request) {
        if (sync) throw notSynchronous()
        value = await awaitedOf(request.handle, request.awaited)
      } else {
        const { fn, self } = target(request)
        if (typeof fn !== 'function') throw new TypeError(`orivon has no method ${'path' in request ? request.path.join('.') : request.method}`)
        const args = [...request.args]
        if (request.abandonable === true && 'path' in request && request.path[0] === 'net' && (request.path[1] === 'connect' || request.path[1] === 'connectSecure') &&
          typeof args[0] === 'object' && args[0] !== null) {
          const controller = new AbortController()
          abandoning.set(request.id, controller)
          args[0] = { ...args[0], signal: controller.signal }
        }
        try {
          value = await (fn as (...args: unknown[]) => unknown).apply(self, args)
        } finally {
          abandoning.delete(request.id)
        }
      }
      // A Worker's port carries no async iterator: the stream is ended at once, so the page that answers it is not left waiting for reads.
      if (isCodeStream(value)) {
        value.cancel()
        throw Object.assign(new Error('a function of a code that streams its result cannot be called from a Worker'), { name: 'OrivonError', code: 'unavailable' })
      }
      // dispose() ran while this call was still pending: no Worker is left to receive what it returned, so a handle
      // is closed here rather than kept open in the broker for nobody.
      if (disposed) {
        release(value)
        if (!sync) return
        throw new Error('the Worker that asked has gone')
      }
      if (sync && !crossesSynchronously(value)) {
        release(value)
        throw notSynchronous()
      }
      carried = value
      reply = { id: request.id, ok: true, value: encode(value, transfer) }
    } catch (error) {
      reply = { id: request.id, ok: false, error: wireErrorOf(error) }
    }
    if (sync) {
      // Released at most once, and only for a SUCCESSFUL reply: whichever of encodeSync's own
      // catch (an encode failure of this reply, invisible to everything below it) or the send
      // catch just below (a write ReplyWriter refused) finds this reply cannot reach the Worker
      // as built releases what it carried, the same way notSynchronous's own refusal already
      // does for a value that never got this far -- the Worker never receives the handle
      // numbers this reply's encode() already registered, so nothing else will ever close them.
      let released = false
      const releaseCarriedOnce = (): void => {
        if (reply.ok && !released) { released = true; release(carried) }
      }
      try {
        replies?.send(encodeSync(reply, releaseCarriedOnce))
      } catch {
        // The writer refused this reply (too large for the length header, most often): a fixed,
        // short fallback replaces it -- never one built from the refusal's own error, which may
        // be exactly as large as what was refused.
        releaseCarriedOnce()
        try {
          replies?.send(encodeSync({ id: request.id, ok: false, error: FALLBACK_REPLY_ERROR }))
        } catch (error) {
          // ReplyWriter exposes no way to release a waiting Worker without writing it a reply,
          // so if even this cannot be written, the Worker stays blocked in Atomics.wait -- this
          // is the last thing that can be done.
          console.error('[orivon] a synchronous reply could not be delivered to its Worker:', error)
        }
      }
    } else post(reply, transfer)
  }

  port.onmessage = (event: MessageEvent<Request>) => {
    const request = event.data
    if ('pull' in request) void pull(request.pull)
    else if ('cancel' in request) { void readers.get(request.cancel)?.cancel(); readers.delete(request.cancel) }
    else if ('abandon' in request) abandoning.get(request.abandon)?.abort()
    else if ('syncBuffer' in request) replies = channelOf(request.syncBuffer)
    else if ('syncMore' in request) replies?.more()
    else void call(request)
  }

  return {
    dispose: async () => {
      disposed = true
      port.onmessage = null
      port.close()
      for (const reader of readers.values()) void reader.cancel().catch(() => {})
      readers.clear()
      // A spawnSync grandchild does not belong to any handle above (its own
      // ChildProcess is never exposed to the Worker that asked -- only the
      // wire result is): without this, a Worker killed mid-spawnSync leaves
      // it running forever on this side (finding 20).
      for (const controller of abandoning.values()) controller.abort()
      for (const kill of liveSpawnSync) kill()
      liveSpawnSync.clear()
      const open = [...handles.values()].filter((live) => live.code !== true)
      handles.clear()
      codeHandles.clear()
      awaiting.clear()
      await Promise.allSettled(open.map(async ({ handle }) => { await (handle.close as () => Promise<void>)() }))
    }
  }
}
