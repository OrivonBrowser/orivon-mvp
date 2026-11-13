import { afterEach, describe, expect, it, vi } from 'vitest'
import { createChecker } from '../checker.js'
import type { WorkerLike } from '../checker.js'
import { EthStorageError } from '../errors.js'
import { ETHSTORAGE_LIMITS } from '../limits.js'

type Posted = { readonly id: number, readonly piece: Uint8Array }

class FakeWorker implements WorkerLike {
  static made: FakeWorker[] = []
  static reply: (message: Posted, worker: FakeWorker) => void = (message, worker) => { queueMicrotask(() => worker.onmessage?.({ data: { id: message.id, hash: hashOf(message.piece) } })) }
  onmessage: WorkerLike['onmessage'] = null
  onerror: WorkerLike['onerror'] = null
  onmessageerror: WorkerLike['onmessageerror'] = null
  posted: Posted[] = []
  terminated = false
  constructor () { FakeWorker.made.push(this) }
  postMessage (message: Posted): void {
    this.posted.push(message)
    FakeWorker.reply(message, this)
  }

  terminate (): void { this.terminated = true }
}

/** A 32-byte hash that says which piece it is for. */
const hashOf = (piece: Uint8Array): Uint8Array => new Uint8Array(32).fill(piece[0] ?? 0)
const piece = (first: number): Uint8Array => Uint8Array.of(first, 1, 2, 3)
const make = (): WorkerLike => new FakeWorker()
const tick = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0) })

afterEach(() => {
  FakeWorker.made = []
  FakeWorker.reply = (message, worker) => { queueMicrotask(() => worker.onmessage?.({ data: { id: message.id, hash: hashOf(message.piece) } })) }
  vi.useRealTimers()
})

describe('the checker of pieces', () => {
  it('starts nothing until a piece is asked about, then one worker, and reuses it while it is idle', async () => {
    const checker = createChecker({ makeWorker: make })
    await tick()
    expect(FakeWorker.made).toHaveLength(0)
    for (const first of [1, 2, 3]) expect((await checker.pieceHash(piece(first)))[0]).toBe(first)
    expect(FakeWorker.made).toHaveLength(1)
    checker.close()
  })

  it('runs as many workers at once as it may and no more, and answers every piece with its own hash', async () => {
    expect(ETHSTORAGE_LIMITS.workers).toBe(3)
    const checker = createChecker({ makeWorker: make })
    const hashes = await Promise.all([1, 2, 3, 4, 5, 6, 7].map((first) => checker.pieceHash(piece(first))))
    expect(hashes.map((hash) => hash[0])).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(FakeWorker.made.length).toBeLessThanOrEqual(3)
    checker.close()
  })

  it('ends its workers when it has been idle for a while, and starts new ones when asked again', async () => {
    vi.useFakeTimers()
    const checker = createChecker({ makeWorker: make, idleMs: 1000 })
    const first = checker.pieceHash(piece(1))
    await vi.advanceTimersByTimeAsync(0)
    await first
    expect(FakeWorker.made[0]?.terminated).toBe(false)
    await vi.advanceTimersByTimeAsync(1001)
    expect(FakeWorker.made[0]?.terminated).toBe(true)
    const again = checker.pieceHash(piece(2))
    await vi.advanceTimersByTimeAsync(0)
    expect((await again)[0]).toBe(2)
    expect(FakeWorker.made).toHaveLength(2)
    checker.close()
  })

  it('rejects a piece the worker could not check as unavailable, and goes on with the next', async () => {
    FakeWorker.reply = (message, worker) => {
      queueMicrotask(() => worker.onmessage?.({ data: message.piece[0] === 9 ? { id: message.id, error: 'no setup' } : { id: message.id, hash: hashOf(message.piece) } }))
    }
    const checker = createChecker({ makeWorker: make })
    const error = await checker.pieceHash(piece(9)).catch((failure: unknown) => failure)
    expect(error).toBeInstanceOf(EthStorageError)
    expect((error as EthStorageError).code).toBe('unavailable')
    expect((await checker.pieceHash(piece(4)))[0]).toBe(4)
    checker.close()
  })

  it('ignores an answer that is not for the piece the worker holds', async () => {
    FakeWorker.reply = (message, worker) => {
      queueMicrotask(() => {
        worker.onmessage?.({ data: { id: message.id + 100, hash: new Uint8Array(32).fill(99) } })
        worker.onmessage?.({ data: { id: message.id, hash: hashOf(message.piece) } })
      })
    }
    const checker = createChecker({ makeWorker: make })
    expect((await checker.pieceHash(piece(5)))[0]).toBe(5)
    checker.close()
  })

  it('fails the piece a worker that breaks held, drops that worker, and starts another for the next piece', async () => {
    FakeWorker.reply = (_message, worker) => { queueMicrotask(() => worker.onerror?.(new Error('the script did not load'))) }
    const checker = createChecker({ makeWorker: make })
    expect(((await checker.pieceHash(piece(1)).catch((failure: unknown) => failure)) as EthStorageError).code).toBe('unavailable')
    expect(FakeWorker.made[0]?.terminated).toBe(true)
    FakeWorker.reply = (message, worker) => { queueMicrotask(() => worker.onmessage?.({ data: { id: message.id, hash: hashOf(message.piece) } })) }
    expect((await checker.pieceHash(piece(2)))[0]).toBe(2)
    expect(FakeWorker.made).toHaveLength(2)
    checker.close()
  })

  it('is unavailable, with the failure as its cause, when no worker can be made', async () => {
    const failure = new Error('workers are not allowed')
    const checker = createChecker({ makeWorker: () => { throw failure } })
    const error = (await checker.pieceHash(piece(1)).catch((caught: unknown) => caught)) as EthStorageError
    expect(error.code).toBe('unavailable')
    expect(error.cause).toBe(failure)
  })

  it('does not start a piece whose signal has already fired, and drops a waiting one when its signal fires', async () => {
    FakeWorker.reply = () => undefined
    const checker = createChecker({ makeWorker: make, workers: 1 })
    const gone = new AbortController()
    gone.abort()
    expect(await checker.pieceHash(piece(1), gone.signal).catch((failure: unknown) => failure)).toMatchObject({ name: 'AbortError' })
    expect(FakeWorker.made).toHaveLength(0)
    void checker.pieceHash(piece(1)).catch(() => undefined)
    const waiting = new AbortController()
    const dropped = checker.pieceHash(piece(2), waiting.signal).catch((failure: unknown) => failure)
    waiting.abort()
    expect(await dropped).toMatchObject({ name: 'AbortError' })
    expect(FakeWorker.made[0]?.posted).toHaveLength(1)
    checker.close()
  })

  it('rejects what is waiting and ends the workers when closed', async () => {
    FakeWorker.reply = () => undefined
    const checker = createChecker({ makeWorker: make, workers: 1 })
    const running = checker.pieceHash(piece(1)).catch((failure: unknown) => failure)
    const queued = checker.pieceHash(piece(2)).catch((failure: unknown) => failure)
    checker.close()
    expect(((await running) as EthStorageError).code).toBe('unavailable')
    expect(((await queued) as EthStorageError).code).toBe('unavailable')
    expect(FakeWorker.made[0]?.terminated).toBe(true)
  })

  it('holds only as many pieces waiting as its bound and refuses the rest at once as busy, serving the ones held when a worker frees', async () => {
    FakeWorker.reply = () => undefined
    const checker = createChecker({ makeWorker: make, workers: 1 })
    const outcomes = Array.from({ length: ETHSTORAGE_LIMITS.queued + 1 + 5 }, (_, index) => checker.pieceHash(piece(index % 200)).then(() => 'hashed', (failure: unknown) => failure))
    await tick()
    const refused = outcomes.slice(ETHSTORAGE_LIMITS.queued + 1)
    for (const outcome of refused) expect(await outcome).toMatchObject({ code: 'unavailable', facts: { reason: 'busy' } })
    const worker = FakeWorker.made[0]
    expect(worker?.posted).toHaveLength(1)
    const first = worker?.posted[0]
    worker?.onmessage?.({ data: { id: first?.id, hash: hashOf(first?.piece ?? new Uint8Array(0)) } })
    expect(worker?.posted).toHaveLength(2)
    checker.close()
    for (const outcome of outcomes.slice(0, ETHSTORAGE_LIMITS.queued + 1)) await outcome
  })

  it('has room for the pieces the calls of a row ask at once: eight calls, four pieces each', () => {
    expect(ETHSTORAGE_LIMITS.queued).toBeGreaterThanOrEqual(8 * ETHSTORAGE_LIMITS.chunksAtOnce)
  })
})
