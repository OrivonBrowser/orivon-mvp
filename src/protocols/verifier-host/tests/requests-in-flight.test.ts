import { describe, expect, it } from 'vitest'
import type { FromHost } from '../protocol.js'
import { RequestsInFlight } from '../requests-in-flight.js'

function harness () {
  const posted: FromHost[] = []
  return { posted, requests: new RequestsInFlight(), post: (message: FromHost): void => { posted.push(message) } }
}

/** Work that ends when the test says so, and notes whether it was told to stop. */
function pending () {
  const note = { signal: undefined as AbortSignal | undefined }
  let finish: (value: unknown) => void = () => {}
  let fail: (error: unknown) => void = () => {}
  const work = async (signal: AbortSignal): Promise<unknown> => {
    note.signal = signal
    return await new Promise((resolve, reject) => { finish = resolve; fail = reject })
  }
  return { work, note, finish: (value: unknown) => { finish(value) }, fail: (error: unknown) => { fail(error) } }
}

const settle = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)) }

describe('requests the shell may take back', () => {
  it('posts the reply of work that finishes, or why it failed', async () => {
    const { requests, posted, post } = harness()
    const first = pending()
    const second = pending()
    requests.serve(1, first.work, post)
    requests.serve(2, second.work, post)
    first.finish({ state: 'off' })
    second.fail(new Error('no way'))
    await settle()
    expect(posted).toEqual([{ type: 'reply', id: 1, ok: true, value: { state: 'off' } }, { type: 'reply', id: 2, ok: false, message: 'no way' }])
  })

  it('tells the work of a cancelled request to stop, and still posts how it ended: the shell learns from that reply that the work has stopped', async () => {
    const { requests, posted, post } = harness()
    const ends = pending()
    const fails = pending()
    requests.serve(1, ends.work, post)
    requests.serve(2, fails.work, post)
    expect(ends.note.signal?.aborted).toBe(false)
    requests.cancel(1)
    requests.cancel(2)
    expect(ends.note.signal?.aborted).toBe(true)
    expect(fails.note.signal?.aborted).toBe(true)
    expect(posted).toEqual([])
    ends.finish('late')
    fails.fail(new Error('aborted'))
    await settle()
    expect(posted).toEqual([{ type: 'reply', id: 1, ok: true, value: 'late' }, { type: 'reply', id: 2, ok: false, message: 'aborted' }])
  })

  it('leaves the other requests alone', async () => {
    const { requests, posted, post } = harness()
    const kept = pending()
    const taken = pending()
    requests.serve(1, kept.work, post)
    requests.serve(2, taken.work, post)
    requests.cancel(2)
    expect(kept.note.signal?.aborted).toBe(false)
    kept.finish(5)
    await settle()
    expect(posted).toEqual([{ type: 'reply', id: 1, ok: true, value: 5 }])
  })

  it('ignores a cancel for a request that has ended, and one that was never made', async () => {
    const { requests, posted, post } = harness()
    const done = pending()
    requests.serve(1, done.work, post)
    done.finish(1)
    await settle()
    expect(() => { requests.cancel(1); requests.cancel(99) }).not.toThrow()
    expect(done.note.signal?.aborted).toBe(false)
    expect(posted).toEqual([{ type: 'reply', id: 1, ok: true, value: 1 }])
  })

  it('does not forget a newer request that reuses an id when an older one ends', async () => {
    const { requests, posted, post } = harness()
    const older = pending()
    requests.serve(1, older.work, post)
    requests.cancel(1)
    const newer = pending()
    requests.serve(1, newer.work, post)
    older.finish('late')
    await settle()
    requests.cancel(1)
    expect(newer.note.signal?.aborted).toBe(true)
    expect(posted).toEqual([{ type: 'reply', id: 1, ok: true, value: 'late' }])
  })
})
