// One streamed answer's life in the router: a provider's async iterator read one item at a time, every item and the final value
// checked, and the ends a stream can meet (a wait for an item that runs out, the stream's own time, a failure, the asker leaving).
// The router decides which provider to ask and what a failure is worded as; this file decides when the stream is over.
import type { OrivonErrorCode } from '../../contracts/index.js'
import type { RoutedStream } from '../../broker/use-contracts.js'
import type { StreamChecker } from '../../standards/call-shape.js'

export interface StreamSessionOptions {
  /** Asks the provider: its answer, which is an async iterable, or a promise of it. */
  readonly open: () => unknown
  readonly checker: StreamChecker
  /** Its signal is the provider's: it fires on every end but the stream's own finish. */
  readonly controller: AbortController
  /** Aborts when the asker no longer wants the stream. */
  readonly abandoned: AbortSignal
  /** The longest the stream waits for an item, the first and each after. */
  readonly idleMs: number
  /** Milliseconds since the epoch at which the stream must be over, however well it goes. */
  readonly endAt: number
  readonly now: () => number
  /** The error that a failure of this code is, in the router's words. */
  readonly refuse: (code: OrivonErrorCode) => Error
  /** The code a failure the provider threw ends the stream with. */
  readonly kindOf: (error: unknown) => OrivonErrorCode
  /** The error an asker that left ends the stream with. */
  readonly abandonedAs: () => Error
}

export interface StreamSession {
  readonly stream: RoutedStream
  /** Settles when the provider's work for this stream has ended: its last read and its `return()` have settled, or it never answered and was let go. Never rejects. */
  readonly finished: Promise<void>
  /** Settles when the stream is over for its asker, however it ended: true when the provider was cut off before it finished. Never rejects. */
  readonly ended: Promise<boolean>
}

type Step = IteratorResult<unknown, unknown>
type Provided = AsyncIterator<unknown, unknown, undefined>
interface Reader {
  readonly resolve: (step: Step) => void
  readonly reject: (error: unknown) => void
}

const noop = (): void => {}
const over: Step = { done: true, value: undefined }

/** The stream of a provider's answer, or a throw when the answer is no stream. */
function iteratorOf (answer: unknown, refuse: StreamSessionOptions['refuse']): Provided {
  const method = typeof answer === 'object' && answer !== null ? (answer as Partial<AsyncIterable<unknown>>)[Symbol.asyncIterator] : undefined
  if (typeof method !== 'function') throw refuse('invalid')
  return method.call(answer) as Provided
}

/** Starts asking the provider and returns the stream; nothing is read from the provider until the first `next`. */
export function openStream (options: StreamSessionOptions): StreamSession {
  const { checker, controller, abandoned, refuse } = options
  let finishedStream = false
  /** The error that ended the stream while no read was waiting: the next read is told. */
  let unreported: Error | undefined
  let waiting: Reader | undefined
  let idle: ReturnType<typeof setTimeout> | undefined
  let provided: Provided | undefined
  let cut = false
  let returned = false
  /** The provider's calls not yet settled: its answer, each read, its `return()`. */
  let working = 1
  let endStream: (cutOff: boolean) => void = noop
  let endWork: () => void = noop
  const ended = new Promise<boolean>((resolve) => { endStream = resolve })
  const finished = new Promise<void>((resolve) => { endWork = resolve })

  const settled = (): void => {
    working -= 1
    if (finishedStream && working === 0) endWork()
  }

  function giveBack (iterator: Provided): void {
    if (returned) return
    returned = true
    working += 1
    new Promise<unknown>((resolve) => { resolve(iterator.return?.(undefined)) }).then(settled, settled)
  }

  const opened = new Promise<unknown>((resolve) => { resolve(options.open()) }).then((answer) => iteratorOf(answer, refuse))
  opened.then((iterator) => {
    provided = iterator
    if (cut) giveBack(iterator)
    settled()
  }, settled)

  const limit = setTimeout(() => { end(refuse('timeout'), true) }, Math.max(0, options.endAt - options.now()))
  limit.unref?.()

  function close (cutOff: boolean): void {
    finishedStream = true
    clearTimeout(idle)
    clearTimeout(limit)
    abandoned.removeEventListener('abort', onAbandoned)
    if (cutOff) {
      cut = true
      controller.abort()
      if (provided !== undefined) giveBack(provided)
    }
    endStream(cutOff)
    if (working === 0) endWork()
  }

  /** Ends the stream with `error`, or with no error when there is none (a cancel), and cuts the provider off when asked. */
  function end (error: Error | undefined, cutOff: boolean): void {
    if (finishedStream) return
    close(cutOff)
    const reader = waiting
    waiting = undefined
    if (reader === undefined) unreported = error
    else if (error === undefined) reader.resolve(over)
    else reader.reject(error)
  }

  function onAbandoned (): void { end(options.abandonedAs(), true) }
  if (abandoned.aborted) onAbandoned()
  else abandoned.addEventListener('abort', onAbandoned, { once: true })

  /** What the provider sent while a read waited; dropped when the stream was over by then. */
  function arrived (step: Step): void {
    const reader = waiting
    if (finishedStream || reader === undefined) return
    if (typeof step !== 'object' || step === null) throw refuse('invalid')
    const checked = step.done === true ? checker.final(step.value) : checker.item(step.value)
    if (!checked.ok) {
      end(refuse('tooBig' in checked && checked.tooBig === true ? 'limit' : 'invalid'), true)
      return
    }
    clearTimeout(idle)
    waiting = undefined
    if (step.done === true) close(false)
    reader.resolve(step)
  }

  function read (): Promise<Step> {
    return new Promise<Step>((resolve, reject) => {
      if (finishedStream) {
        const error = unreported
        unreported = undefined
        if (error === undefined) resolve(over)
        else reject(error)
        return
      }
      waiting = { resolve, reject }
      idle = setTimeout(() => { end(refuse('timeout'), true) }, options.idleMs)
      working += 1
      opened.then((iterator) => iterator.next()).then(
        (step) => {
          settled()
          // What the iterator returned is the provider's to get wrong (not an object, a getter that throws), and is no more than an answer of the wrong shape.
          try { arrived(step) } catch { end(refuse('invalid'), true) }
        },
        (error: unknown) => { settled(); if (!finishedStream) end(refuse(options.kindOf(error)), true) }
      )
    })
  }

  let turn: Promise<unknown> = Promise.resolve()
  const stream: RoutedStream = {
    next () {
      const reading = turn.then(read)
      turn = reading.then(noop, noop)
      return reading
    },
    cancel () { end(undefined, true) }
  }
  return { stream, finished, ended }
}

/** `stream` as it will be read after its first read gave `head`: that step again, then the rest. */
export function replayFirst (stream: RoutedStream, head: Step): RoutedStream {
  let first: Step | undefined = head
  return {
    next () {
      if (first === undefined) return stream.next()
      const step = first
      first = undefined
      return Promise.resolve(step)
    },
    cancel () { stream.cancel() }
  }
}
