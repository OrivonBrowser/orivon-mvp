import { describe, expect, it } from 'vitest'
import { OFFER_REPORT } from '../../../../integrations/host-offer-wire.js'
import { REPORT_WAIT_MS, logReadReporter } from '../log-read-report.js'
import { logReadOfReport } from '../log-read-counts.js'

describe('the page telling its package how a read of logs ended', () => {
  it('posts one report to the door of its own host, holding the chain and the outcome and nothing the read asked', async () => {
    const posts: Array<{ url: string, init: RequestInit }> = []
    await logReadReporter(async (url, init) => { posts.push({ url, init }) })('gnosis', 'tooSlow')
    expect(posts).toHaveLength(1)
    const [post] = posts
    expect(post?.url).toBe(OFFER_REPORT)
    expect(post?.init.method).toBe('POST')
    const body = JSON.parse(String(post?.init.body)) as { report: Record<string, string> }
    expect(Object.keys(body)).toEqual(['report'])
    expect(logReadOfReport(body.report)).toEqual({ chain: 'gnosis', outcome: 'tooSlow' })
    expect(Object.keys(body.report)).toHaveLength(2)
  })

  it('gives up on a report after a short wait, and never throws when the browser does not take it', async () => {
    expect(REPORT_WAIT_MS).toBeLessThanOrEqual(5000)
    const signals: Array<AbortSignal | null | undefined> = []
    await logReadReporter(async (_url, init) => { signals.push(init.signal); throw new Error('the host did not answer') })('ethereum', 'answered')
    expect(signals).toHaveLength(1)
    expect(signals[0]?.aborted).toBe(false)
  })
})
