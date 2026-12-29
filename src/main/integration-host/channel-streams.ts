// The streams a host's channel carries, in both directions, read one item at a time. `createInboundStream` is what the router reads
// when the integration answered a call with an async iterable; `createOutboundStreams` holds the streams the integration opened with
// `call-code`, which it reads with `pull`. Neither side is sent an item it has not asked for, so a slow reader makes nothing pile up.
import { answeredByRow } from '../standards/error-marks.js'
import { fail, isOrivonErrorLike } from '../../broker/errors.js'
import { measureClonedBytes } from '../../broker/transport/use-validation.js'
import type { RoutedStream, UseAuthorization, UseCall, UseRouter } from '../../broker/use-contracts.js'
import { BUDGET_REASON, USE_LIMITS } from '../../contracts/index.js'
import type { OrivonErrorCode } from '../../contracts/index.js'
import { declined, limited, unsentWrite } from '../../integrations/condition-report.js'
import { budgetReasonOf } from '../../integrations/host-protocol.js'
import type { FromIntegration, ToIntegration } from '../../integrations/host-protocol.js'

/** The stream a call of the integration answered with: each value is an item and the value it returns is the final value. */
export type ChannelStream = AsyncIterable<unknown, unknown, undefined>

type Step = Extract<FromIntegration, { type: 'step' }>
type Read = IteratorResult<unknown, unknown>

const codeOf = (error: unknown): OrivonErrorCode => isOrivonErrorLike(error) ? error.code : 'unavailable'

/** A failure as the document is told it: the error's code, and the budget reason when it is a `limit` that is a spent daily budget (`budgetReasonOf`). */
export const failureOf = (error: unknown): { readonly ok: false, readonly code: OrivonErrorCode, readonly platformCode?: typeof BUDGET_REASON } => {
  const code = codeOf(error)
  return { ok: false, code, ...budgetReasonOf(code, isOrivonErrorLike(error) ? error.platformCode : undefined) }
}

/** The error a call ends with when the integration's document reported a failure: its code, for a function that declined on purpose (`orivonIntegration.refusal`) the error the provider ends the router's walk with, and for a write that sent and kept nothing (`orivonIntegration.unsent`) the error the provider answers `unavailable`. */
export const failedWith = (message: { readonly code: OrivonErrorCode, readonly refused?: true, readonly limited?: true, readonly unsent?: true }): Error =>
  answeredByRow(message.refused === true ? declined(fail('invalid', 'the integration declined the call')) : message.limited === true ? limited(fail('limit', 'the integration reached a limit')) : message.unsent === true ? unsentWrite(fail('unavailable', 'the integration sent and kept nothing')) : fail(message.code, 'the integration reported a failure'))

export interface InboundStreamOptions {
  /** The id of the call the integration answered. */
  readonly id: number
  /** Posts to the host; false when it could not be posted. */
  readonly send: (message: ToIntegration) => boolean
  /** Ends the call's bookkeeping: its place among those in flight, and the calls made inside it. Safe to call again. */
  readonly release: () => void
  readonly strike: (reason: string) => void
}

export interface InboundStream {
  readonly stream: ChannelStream
  /** A `step` the host sent: it settles the read in progress. */
  step (message: Step): void
  /** The stream is over without the host's say (the asker left, the deadline passed, the host is gone): the read in progress fails with `error`. */
  fail (error: unknown): void
}

/** One read at a time: a `pull` goes to the host when the router asks for the next item, and the host's `step` is the answer. */
export function createInboundStream ({ id, send, release, strike }: InboundStreamOptions): InboundStream {
  let reading: { readonly resolve: (read: Read) => void, readonly reject: (error: unknown) => void } | undefined
  let over = false
  /** The error that ended the stream while no read was waiting: the next read is told. */
  let unreported: { readonly error: unknown } | undefined

  function end (): void {
    over = true
    release()
  }

  function step (message: Step): void {
    const reader = reading
    reading = undefined
    if (reader === undefined) {
      strike('a step nobody asked for')
      return
    }
    if (!message.ok) {
      end()
      reader.reject(failedWith(message))
      return
    }
    if (measureClonedBytes(message.value, USE_LIMITS.streamTotalBytes) === null) {
      strike('a step that is not plain data within the size a stream may carry')
      send({ type: 'cancel', id })
      end()
      reader.reject(fail('unavailable', 'the step was not data the browser accepts'))
      return
    }
    if (message.done) end()
    reader.resolve({ done: message.done, value: message.value })
  }

  function failWith (error: unknown): void {
    if (over) return
    const reader = reading
    reading = undefined
    end()
    if (reader === undefined) unreported = { error }
    else reader.reject(error)
  }

  const iterator: AsyncIterator<unknown, unknown, undefined> = {
    next: async () => await new Promise<Read>((resolve, reject) => {
      if (over) {
        const told = unreported
        unreported = undefined
        if (told !== undefined) reject(told.error)
        else resolve({ done: true, value: undefined })
        return
      }
      if (reading !== undefined) {
        reject(fail('invalid', 'a stream is read one item at a time'))
        return
      }
      reading = { resolve, reject }
      if (!send({ type: 'pull', id })) failWith(fail('unavailable', 'the read could not be posted to the host'))
    }),
    return: async () => {
      if (!over) {
        send({ type: 'cancel', id })
        failWith(fail('closed', 'the stream was ended'))
      }
      unreported = undefined
      return { done: true, value: undefined }
    }
  }
  return { stream: { [Symbol.asyncIterator]: () => iterator }, step, fail: failWith }
}

/** A call the integration made for a stream, once the channel has checked it and taken its place among the calls in flight. */
export interface PreparedStream {
  readonly authorization: UseAuthorization
  readonly routed: UseCall
  /** Aborts when the call this one is made inside ends in any way. */
  readonly parentEnded: AbortSignal | undefined
}

export interface OutboundStreamsOptions {
  readonly router: UseRouter
  readonly send: (message: ToIntegration) => boolean
  readonly strike: (reason: string) => void
  /** Aborts when the host is gone. */
  readonly closing: AbortSignal
  /**
   * Refuses what the integration may not ask (throws the refusal) and builds the call, taking its place among those in flight. It may wait for
   * the person, so it is handed a signal that fires when the stream is cancelled or cut off meanwhile.
   */
  readonly prepare: (message: Extract<FromIntegration, { type: 'call-code' }>, stop: AbortSignal) => PreparedStream | Promise<PreparedStream>
  /** The stream `id` is over, whichever way: the channel frees the id. */
  readonly ended: (id: number) => void
}

export interface OutboundStreams {
  /** Starts the stream the integration asked for with `call-code`; a refusal is the answer to its first `pull`. */
  open (message: Extract<FromIntegration, { type: 'call-code' }>): void
  /** The channel does not start the stream `id`, since the integration asked for too much: the first `pull` is answered `limit`, never as a stream that ended. */
  refuse (id: number): void
  pull (id: number): void
  /** The integration ended the stream. Nothing for one that is not there. */
  cancel (id: number): void
  closeAll (): void
}

/** The refused streams kept until they are read; the oldest goes first, so a flood holds nothing. */
const MAX_REFUSED = 64

interface Held {
  readonly opening: Promise<RoutedStream>
  reading: boolean
  /** Ends the stream; `cutOff` also tells the router's stream to stop. */
  readonly end: (cutOff: boolean) => void
  readonly authorization: () => UseAuthorization | undefined
}

export function createOutboundStreams (deps: OutboundStreamsOptions): OutboundStreams {
  const held = new Map<number, Held>()
  const refused = new Set<number>()

  function refuse (id: number): void {
    refused.add(id)
    for (const oldest of refused) {
      if (refused.size <= MAX_REFUSED) break
      refused.delete(oldest)
    }
  }

  function open (message: Extract<FromIntegration, { type: 'call-code' }>): void {
    const { id } = message
    const stop = new AbortController()
    let authorization: UseAuthorization | undefined
    let over = false
    const undo: Array<() => void> = []
    const stopWith = (error: Error): void => { if (!stop.signal.aborted) stop.abort(error) }
    const listen = (signal: AbortSignal | undefined, on: () => void): void => {
      if (signal === undefined) return
      if (signal.aborted) on()
      else {
        signal.addEventListener('abort', on, { once: true })
        undo.push(() => { signal.removeEventListener('abort', on) })
      }
    }
    const end = (cutOff: boolean): void => {
      if (over) return
      over = true
      if (cutOff) {
        opening.then((stream) => { stream.cancel() }, () => {})
        stopWith(fail('closed', 'the stream was ended'))
      }
      clearTimeout(limit)
      for (const forget of undo) forget()
      authorization?.release()
      held.delete(id)
      deps.ended(id)
    }
    // Started on a later turn, so `opening` and `limit` exist by the time anything below can end the stream.
    const opening = Promise.resolve().then(async (): Promise<RoutedStream> => {
      const prepared = await deps.prepare(message, stop.signal)
      authorization = prepared.authorization
      const granted = prepared.authorization
      // A grant taken back frees the place at once and ends the stream `denied`; the integration is told at its next read.
      listen(granted.signal, () => { stopWith(fail('denied', 'this code is not granted to this caller')); granted.release() })
      listen(deps.closing, () => { end(true) })
      listen(prepared.parentEnded, () => { end(true) })
      if (deps.router.stream === undefined) throw fail('unavailable', 'this browser carries no streams')
      return await deps.router.stream(prepared.routed, stop.signal)
    })
    // A refusal is told to the first read, which an honest integration makes at once; one that never reads is let go after the longest an item may take.
    opening.catch(() => {
      const wait = setTimeout(() => { end(false) }, USE_LIMITS.streamIdleMs)
      wait.unref?.()
      undo.push(() => { clearTimeout(wait) })
    })
    const limit = setTimeout(() => { end(true) }, USE_LIMITS.maxStreamMs + 1_000)
    limit.unref?.()
    held.set(id, { opening, reading: false, end, authorization: () => authorization })
  }

  function step (id: number, outcome: { readonly ok: true, readonly done: boolean, readonly value: unknown } | ReturnType<typeof failureOf>): void {
    deps.send(outcome.ok ? { type: 'step', id, ok: true, done: outcome.done, value: outcome.value } : { type: 'step', id, ok: false, code: outcome.code, ...(outcome.platformCode === undefined ? {} : { platformCode: outcome.platformCode }) })
  }

  function pull (id: number): void {
    const stream = held.get(id)
    if (stream === undefined) {
      step(id, { ok: false, code: refused.delete(id) ? 'limit' : 'closed' })
      return
    }
    if (stream.reading) {
      deps.strike('a pull while one is waiting')
      step(id, { ok: false, code: 'invalid' })
      return
    }
    stream.reading = true
    void (async () => {
      try {
        const read = await (await stream.opening).next()
        if (stream.authorization()?.stillGranted() === false) throw fail('denied', 'this code is not granted to this caller')
        if (measureClonedBytes(read.value, USE_LIMITS.streamTotalBytes) === null) {
          deps.strike('a stream item that is not plain data within the size a stream may carry')
          throw fail('unavailable', 'the item was not data the browser accepts')
        }
        stream.reading = false
        if (read.done === true) stream.end(false)
        step(id, { ok: true, done: read.done === true, value: read.value })
      } catch (error) {
        stream.end(true)
        step(id, failureOf(error))
      }
    })().catch((error: unknown) => { console.error('[integration-host] a stream read could not be answered:', error) })
  }

  return {
    open,
    refuse,
    pull,
    cancel: (id) => { refused.delete(id); held.get(id)?.end(true) },
    closeAll () { for (const stream of [...held.values()]) stream.end(true) }
  }
}
