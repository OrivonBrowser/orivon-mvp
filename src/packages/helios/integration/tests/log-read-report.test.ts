import { describe, expect, it, vi } from 'vitest'
import { OFFER_REPORT } from '../../../../integrations/host-offer-wire.js'
import { REPORT_WAIT_MS, logReadReporter } from '../log-read-report.js'
import { logReadOfReport } from '../log-read-counts.js'
import { REPLY_MARGIN_MS } from '../log-reads.js'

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

  it('never throws when the browser does not take a report', async () => {
    const signals: Array<AbortSignal | null | undefined> = []
    await logReadReporter(async (_url, init) => { signals.push(init.signal); throw new Error('the host did not answer') })('ethereum', 'answered')
    expect(signals).toHaveLength(1)
    expect(signals[0]?.aborted).toBe(false)
  })

  it('gives up on a report that is never answered when REPORT_WAIT_MS has passed, and not before', async () => {
    vi.useFakeTimers()
    try {
      let aborted = false
      let done = false
      const report = logReadReporter(async (_url, init) => await new Promise<never>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')) })
      }))
      const ended = (async () => {
        await report('ethereum', 'answered')
        done = true
      })()
      await vi.advanceTimersByTimeAsync(REPORT_WAIT_MS - 1)
      expect([aborted, done]).toEqual([false, false])
      await vi.advanceTimersByTimeAsync(1)
      await ended
      expect([aborted, done]).toEqual([true, true])
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits less than the time a read keeps back for its answer to reach the page, so a report never makes an answer late', () => {
    expect(REPORT_WAIT_MS).toBeLessThan(REPLY_MARGIN_MS)
  })
})
