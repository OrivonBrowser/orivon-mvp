import { describe, expect, it, vi } from 'vitest'
import { OFFER_REPORT } from '../../../../integrations/host-offer-wire.js'
import { REPORTED_UPLOADS, reportOf, sendUploadReport, viewsOf } from '../upload-report.js'
import type { JobView } from '../../publisher/uploads.js'

const view = (over: Partial<JobView> = {}): JobView => ({ phase: 'sending', words: 'Uploading 2 files.', site: undefined, bytes: 5000, files: 2, ...over })

describe('the page\'s report of its uploads', () => {
  it('is flat scalars that read back as the list, newest first, at most the newest few, with no reference', () => {
    const views = Array.from({ length: 7 }, (_unused, at) => view({ words: `upload ${String(at)}`, bytes: at }))
    const report = reportOf(views)
    expect(Object.keys(report).length).toBeLessThanOrEqual(32)
    expect(viewsOf(report)).toHaveLength(REPORTED_UPLOADS)
    expect(viewsOf(report)[1]).toEqual(view({ words: 'upload 1', bytes: 1 }))
    expect(JSON.stringify(report)).not.toMatch(/[0-9a-f]{64}/)
  })

  it('leaves out what is not what it writes', () => {
    expect(viewsOf({ uploads: 2, 'upload.0.phase': 'sneaking', 'upload.0.words': 'x', 'upload.0.bytes': 1, 'upload.0.files': 1 })).toEqual([])
    expect(viewsOf({})).toEqual([])
  })

  it('is posted to the host\'s report door and never throws into the page', async () => {
    const post = vi.fn(async () => new Response(null, { status: 204 }))
    await sendUploadReport([view()], post as unknown as typeof fetch)
    expect(post).toHaveBeenCalledWith(OFFER_REPORT, expect.objectContaining({ method: 'POST' }))
    await expect(sendUploadReport([view()], (async () => { throw new Error('gone') }) as unknown as typeof fetch)).resolves.toBeUndefined()
  })
})
