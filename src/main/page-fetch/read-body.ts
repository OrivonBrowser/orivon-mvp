// The body of a read as the page receives it: the stream the network gave, ended by the page leaving, by silence from the peer, or by a failure, each with the error the page
// is told (`closed`, `timeout`, `reset`). The stream is read only when the page asks, so the browser takes no more from the peer than the page has taken and the silence
// that counts is the peer's. Electron-free over the stream it is handed.
import { fail } from '../../broker/errors.js'
import type { OrivonError } from '../../contracts/index.js'

export interface BodyEnds {
  /** The longest the peer may send nothing while the page waits for more. */
  readonly idleMs: number
  /** Fires when the read is ended from outside (the page left, or the transport closed it). */
  readonly signal: AbortSignal
  /** Whether the page itself ended the read, which is `closed`; any other end of the signal is a failure of the read. */
  readonly pageLeft: () => boolean
  /** Ends the request that carries the body. */
  readonly stop: () => void
  /** Called once when the body is over, however it ended. */
  readonly done: () => void
}

const WORDS = { closed: 'the read was ended', timeout: 'the server sent nothing for too long', reset: 'the connection was reset' } as const

/** `source` as a stream that ends in an `OrivonError` of the closed set when the read does not run to its end. */
export function guardedBody (source: ReadableStream<Uint8Array>, ends: BodyEnds): ReadableStream<Uint8Array> {
  const reader = source.getReader()
  let idle: ReturnType<typeof setTimeout> | undefined
  let over = false
  let silent = false
  let toPage: ReadableStreamDefaultController<Uint8Array> | undefined

  const quiet = (): void => {
    if (idle !== undefined) clearTimeout(idle)
    idle = undefined
  }
  const finish = (error: OrivonError | undefined): void => {
    if (over) return
    over = true
    quiet()
    ends.signal.removeEventListener('abort', onEnd)
    ends.done()
    try {
      if (error === undefined) toPage?.close()
      else toPage?.error(error)
    } catch {
      // The page had already let go of the stream.
    }
  }
  /** What a read that did not run to its end failed as: the peer's silence, the page leaving, or the connection. */
  const failure = (): OrivonError => {
    const code = silent ? 'timeout' : ends.pageLeft() ? 'closed' : 'reset'
    return fail(code, WORDS[code])
  }
  const onEnd = (): void => {
    finish(failure())
    void reader.cancel().catch(() => undefined)
  }

  return new ReadableStream<Uint8Array>({
    start (controller) {
      toPage = controller
      if (ends.signal.aborted) onEnd()
      else ends.signal.addEventListener('abort', onEnd, { once: true })
    },
    async pull (controller) {
      if (over) return
      idle = setTimeout(() => { silent = true; ends.stop() }, ends.idleMs)
      try {
        const step = await reader.read()
        quiet()
        if (over) return
        if (step.done) finish(undefined)
        else controller.enqueue(step.value)
      } catch {
        quiet()
        finish(failure())
      }
    },
    async cancel () {
      finish(undefined)
      ends.stop()
      await reader.cancel().catch(() => undefined)
    }
  }, { highWaterMark: 0 })
}
