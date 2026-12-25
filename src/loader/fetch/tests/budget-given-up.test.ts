import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ByteBudget, fetchWithBudget, raceAbort } from '../budget.js'
import type { FetchResponse } from '../budget.js'

// A promise rejection nobody handles ends the browser (main/start.ts), so giving a download up must leave none behind.
describe('a download given up while a chunk of it is being written', () => {
  const unhandled: unknown[] = []
  const watch = (reason: unknown): void => { unhandled.push(reason) }
  beforeEach(() => { unhandled.length = 0; process.on('unhandledRejection', watch) })
  afterEach(() => { process.off('unhandledRejection', watch) })
  const turns = async (): Promise<void> => { for (let n = 0; n < 5; n++) await new Promise((resolve) => setImmediate(resolve)) }

  it('is refused, and leaves no rejection unhandled when the answer was cut off by then', async () => {
    const stream = new Readable({ read () {} })
    const leaving = new AbortController()
    leaving.signal.addEventListener('abort', () => { stream.destroy() }, { once: true })
    const response: FetchResponse = { ok: true, status: 200, url: '', body: Readable.toWeb(stream) as ReadableStream<Uint8Array>, arrayBuffer: async () => new ArrayBuffer(0) }
    stream.push(new Uint8Array([1, 2, 3]))

    const result = await fetchWithBudget(async () => response, 'https://app.example/a.js', ['93.184.216.34'], 100, new ByteBudget(100), 'a.js', leaving.signal, async () => {
      // The person closes the question here: the answer is cut off before the write ends.
      leaving.abort()
      await turns()
    })
    await turns()

    expect(result).toMatchObject({ ok: false })
    expect(unhandled).toEqual([])
  })

  it('handles the promise it was given even when the signal had fired before the race began', async () => {
    const gone = new AbortController()
    gone.abort()
    await expect(raceAbort(Promise.reject(new Error('cut off')), gone.signal, () => new Error('given up'))).rejects.toThrow('given up')
    await turns()
    expect(unhandled).toEqual([])
  })
})
