// Uploading the folder a site handed over in pieces. The person said yes at the browser's gate before any of this ran, so the order here is only what the page owes: the
// archive must be whole and inside the bounds, the node must run, the package's own check must pass, and a batch with room must exist; only then is a collection sent. An upload
// is of the space that began it. It runs apart from the call that asked, because the network may take longer than a call is given: the call answers `uploading`, and the site
// rejoins with `uploadStatus`, which answers what `upload` answers now. A refusal is the answer, never an error; what the site may not ask is `invalid`, the same for an id it never
// began, one another space began and one already sent.

import { hasErrorDocument, hasIndexDocument, tarLength, tarOf } from '../../../protocols/tar/site-tar.js'
import type { TarFile } from '../../../protocols/tar/site-tar.js'
import { NODE_UPLOAD_CAP_BYTES, chooseBatch, uploadBytes } from '../node-protocol/upload-plan.js'
import type { NodeApi } from './node-api.js'
import { BATCH_WORDS, FAILED_WORDS, NODE_DOWN, NOT_LISTED, NOT_WHOLE, TOO_MUCH } from './page-words.js'
import { OWN_NODE_BATCH_WORDS, OWN_NODE_PAGE_WORDS } from './own-node-page-words.js'
import { NODE_WORDS } from './own-node/words.js'
import { REPLY_MARGIN_MS } from './ports.js'
import type { NodeKind, NotUploaded, Uploaded } from './ports.js'
import { ARCHIVE_WORDS, Staging, readArchive } from './staged.js'
import type { SwarmVerdict, UploadOutcome } from './stats.js'
import type { UploadJob, UploadJobs } from './uploads.js'
import { asOrivonError, codeOf, refused, sentNothing, unavailable } from './words.js'

/** How long what an upload came to is kept, for a site that rejoins it. */
const REMEMBER_MS = 10 * 60_000

/** The call an upload is asked in: the space it is for and how long the call has. */
export interface UploadCall {
  readonly space: string
  readonly ms: number
}

/** The node one upload goes to, fixed when the upload begins: a change of the person's choice meanwhile moves the next upload and not this one. */
export interface StagedTarget {
  readonly kind: NodeKind
  readonly node: NodeApi
  /** Words that say why the node cannot take a request now, or undefined when it can. */
  readonly ready: () => Promise<string | undefined>
}

export interface StagedUploadDeps {
  readonly staging: Staging
  /** The browser's own node. */
  readonly node: NodeApi
  /** Words that say why the browser's own node cannot take a request now, or undefined when it can: it starts the node when nothing has. */
  readonly nodeReady: () => Promise<string | undefined>
  /**
   * The node the person chose, read once when an upload begins. A person who chose a node of their own and has none named is told so, and nothing is sent: an upload never falls back to the browser's
   * own node, which would spend storage the person did not mean to. Absent: the browser's own node always.
   */
  readonly chosen?: () => { readonly kind: NodeKind, readonly handle: StagedTarget | undefined }
  /** The package's check of the files; what it answers when the upload must not go on. */
  readonly check: (files: readonly TarFile[], signal: AbortSignal) => Promise<NotUploaded | undefined>
  readonly jobs: UploadJobs
  readonly now: () => number
  /** The longest an upload may run, in ms. */
  readonly ceilingMs?: number
  /** Told how each upload ended and through which node, once, for the report: never a reference, a site or an address. */
  readonly counted?: (outcome: UploadOutcome, node: NodeKind) => void
  /** Told what the package's own check found, once for each upload that reached it, for the report: a kind alone, never a path. */
  readonly verdicted?: (verdict: SwarmVerdict) => void
}

export interface StagedUpload {
  readonly upload: (call: UploadCall, id: string) => Promise<Uploaded>
  readonly status: (call: UploadCall, id: string) => Promise<Uploaded>
}

type Settled = { readonly ok: true, readonly value: Uploaded } | { readonly ok: false, readonly error: unknown }

interface Sent {
  readonly flow: Promise<Uploaded>
  readonly phase: () => 'sending' | 'paused'
  settled?: Settled
  settledAt?: number
}

async function within (flow: Promise<Uploaded>, ms: number): Promise<Uploaded | undefined> {
  if (ms <= 0) return undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([flow, new Promise<undefined>((resolve) => { timer = setTimeout(() => { resolve(undefined) }, ms) })])
  } finally {
    clearTimeout(timer)
  }
}

export function createStagedUpload (deps: StagedUploadDeps): StagedUpload {
  const sent = new Map<string, Sent>()
  const forget = (): void => {
    for (const [key, entry] of sent) if (entry.settledAt !== undefined && deps.now() - entry.settledAt >= REMEMBER_MS) sent.delete(key)
  }

  /** The batch the files are stamped with, or why none can be, in the words a page may say; `none` is told when the node listed its storage and none of it has room. */
  async function batchFor (target: StagedTarget, needed: number, signal: AbortSignal, none: () => void): Promise<string> {
    const listed = await target.node.stamps(signal)
    if (!listed.ok) return sentNothing(listed.because === 'token-unread' ? NODE_WORDS.tokenRead : target.kind === 'own' && listed.because === 'unauthorized' ? OWN_NODE_PAGE_WORDS.token : target.kind === 'own' ? OWN_NODE_PAGE_WORDS.noStorage : NOT_LISTED)
    const choice = chooseBatch(listed.stamps, needed, target.kind)
    if (choice.ok) return choice.batch.batchId
    none()
    return sentNothing(target.kind === 'own' ? OWN_NODE_BATCH_WORDS[choice.why] : BATCH_WORDS[choice.why])
  }

  async function run (target: StagedTarget | undefined, archive: Uint8Array, key: string, signal: AbortSignal, started: (job: UploadJob) => void, count: (outcome: UploadOutcome) => void): Promise<Uploaded> {
    const read = readArchive(archive)
    if (!read.ok) return sentNothing(ARCHIVE_WORDS[read.why])
    const files = read.files
    if (files.length === 0) return sentNothing(ARCHIVE_WORDS['not-an-archive'])
    if (target === undefined) return sentNothing(OWN_NODE_PAGE_WORDS.none)
    const why = await target.ready()
    if (why !== undefined) return sentNothing(why === '' ? NODE_DOWN : why)
    const verdict = await deps.check(files, signal)
    const found = verdict === undefined ? 'ok' : verdict.verdict
    if (found !== 'declined') deps.verdicted?.(found)
    if (verdict !== undefined) return verdict
    const sizes = files.map((file) => file.bytes.length)
    if (tarLength(sizes) > NODE_UPLOAD_CAP_BYTES) return sentNothing(TOO_MUCH)
    const batchId = await batchFor(target, uploadBytes(files.map((file) => ({ path: file.path, size: file.bytes.length }))), signal, () => { count('no-batch') })
    const paths = files.map((file) => file.path)
    const tar = tarOf(files)
    const content = sizes.reduce((sum, size) => sum + size, 0)
    const job = deps.jobs.start(key, { bytes: content, files: files.length, site: undefined, node: target.kind }, async (stop) => await target.node.upload({ tar, batchId, index: hasIndexDocument(paths), error: hasErrorDocument(paths), files, signal: stop }))
    started(job)
    const end = await job.done
    count(end.ok ? (end.afterPause ? 'paused-then-done' : 'done') : 'failed')
    return end.ok ? { verdict: 'ok', reference: end.reference, bytes: end.bytes, files: end.files } : unavailable(FAILED_WORDS[end.because])
  }

  /** What `entry` answers a call that has `ms` to wait: what it came to, or that it goes on. */
  async function answer (entry: Sent, ms: number): Promise<Uploaded> {
    if (entry.settled !== undefined) {
      if (entry.settled.ok) return entry.settled.value
      throw asOrivonError(entry.settled.error)
    }
    const done = await within(entry.flow, ms - REPLY_MARGIN_MS).catch((error: unknown): never => { throw asOrivonError(error) })
    return done ?? { verdict: 'uploading', state: entry.phase() }
  }

  return {
    async upload (call, id) {
      forget()
      const key = Staging.key(call.space, id)
      if (sent.has(key)) return refused()
      const taken = deps.staging.take(call.space, id)
      if (!taken.ok) return taken.why === 'incomplete' ? sentNothing(NOT_WHOLE) : refused()
      const signal = AbortSignal.timeout((deps.ceilingMs ?? 900_000) + 120_000)
      const chosen = deps.chosen?.()
      const target: StagedTarget | undefined = chosen === undefined || chosen.kind === 'builtin' ? { kind: 'builtin', node: deps.node, ready: deps.nodeReady } : chosen.handle
      let job: UploadJob | undefined
      let counted = false
      const count = (outcome: UploadOutcome): void => {
        if (counted) return
        counted = true
        deps.counted?.(outcome, target?.kind ?? chosen?.kind ?? 'builtin')
      }
      const entry: Sent = {
        flow: run(target, taken.bytes, key, signal, (started) => { job = started }, count).then(
          (value) => { count(value.verdict === 'ok' ? 'done' : 'check-refused'); entry.settled = { ok: true, value }; entry.settledAt = deps.now(); return value },
          (error: unknown): never => { count(codeOf(asOrivonError(error)) === 'invalid' ? 'invalid' : 'unavailable'); entry.settled = { ok: false, error }; entry.settledAt = deps.now(); throw error }
        ),
        phase: () => job?.phase() ?? 'sending'
      }
      entry.flow.catch(() => {})
      sent.set(key, entry)
      return await answer(entry, call.ms)
    },
    async status (call, id) {
      forget()
      const entry = sent.get(Staging.key(call.space, id))
      return entry === undefined ? refused() : await answer(entry, call.ms)
    }
  }
}
