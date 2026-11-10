// A model for the tests of the built-in agent: its streams give what a test pushes, and end when the test says or when the stream is cancelled.
import type { ModelHandle, ModelRequest, ModelStream } from '../answer.js'

export interface OpenStream {
  readonly request: ModelRequest
  push: (item: unknown) => void
  finish: (final: unknown) => void
  fail: (error: Error) => void
  readonly cancelled: () => boolean
}

export function openModel () {
  const requests: ModelRequest[] = []
  const streams: OpenStream[] = []
  let cancelled = 0
  const handle: ModelHandle = {
    respond: (request) => {
      requests.push(request)
      const queue: unknown[] = []
      let wake: (() => void) | undefined
      let ended = false
      let error: Error | undefined
      let wasCancelled = false
      const settle = (): void => { const w = wake; wake = undefined; w?.() }
      let resolveResult: (value: unknown) => void = () => {}
      let rejectResult: (error: Error) => void = () => {}
      const result = new Promise<unknown>((resolve, reject) => { resolveResult = resolve; rejectResult = reject })
      result.catch(() => {})
      streams.push({
        request,
        push: (item) => { queue.push(item); settle() },
        finish: (final) => { ended = true; resolveResult(final); settle() },
        fail: (cause) => { error = cause; rejectResult(cause); settle() },
        cancelled: () => wasCancelled
      })
      const stream: ModelStream = {
        result,
        cancel: () => { cancelled++; wasCancelled = true; ended = true; rejectResult(Object.assign(new Error('closed'), { code: 'closed' })); settle() },
        async * [Symbol.asyncIterator] () {
          for (;;) {
            if (queue.length > 0) { yield queue.shift(); continue }
            if (error !== undefined) throw error
            if (ended) return
            await new Promise<void>((resolve) => { wake = resolve })
          }
        }
      }
      return stream
    }
  }
  const latest = (): OpenStream => {
    const found = streams.at(-1)
    if (found === undefined) throw new Error('the model was asked nothing yet')
    return found
  }
  return {
    handle,
    requests,
    streams,
    push: (item: unknown) => { latest().push(item) },
    finish: (final: unknown) => { latest().finish(final) },
    fail: (cause: Error) => { latest().fail(cause) },
    cancelled: () => cancelled
  }
}

export type FakeModel = ReturnType<typeof openModel>

export async function settled (): Promise<void> { for (let turn = 0; turn < 30; turn++) await new Promise((resolve) => setTimeout(resolve, 0)) }
