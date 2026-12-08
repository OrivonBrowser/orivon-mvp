// Uploading a folder a site keeps. The order of the checks is the point, because an upload cannot be taken back and spends storage the person paid
// for: the folder must be the caller's own, the person must have storage with room for it, the check before publishing must pass, the person must
// have said yes, and only then are the files read and sent. A step that says no ends the call with nothing sent. A verdict reaches the caller as the
// function's value, never as an error that varies by reason; what the caller may not ask is `invalid`. The upload itself runs apart from the call that
// began it, because the network may take longer than a call is given: the call answers `uploading` and the same call again joins it.

import { canonicalCid } from '../../../protocols/ipfs/names.js'
import { hasErrorDocument, hasIndexDocument, tarLength, tarOf } from '../../../protocols/swarm-node/site-tar.js'
import { sizeWords } from '../../../protocols/swarm-node/storage-plan.js'
import { NODE_UPLOAD_CAP_BYTES, uploadBytes } from '../../../protocols/swarm-node/upload-plan.js'
import { KEPT_WORDS, listKept, readKept } from './kept-folder.js'
import { pickBatch } from './batch-pick.js'
import type { Notify } from './batch-pick.js'
import { REPLY_MARGIN_MS } from './ports.js'
import type { NodeKind, NodeTarget, PublishCall, PublisherDeps, Uploaded } from './ports.js'
import type { UploadOutcome } from './stats.js'
import { targetOf } from './target.js'
import type { JobEnd, UploadJob } from './uploads.js'
import { asOrivonError, codeOf, refused, unavailable, uploadFailedWords } from './words.js'

/** One upload per caller, folder and node: a folder published through the browser's node is not an answer for a call that chose the person's node. */
const keyOf = (call: PublishCall, cid: string, node: NodeKind): string => `${call.caller}\n${cid}${node === 'own' ? '\nown' : ''}`
const stopped = (): never => unavailable('the call ended before anything was uploaded')

const okOf = (end: Extract<JobEnd, { ok: true }>): Uploaded => ({ verdict: 'ok', reference: end.reference, bytes: end.bytes, files: end.files })

/** Waits for `job` up to `ms`, and says nothing when the time ran out first. */
async function waitFor (job: UploadJob, ms: number): Promise<JobEnd | undefined> {
  if (ms <= 0) return undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const limit = new Promise<void>((resolve) => { timer = setTimeout(resolve, ms) })
    return await Promise.race([job.done, limit.then(() => undefined)])
  } finally {
    clearTimeout(timer)
  }
}

/** How the call is counted in the report: once, by the first place that knows how it ended; an upload that began is counted by its own job. */
interface Tally {
  readonly count: (outcome: UploadOutcome) => void
  readonly handedOver: () => void
}

export function createUploadFlow (deps: PublisherDeps, notify: Notify): (call: PublishCall, cid: string) => Promise<Uploaded> {
  const flows = new Map<string, Promise<Uploaded>>()

  /** What the job's end means to the call that waited for it: the reference, or the failure in words. A failure is told once. */
  function told (key: string, end: JobEnd): Uploaded {
    if (end.ok) return okOf(end)
    deps.jobs.takeFailure(key)
    return unavailable(uploadFailedWords(end.because, end.node))
  }

  async function answer (call: PublishCall, key: string, job: UploadJob): Promise<Uploaded> {
    const end = await waitFor(job, call.ms - REPLY_MARGIN_MS)
    return end === undefined ? { verdict: 'uploading', state: job.phase() } : told(key, end)
  }

  async function begin (call: PublishCall, cid: string, key: string, tally: Tally, target: NodeTarget): Promise<Uploaded> {
    // Ownership first: a caller that no longer keeps the folder is told nothing of an upload of it, whether it ran, is running or failed.
    if (!await deps.keeps(call, cid)) return refused()
    const failed = deps.jobs.takeFailure(key)
    if (failed !== undefined) { tally.handedOver(); return told(key, failed) }
    const done = deps.jobs.finished(key)
    if (done !== undefined) { tally.handedOver(); return okOf(done) }
    const running = deps.jobs.running(key)
    if (running !== undefined) { tally.handedOver(); return await answer(call, key, running) }
    const why = await target.ready()
    if (why !== undefined) return unavailable(why)
    const kept = await deps.readKeptFolder(cid, call)
    if (!kept.ok) return unavailable(kept.words)
    const listed = await listKept(kept.source, call.signal)
    if (!listed.ok) return listed.why === 'cancelled' ? stopped() : unavailable(KEPT_WORDS[listed.why])
    const files = listed.files
    const content = files.reduce((sum, file) => sum + file.size, 0)
    const archive = tarLength(files.map((file) => file.size))
    if (archive > NODE_UPLOAD_CAP_BYTES) return unavailable(`This folder is ${sizeWords(archive)} as an upload and the node takes at most ${sizeWords(NODE_UPLOAD_CAP_BYTES)} at once. Take some files out and try again.`)
    const needed = uploadBytes(files)
    const none = (): void => { tally.count('no-batch') }
    const batch = await pickBatch(target, notify, call, needed, none)
    const held = await deps.confirmUpload(call, { cid, origin: call.origin, files: files.length, batchId: batch.batchId, bytes: needed, roomBytes: batch.roomBytes, secondsLeft: batch.secondsLeft, ...(target.shown === undefined ? {} : { ownNode: target.shown }) }, target)
    if (held !== undefined) {
      tally.count(held.verdict === 'declined' ? 'declined' : 'gate-refused')
      return held
    }
    // The person may have taken a while: the batch they said yes to must still take it.
    await pickBatch(target, notify, call, needed, none, batch.batchId)
    const read = await readKept(kept.source, files, call.signal)
    if (!read.ok) return read.why === 'cancelled' ? stopped() : unavailable(KEPT_WORDS[read.why])
    const paths = read.files.map((file) => file.path)
    const tar = tarOf(read.files)
    if (call.signal.aborted) return stopped()
    const job = deps.jobs.start(key, { bytes: content, files: files.length, site: call.origin, node: target.kind }, async (signal) => {
      const posted = await target.node.upload({ tar, batchId: batch.batchId, index: hasIndexDocument(paths), error: hasErrorDocument(paths), files: read.files, signal })
      // Kept before the job ends, so a caller that has the reference can point a feed at it at once.
      if (posted.ok) await deps.feeds.noteUploaded(call.caller, posted.reference).catch(() => false)
      return posted
    })
    tally.handedOver()
    void job.done.then((end) => { deps.stats.uploaded(end.ok ? (end.afterPause ? 'paused-then-done' : 'done') : 'failed', target.kind) }).catch((error: unknown) => { console.error('[swarm-publish] counting an upload failed:', error) })
    return await answer(call, key, job)
  }

  return async (call, raw) => {
    const target = targetOf(deps)
    const cid = canonicalCid(raw)
    if (cid === undefined) {
      deps.stats.uploaded('invalid', target.kind)
      return refused()
    }
    const key = keyOf(call, cid, target.kind)
    const running = flows.get(key)
    if (running !== undefined) return await running
    let counted = false
    const tally: Tally = {
      count: (outcome) => { if (!counted) { counted = true; deps.stats.uploaded(outcome, target.kind) } },
      handedOver: () => { counted = true }
    }
    const flow = begin(call, cid, key, tally, target).catch((error: unknown): never => {
      const ended = asOrivonError(error)
      tally.count(codeOf(ended) === 'invalid' ? 'invalid' : call.signal.aborted ? 'stopped' : 'unavailable')
      throw ended
    }).finally(() => { flows.delete(key) })
    flows.set(key, flow)
    return await flow
  }
}
