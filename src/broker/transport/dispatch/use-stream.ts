// use.stream / use.next, split out of ./use.ts: a function that streams its result, held for the frame that opened it and read one item
// at a time when the page asks. The rules these enforce are in ../README.md section Design notes.

import { USE_LIMITS } from '../../../contracts/index.js'
import type { CodeGrantCaller, RoutedStream, UseAuthorization, UseCtx } from '../../use-contracts.js'
import { fail } from '../../errors.js'
import type { Broker } from '../../broker-contracts.js'
import type { UseCallParams, UseNextParams } from '../use-validation.js'
import type { PortTransport } from '../relay/port-transport.js'
import { pageCall } from './use.js'

/** How often a stream is checked for a page that has left. */
const STREAM_WATCH_MS = 5_000
/** What the page reads of a stream: the next item, or the final value with `done`. */
export interface StreamStep { readonly done: boolean, readonly value: unknown }

interface OpenStream {
  readonly stream: RoutedStream
  readonly authorization: UseAuthorization
  /** Ends the stream from the asker's side and drops it; safe to call again. */
  readonly end: () => void
  /** Forgets the stream once the page has read how it ended. */
  readonly drop: () => void
}

/** The streams each frame has open, by the origin derived for it and the id of the request that opened them. */
const open = new WeakMap<object, Map<string, OpenStream>>()
const keyOf = (origin: string, requestId: string): string => `${origin}\n${requestId}`

const denied = (): Error => fail('denied', 'this code is not granted to this caller')
const REUSED_ID = 'this request id is already open for this page'

/**
 * The kind of a `use.call` or `use.stream` request that names an id the frame still has open, or undefined for any other request. A
 * request waiting for its answer is in the transport's table of uses, and a stream that opened is in this file's table; the id is open
 * while either holds it, whichever kind holds it, because a `use.cancel` names an id and ends whatever it finds under it. Looked up by the
 * frame and the origin derived for it, so the ids of other frames are no concern of this one.
 */
export function reusedIdKind (transport: PortTransport | undefined, frame: object, origin: string, method: string, requestId: string): 'use.call' | 'use.stream' | undefined {
  if (method !== 'use.call' && method !== 'use.stream') return undefined
  const held = transport?.uses.holds(frame, origin, requestId) === true || open.get(frame)?.has(keyOf(origin, requestId)) === true
  return held ? method : undefined
}

/** What a refused request is told: the id is the page's own and is not echoed. */
export const reusedIdRefusal = (): Error => fail('invalid', REUSED_ID)

/**
 * Opens a stream for the page: the same checks and the same caller, depth and page as `use.call`, then the router's stream, which answers once
 * its provider has sent a first item. The stream is kept for `frame` under `requestId` until the page reads its end, cancels it, leaves, or
 * `USE_LIMITS.maxStreamMs` runs out, and holds a place among the calls in flight until then. A grant taken back aborts the router's signal with
 * a `denied` reason, which is how the router ends the stream `'denied'` and not `'closed'`.
 */
export async function openStream (
  broker: Broker,
  origin: string,
  requestId: string,
  params: UseCallParams,
  ctx: UseCtx | undefined,
  abandoned: AbortSignal,
  cancelled: AbortSignal | undefined,
  caller: CodeGrantCaller,
  frame: object | null,
  sender?: number
): Promise<undefined> {
  if (frame === null) throw fail('denied', 'no authenticated origin for this frame')
  const authorization = broker.use.authorize(origin, params.code, params.fn, params.args)
  const stop = new AbortController()
  const stopWith = (error: Error): void => { if (!stop.signal.aborted) stop.abort(error) }
  const revoked = (): void => { stopWith(denied()); authorization.release() }
  const withdrawn = (): void => { stopWith(fail('closed', 'the stream was withdrawn')) }
  const timedOut = (): void => { stopWith(fail('closed', 'the stream did not start in time')) }
  authorization.signal.addEventListener('abort', revoked, { once: true })
  cancelled?.addEventListener('abort', withdrawn, { once: true })
  abandoned.addEventListener('abort', timedOut, { once: true })
  const undo = (): void => {
    authorization.signal.removeEventListener('abort', revoked)
    cancelled?.removeEventListener('abort', withdrawn)
    abandoned.removeEventListener('abort', timedOut)
  }
  try {
    const router = ctx?.standards?.useRouter
    if (router === undefined) throw fail('unavailable', 'this browser holds no standards')
    if (router.stream === undefined) throw fail('unavailable', 'this browser carries no streams')
    let stream: RoutedStream
    try {
      stream = await router.stream(pageCall(authorization, params, caller, sender), stop.signal)
    } catch (error) {
      if (!authorization.stillGranted()) throw denied()
      // The router sees only that its asker left; a page that waited out its own budget is told that, and one that cancelled is told `closed`.
      if (abandoned.aborted && cancelled?.aborted !== true) throw fail('timeout', 'the stream did not start in time')
      throw error
    }
    if (!authorization.stillGranted()) {
      stream.cancel()
      throw denied()
    }
    const frames = open.get(frame) ?? new Map<string, OpenStream>()
    open.set(frame, frames)
    const key = keyOf(origin, requestId)
    // The front door refuses an id in use before the router is asked; this is the table's own guard, so a stream already held is never replaced.
    if (frames.has(key)) {
      stream.cancel()
      throw reusedIdRefusal()
    }
    const endAt = Date.now() + USE_LIMITS.maxStreamMs + STREAM_WATCH_MS
    let watch: ReturnType<typeof setInterval> | undefined
    const drop = (): void => {
      clearInterval(watch)
      undo()
      authorization.release()
      if (frames.get(key) === kept) frames.delete(key)
    }
    const kept: OpenStream = { stream, authorization, drop, end: () => { stream.cancel(); drop() } }
    watch = setInterval(() => { if (!caller.stillOn(origin) || Date.now() >= endAt) kept.end() }, STREAM_WATCH_MS)
    watch.unref()
    frames.set(key, kept)
    return undefined
  } catch (error) {
    undo()
    authorization.release()
    throw error
  }
}

/**
 * The next read of a stream the frame opened: an item, or the final value with `done`. A stream that is not there (it ended, was cancelled, was
 * cut off at its longest time or because its page left, or another frame or origin opened it) is `closed`, the same for all of them, so a page
 * learns nothing about a stream it did not open and never takes the end of one for a final value. A read that fails ends the stream, and so does
 * one that finds the grant gone, which is `denied` and delivers nothing.
 */
export async function nextOfStream (origin: string, params: UseNextParams, frame: object | null): Promise<StreamStep> {
  const held = frame === null ? undefined : open.get(frame)?.get(keyOf(origin, params.requestId))
  if (held === undefined) throw fail('closed', 'this stream is not open')
  let step: IteratorResult<unknown, unknown>
  try {
    step = await held.stream.next()
  } catch (error) {
    held.drop()
    throw error
  }
  if (!held.authorization.stillGranted()) {
    held.end()
    throw denied()
  }
  if (step.done === true) held.drop()
  return { done: step.done === true, value: step.value }
}

/** `use.cancel` of a stream the frame has open: the router is told, and the place is freed. Nothing for a stream that is not there. */
export function cancelOpenStream (origin: string, requestId: string, frame: object | null): void {
  if (frame !== null) open.get(frame)?.get(keyOf(origin, requestId))?.end()
}
