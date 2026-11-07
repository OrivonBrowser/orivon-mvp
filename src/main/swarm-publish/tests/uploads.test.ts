import { describe, expect, it } from 'vitest'
import { expectedSeconds, MAX_UPLOAD_SECONDS } from '../../../protocols/swarm-node/upload-clock.js'
import type { PostedReference } from '../node-api.js'
import { UploadJobs } from '../uploads.js'

const REFERENCE = 'ef'.repeat(32)
const META = { bytes: 20_000_000, files: 3, site: 'garden.example' }

function clock (): { now: () => number, advance: (ms: number) => void } {
  let at = 1_000_000
  return { now: () => at, advance: (ms) => { at += ms } }
}

/** An upload the test finishes by hand. */
function pending (): { run: (signal: AbortSignal) => Promise<PostedReference>, end: (result: PostedReference) => void, signalOf: () => AbortSignal | undefined } {
  let finish: (result: PostedReference) => void = () => {}
  let seen: AbortSignal | undefined
  return { run: async (signal) => { seen = signal; return await new Promise<PostedReference>((resolve) => { finish = resolve }) }, end: (result) => { finish(result) }, signalOf: () => seen }
}

describe('a running upload', () => {
  it('is sending at first, and paused once it has run past the time the credit allows', () => {
    const time = clock()
    const jobs = new UploadJobs({ now: time.now })
    const upload = pending()
    const job = jobs.start('k', META, upload.run)
    expect(job.phase()).toBe('sending')
    time.advance(expectedSeconds(META.bytes) * 1000)
    expect(job.phase()).toBe('sending')
    time.advance(60_000)
    expect(job.phase()).toBe('paused')
  })

  it('is one job for one key: a second start joins the first', () => {
    const jobs = new UploadJobs({ now: clock().now })
    const upload = pending()
    const first = jobs.start('k', META, upload.run)
    expect(jobs.running('k')).toBe(first)
    expect(jobs.start('k', META, upload.run)).toBe(first)
    expect(jobs.running('other')).toBeUndefined()
  })

  it('ends done with the reference, remembered for repeat calls, and counted as paused-then-done when it had stalled', async () => {
    const time = clock()
    const jobs = new UploadJobs({ now: time.now })
    const quick = pending()
    const first = jobs.start('quick', META, quick.run)
    quick.end({ ok: true, reference: REFERENCE })
    expect(await first.done).toEqual({ ok: true, reference: REFERENCE, bytes: META.bytes, files: META.files, afterPause: false })
    expect(jobs.finished('quick')).toEqual({ ok: true, reference: REFERENCE, bytes: META.bytes, files: META.files, afterPause: false })
    const slow = pending()
    const second = jobs.start('slow', META, slow.run)
    time.advance(10 * 60_000)
    slow.end({ ok: true, reference: REFERENCE })
    expect(await second.done).toMatchObject({ ok: true, afterPause: true })
  })

  it('ends failed with why, and the failure is handed over once and then forgotten so the next call starts afresh', async () => {
    const jobs = new UploadJobs({ now: clock().now })
    const upload = pending()
    const job = jobs.start('k', META, upload.run)
    upload.end({ ok: false, because: 'no-peer' })
    expect(await job.done).toEqual({ ok: false, because: 'no-peer' })
    expect(jobs.takeFailure('k')).toEqual({ ok: false, because: 'no-peer' })
    expect(jobs.takeFailure('k')).toBeUndefined()
    expect(jobs.finished('k')).toBeUndefined()
    expect(jobs.running('k')).toBeUndefined()
  })

  it('forgets a finished upload after the time it is remembered for', async () => {
    const time = clock()
    const jobs = new UploadJobs({ now: time.now, rememberMs: 10 * 60_000 })
    const upload = pending()
    const job = jobs.start('k', META, upload.run)
    upload.end({ ok: true, reference: REFERENCE })
    await job.done
    time.advance(10 * 60_000 - 1)
    expect(jobs.finished('k')).toBeDefined()
    time.advance(2)
    expect(jobs.finished('k')).toBeUndefined()
  })

  it('is stopped for its time when it runs past the ceiling, and ends as that', async () => {
    const jobs = new UploadJobs({ now: clock().now, ceilingMs: 30 })
    const hung = jobs.start('k', META, async (signal) => await new Promise<PostedReference>((resolve) => { signal.addEventListener('abort', () => { resolve({ ok: false, because: 'ceiling' }) }) }))
    expect(await hung.done).toEqual({ ok: false, because: 'ceiling' })
    expect(MAX_UPLOAD_SECONDS).toBeGreaterThan(0)
  })

  it('ends as unreachable if the request throws, never leaving the job running', async () => {
    const jobs = new UploadJobs({ now: clock().now })
    const job = jobs.start('k', META, async () => { throw new Error('boom') })
    expect(await job.done).toEqual({ ok: false, because: 'unreachable' })
    expect(jobs.running('k')).toBeUndefined()
  })
})

describe('what Settings is shown of the uploads', () => {
  it('lists the newest first with words and the site, and never a content id, a reference or a batch', async () => {
    const time = clock()
    const jobs = new UploadJobs({ now: time.now })
    const a = pending()
    const done = jobs.start('cid-a', { ...META, bytes: 1_000_000 }, a.run)
    a.end({ ok: true, reference: REFERENCE })
    await done.done
    time.advance(1000)
    jobs.start('cid-b', META, pending().run)
    const view = jobs.view()
    expect(view.map((each) => each.phase)).toEqual(['sending', 'done'])
    expect(view[0]?.site).toBe('garden.example')
    expect(view[0]?.words).toContain('Uploading')
    expect(JSON.stringify(view)).not.toMatch(/cid-|efefef/)
  })

  it('tells the person when a change happened, so a page showing it reads it again', async () => {
    let changes = 0
    const jobs = new UploadJobs({ now: clock().now, changed: () => { changes += 1 } })
    const upload = pending()
    const job = jobs.start('k', META, upload.run)
    expect(changes).toBe(1)
    upload.end({ ok: true, reference: REFERENCE })
    await job.done
    expect(changes).toBe(2)
  })

  it('keeps only the newest few', async () => {
    const jobs = new UploadJobs({ now: clock().now })
    for (let at = 0; at < 12; at += 1) {
      const upload = pending()
      const job = jobs.start(`k${String(at)}`, META, upload.run)
      upload.end({ ok: true, reference: REFERENCE })
      await job.done
    }
    expect(jobs.view().length).toBeLessThanOrEqual(5)
  })
})
