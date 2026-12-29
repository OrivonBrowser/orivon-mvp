// The uploads the browser is making or has just made, held apart from the call that began them: a call has a minute and an upload may take longer,
// so the call answers `uploading` and the same call again joins the job. One job for each caller and folder. A job that ended well is remembered for
// a while so the repeat of the call answers the reference again; one that failed is handed to the next call once, and the call after it starts afresh.
// The Swarm package page reads the newest few as words, never with a content id, a reference or a batch.

import { MAX_UPLOAD_SECONDS, pausedWords, phaseOf, sendingWords } from '../node-protocol/upload-clock.js'
import type { FailedBecause } from '../node-protocol/upload-clock.js'
import type { PostedReference } from './node-api.js'
import type { NodeKind } from './ports.js'
import { uploadFailedWords } from './words.js'

const REMEMBER_MS = 10 * 60_000
const KEPT_FINISHED = 5

export interface JobMeta {
  readonly bytes: number
  readonly files: number
  readonly site: string | undefined
  /** The node the upload goes through. A node the person named has no credit to wait for, so its upload is never shown as waiting. */
  readonly node?: NodeKind
}
export type JobEnd =
  | { readonly ok: true, readonly reference: string, readonly bytes: number, readonly files: number, readonly afterPause: boolean }
  | { readonly ok: false, readonly because: FailedBecause, readonly node: NodeKind }

export interface JobView {
  readonly phase: 'sending' | 'paused' | 'done' | 'failed'
  readonly words: string
  readonly site: string | undefined
  readonly bytes: number
  readonly files: number
}

export interface UploadJob {
  readonly meta: JobMeta
  readonly startedAt: number
  phase: () => 'sending' | 'paused'
  readonly done: Promise<JobEnd>
}

export interface UploadJobsOptions {
  readonly now: () => number
  readonly rememberMs?: number
  /** The longest an upload runs, in ms. */
  readonly ceilingMs?: number
  readonly changed?: () => void
}

interface Ended { readonly key: string, readonly at: number, readonly meta: JobMeta, readonly end: JobEnd }

const becauseOf = (failure: PostedReference & { ok: false }): FailedBecause => failure.because

/** What an upload through `node` is called `elapsedMs` after it began: only the browser's own node is paid by credit that can run out. */
const phaseThrough = (node: NodeKind, bytes: number, elapsedMs: number): ReturnType<typeof phaseOf> => node === 'own' ? 'sending' : phaseOf(bytes, elapsedMs)

export class UploadJobs {
  readonly #running = new Map<string, UploadJob>()
  #ended: Ended[] = []
  readonly #now: () => number
  readonly #remember: number
  readonly #ceiling: number
  readonly #changed: () => void

  constructor (options: UploadJobsOptions) {
    this.#now = options.now
    this.#remember = options.rememberMs ?? REMEMBER_MS
    this.#ceiling = options.ceilingMs ?? MAX_UPLOAD_SECONDS * 1000
    this.#changed = options.changed ?? (() => {})
  }

  /** Whether an upload is going through the browser's own node, which must not be stopped under it. One through a node the person named does not need it. */
  sendingThroughBuiltIn (): boolean {
    return [...this.#running.values()].some((job) => (job.meta.node ?? 'builtin') === 'builtin')
  }

  running (key: string): UploadJob | undefined {
    return this.#running.get(key)
  }

  /** Begins `run` as the upload for `key`, or joins the one running. `run` is given the signal that stops it at the ceiling. */
  start (key: string, meta: JobMeta, run: (signal: AbortSignal) => Promise<PostedReference>): UploadJob {
    const known = this.#running.get(key)
    if (known !== undefined) return known
    const startedAt = this.#now()
    const done = (async (): Promise<JobEnd> => {
      let posted: PostedReference
      try {
        posted = await run(AbortSignal.timeout(this.#ceiling))
      } catch {
        posted = { ok: false, because: 'unreachable' }
      }
      const end: JobEnd = posted.ok
        ? { ok: true, reference: posted.reference, bytes: meta.bytes, files: meta.files, afterPause: phaseThrough(meta.node ?? 'builtin', meta.bytes, this.#now() - startedAt) !== 'sending' }
        : { ok: false, because: becauseOf(posted), node: meta.node ?? 'builtin' }
      this.#running.delete(key)
      this.#ended = [{ key, at: this.#now(), meta, end }, ...this.#ended.filter((each) => each.key !== key)].slice(0, KEPT_FINISHED)
      this.#changed()
      return end
    })()
    const job: UploadJob = {
      meta,
      startedAt,
      phase: () => phaseThrough(meta.node ?? 'builtin', meta.bytes, this.#now() - startedAt) === 'sending' ? 'sending' : 'paused',
      done
    }
    this.#running.set(key, job)
    this.#changed()
    return job
  }

  /** The end of a good upload of `key` that is still remembered. */
  finished (key: string): Extract<JobEnd, { ok: true }> | undefined {
    const found = this.#ended.find((each) => each.key === key)
    if (found === undefined || !found.end.ok || this.#now() - found.at >= this.#remember) return undefined
    return found.end
  }

  /** The failure of the last upload of `key`, once: the next call after it starts afresh. */
  takeFailure (key: string): Extract<JobEnd, { ok: false }> | undefined {
    const found = this.#ended.find((each) => each.key === key)
    if (found === undefined || found.end.ok) return undefined
    this.#ended = this.#ended.filter((each) => each !== found)
    this.#changed()
    return found.end
  }

  /** The uploads for the Swarm package page: those running, then those that ended, newest first. */
  view (): readonly JobView[] {
    const running = [...this.#running.values()].reverse().map((job): JobView => {
      const phase = job.phase()
      return { phase, words: phase === 'paused' ? pausedWords() : job.meta.node === 'own' ? `Uploading ${String(job.meta.files)} ${job.meta.files === 1 ? 'file' : 'files'} through your own Swarm node.` : sendingWords(job.meta.bytes), site: job.meta.site, bytes: job.meta.bytes, files: job.meta.files }
    })
    const ended = this.#ended.map(({ meta, end }): JobView => end.ok
      ? { phase: 'done', words: meta.node === 'own' ? 'Published to Swarm through your own node.' : 'Published to Swarm.', site: meta.site, bytes: meta.bytes, files: meta.files }
      : { phase: 'failed', words: uploadFailedWords(end.because, end.node), site: meta.site, bytes: meta.bytes, files: meta.files })
    return [...running, ...ended].slice(0, KEPT_FINISHED)
  }
}
