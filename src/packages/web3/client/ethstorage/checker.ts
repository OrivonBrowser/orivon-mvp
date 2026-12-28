// The versioned hash of a piece, computed off the page's thread by workers started when a piece is first asked about, a few at once, and ended
// when nothing has been asked for a while. A worker is given `{ id, piece }` and answers `{ id, hash }` or `{ id, error }`. A worker that fails
// to start or breaks is the check being unavailable for the pieces it held; the next piece starts a new one. Nothing is computed on the calling
// thread: that is what the worker is for.
import { EthStorageError } from './errors.js'
import { ETHSTORAGE_LIMITS } from './limits.js'

/** What the checker needs of a Worker. */
export interface WorkerLike {
  onmessage: ((event: { readonly data: unknown }) => void) | null
  onerror: ((event: unknown) => void) | null
  onmessageerror: ((event: unknown) => void) | null
  postMessage: (message: { readonly id: number, readonly piece: Uint8Array }) => void
  terminate: () => void
}

export interface Checker {
  /** The 32-byte versioned hash of a piece. Rejects with `unavailable` when no worker can make it (`reason` `checker`), when the checker is closed (`closed`) or when `ETHSTORAGE_LIMITS.queued` pieces already wait (`busy`), and `aborted` when `signal` fires first. */
  readonly pieceHash: (piece: Uint8Array, signal?: AbortSignal) => Promise<Uint8Array>
  /** Rejects what is waiting and ends the workers. */
  readonly close: () => void
}

export interface CheckerOptions {
  readonly makeWorker: () => WorkerLike
  readonly workers?: number
  readonly idleMs?: number
}

interface Job {
  readonly piece: Uint8Array
  readonly resolve: (hash: Uint8Array) => void
  readonly reject: (error: Error) => void
}

interface Slot {
  readonly worker: WorkerLike
  job: Job | null
  id: number
}

const unavailable = (reason: string, cause?: unknown): EthStorageError => new EthStorageError('unavailable', { reason }, cause)
const aborted = (): DOMException => new DOMException('the piece is no longer wanted', 'AbortError')

export function createChecker (options: CheckerOptions): Checker {
  const maxWorkers = options.workers ?? ETHSTORAGE_LIMITS.workers
  const idleMs = options.idleMs ?? ETHSTORAGE_LIMITS.idleMs
  let slots: Slot[] = []
  const queue: Job[] = []
  let nextId = 0
  let idleTimer: ReturnType<typeof setTimeout> | undefined

  const stopIdle = (): void => {
    if (idleTimer !== undefined) clearTimeout(idleTimer)
    idleTimer = undefined
  }

  const endWorkers = (): void => {
    stopIdle()
    for (const slot of slots) slot.worker.terminate()
    slots = []
  }

  /** A worker is unusable: the piece it held fails, and the worker is dropped so the next piece starts another. */
  function broke (slot: Slot, cause: unknown): void {
    slot.worker.terminate()
    slots = slots.filter((one) => one !== slot)
    const held = slot.job
    slot.job = null
    held?.reject(unavailable('checker', cause))
    pump()
  }

  function pump (): void {
    stopIdle()
    for (;;) {
      const job = queue[0]
      if (job === undefined) break
      let slot = slots.find((one) => one.job === null)
      if (slot === undefined) {
        if (slots.length >= maxWorkers) break
        let worker: WorkerLike
        try {
          worker = options.makeWorker()
        } catch (error) {
          queue.shift()
          job.reject(unavailable('checker', error))
          continue
        }
        const made: Slot = { worker, job: null, id: 0 }
        worker.onmessage = (event) => {
          const { id, hash, error } = (event.data ?? {}) as { id?: unknown, hash?: unknown, error?: unknown }
          const running = made.job
          if (running === null || id !== made.id) return
          made.job = null
          if (hash instanceof Uint8Array) running.resolve(hash)
          else running.reject(unavailable('checker', typeof error === 'string' ? new Error(error) : undefined))
          pump()
        }
        worker.onerror = (event) => { broke(made, event) }
        worker.onmessageerror = (event) => { broke(made, event) }
        slots.push(made)
        slot = made
      }
      queue.shift()
      slot.job = job
      slot.id = ++nextId
      slot.worker.postMessage({ id: slot.id, piece: job.piece })
    }
    if (slots.length > 0 && queue.length === 0 && slots.every((one) => one.job === null)) idleTimer = setTimeout(endWorkers, idleMs)
  }

  return {
    pieceHash: (piece, signal) => {
      if (signal?.aborted === true) return Promise.reject(aborted())
      if (queue.length >= ETHSTORAGE_LIMITS.queued) return Promise.reject(unavailable('busy'))
      return new Promise((resolve, reject) => {
        const onAbort = (): void => {
          const at = queue.indexOf(job)
          if (at !== -1) queue.splice(at, 1)
          reject(aborted())
        }
        const job: Job = {
          piece,
          resolve: (hash) => { signal?.removeEventListener('abort', onAbort); resolve(hash) },
          reject: (error) => { signal?.removeEventListener('abort', onAbort); reject(error) }
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        queue.push(job)
        pump()
      })
    },
    close: () => {
      const running = slots.flatMap((slot) => slot.job === null ? [] : [slot.job])
      endWorkers()
      for (const job of [...running, ...queue.splice(0)]) job.reject(unavailable('closed'))
    }
  }
}
