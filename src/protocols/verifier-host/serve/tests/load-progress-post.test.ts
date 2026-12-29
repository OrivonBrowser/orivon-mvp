import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOAD_PROGRESS_INTERVAL_MS } from '../../protocol.js'
import type { FetchRoute, FromHost, LoadProgressNotice } from '../../protocol.js'
import { LoadProgress } from '../../../resolution/progress.js'
import { postProgress } from '../load-progress-post.js'

const sent = (post: ReturnType<typeof vi.fn>): LoadProgressNotice[] => post.mock.calls.map(([message]) => message as LoadProgressNotice)

beforeEach(() => { vi.useFakeTimers({ now: 1_700_000_000_000 }) })
afterEach(() => { vi.useRealTimers() })

/** A load over `route` whose steps are told to `post` from now on. */
function postedProgress (host: string, partition: string, post: (message: FromHost) => void, route: FetchRoute = 'direct'): LoadProgress {
  const progress = new LoadProgress()
  postProgress(progress, host, partition, route, post)
  return progress
}

describe('postProgress', () => {
  it('posts the first change at once, as the host, partition and steps of the load', () => {
    const post = vi.fn<(message: FromHost) => void>()
    const progress = postedProgress('vitalik.eth', 'https://vitalik.eth', post)
    progress.open({ stage: 'name', by: 'ENS', label: 'Finding where vitalik.eth points' })
    expect(post).toHaveBeenCalledTimes(1)
    const [message] = sent(post)
    expect(message).toMatchObject({ type: 'load-progress', host: 'vitalik.eth', partition: 'https://vitalik.eth', route: 'direct', steps: { startedAt: 1_700_000_000_000 } })
    expect(message?.steps.steps).toEqual([expect.objectContaining({ stage: 'name', by: 'ENS', state: 'running' })])
  })

  it('says the route the load travels in every message', () => {
    const post = vi.fn<(message: FromHost) => void>()
    const progress = postedProgress('vitalik.eth', 'https://vitalik.eth', post, 'socks5')
    progress.open({ stage: 'name', by: 'ENS', label: 'Finding where vitalik.eth points' }).done()
    progress.end('loaded')
    expect(sent(post).map((message) => message.route)).toEqual(['socks5', 'socks5'])
  })

  it('posts at most two messages for many changes inside one interval: the first and the ending one', () => {
    const post = vi.fn<(message: FromHost) => void>()
    const progress = postedProgress('vitalik.eth', 'https://vitalik.eth', post)
    const step = progress.open({ stage: 'name', by: 'ENS', label: 'Finding' })
    for (let index = 0; index < 50; index++) {
      vi.advanceTimersByTime(1)
      step.report(`${String(index)} blocks`, index / 50)
    }
    expect(post).toHaveBeenCalledTimes(1)
    step.done('Found 1 record')
    progress.end('loaded')
    expect(post).toHaveBeenCalledTimes(2)
    expect(sent(post)[1]?.steps.ended).toBe('loaded')
    expect(sent(post)[1]?.steps.steps[0]).toMatchObject({ state: 'done', detail: 'Found 1 record' })
    vi.advanceTimersByTime(10 * LOAD_PROGRESS_INTERVAL_MS)
    expect(post).toHaveBeenCalledTimes(2)
  })

  it('posts the latest state when the interval ends, once, for changes made inside it', () => {
    const post = vi.fn<(message: FromHost) => void>()
    const progress = postedProgress('vitalik.eth', 'https://vitalik.eth', post)
    const step = progress.open({ stage: 'name', by: 'ENS', label: 'Finding' })
    vi.advanceTimersByTime(100)
    step.report('first')
    vi.advanceTimersByTime(100)
    step.report('second')
    expect(post).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(LOAD_PROGRESS_INTERVAL_MS - 200)
    expect(post).toHaveBeenCalledTimes(2)
    expect(sent(post)[1]?.steps.steps[0]?.detail).toBe('second')
    vi.advanceTimersByTime(10 * LOAD_PROGRESS_INTERVAL_MS)
    expect(post).toHaveBeenCalledTimes(2)
  })

  it('posts a change made after a quiet interval at once', () => {
    const post = vi.fn<(message: FromHost) => void>()
    const progress = postedProgress('vitalik.eth', 'https://vitalik.eth', post)
    const step = progress.open({ stage: 'name', by: 'ENS', label: 'Finding' })
    vi.advanceTimersByTime(LOAD_PROGRESS_INTERVAL_MS * 4)
    step.report('late')
    expect(post).toHaveBeenCalledTimes(2)
  })

  it('never posts the same interval twice and posts nothing once the load ended', () => {
    const post = vi.fn<(message: FromHost) => void>()
    const progress = postedProgress('vitalik.eth', 'https://vitalik.eth', post)
    const step = progress.open({ stage: 'name', by: 'ENS', label: 'Finding' })
    progress.end('failed')
    expect(post).toHaveBeenCalledTimes(2)
    step.report('too late')
    progress.open({ stage: 'content', by: 'IPFS', label: 'Loading' })
    progress.end('loaded')
    vi.advanceTimersByTime(10 * LOAD_PROGRESS_INTERVAL_MS)
    expect(post).toHaveBeenCalledTimes(2)
    expect(sent(post)[1]?.steps.ended).toBe('failed')
  })

  it('does not let a post that throws reach the load, nor stop the later ones', () => {
    const post = vi.fn<(message: FromHost) => void>(() => { throw new Error('the port is closed') })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const progress = postedProgress('vitalik.eth', 'https://vitalik.eth', post)
    expect(() => {
      const step = progress.open({ stage: 'name', by: 'ENS', label: 'Finding' })
      step.done('Found')
      progress.end('loaded')
    }).not.toThrow()
    expect(post).toHaveBeenCalledTimes(2)
    expect(error).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })

  it('holds no timer that would keep the host alive', () => {
    const post = vi.fn<(message: FromHost) => void>()
    const progress = postedProgress('vitalik.eth', 'https://vitalik.eth', post)
    progress.open({ stage: 'name', by: 'ENS', label: 'Finding' }).report('x')
    expect(vi.getTimerCount()).toBe(1)
    progress.end('loaded')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('posts the steps so far at once when it is attached to a load that already has some, then follows it', () => {
    const post = vi.fn<(message: FromHost) => void>()
    const progress = new LoadProgress()
    progress.open({ stage: 'name', by: 'ENS', label: 'Finding' }).done('Found 1 record')
    progress.open({ stage: 'content', by: 'IPFS', label: 'Loading' })
    postProgress(progress, 'vitalik.eth', 'https://vitalik.eth', 'direct', post)
    expect(post).toHaveBeenCalledTimes(1)
    expect(sent(post)[0]?.steps.steps.map((step) => [step.stage, step.state])).toEqual([['name', 'done'], ['content', 'running']])
    progress.end('failed')
    expect(post).toHaveBeenCalledTimes(2)
  })

  it('posts nothing when it is attached to a load that has no step yet, until the first one is listed', () => {
    const post = vi.fn<(message: FromHost) => void>()
    const progress = new LoadProgress()
    postProgress(progress, 'vitalik.eth', 'https://vitalik.eth', 'direct', post)
    expect(post).not.toHaveBeenCalled()
    progress.open({ stage: 'name', by: 'ENS', label: 'Finding' })
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('posts a load that ended before it was attached once, with its end', () => {
    const post = vi.fn<(message: FromHost) => void>()
    const progress = new LoadProgress()
    progress.open({ stage: 'name', by: 'ENS', label: 'Finding' }).failed('no answer')
    progress.end('failed')
    postProgress(progress, 'vitalik.eth', 'https://vitalik.eth', 'direct', post)
    expect(post).toHaveBeenCalledTimes(1)
    expect(sent(post)[0]?.steps.ended).toBe('failed')
    vi.advanceTimersByTime(10 * LOAD_PROGRESS_INTERVAL_MS)
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('sends the message that ends the load at once, and the files counted after it as one message for the interval', () => {
    const post = vi.fn<(message: FromHost) => void>()
    const progress = postedProgress('vitalik.eth', 'https://vitalik.eth', post)
    progress.open({ stage: 'name', by: 'ENS', label: 'Finding' }).done('Found')
    vi.advanceTimersByTime(LOAD_PROGRESS_INTERVAL_MS * 4)
    const before = post.mock.calls.length
    progress.end('loaded')
    expect(post.mock.calls.length - before).toBe(1)
    expect(sent(post).at(-1)?.steps.ended).toBe('loaded')
    const first = progress.file('/a.js')
    vi.advanceTimersByTime(100)
    progress.file('/b.css').received(2048)
    vi.advanceTimersByTime(100)
    first.done()
    expect(post.mock.calls.length - before).toBe(1)
    vi.advanceTimersByTime(LOAD_PROGRESS_INTERVAL_MS)
    expect(post.mock.calls.length - before).toBe(2)
    expect(sent(post).at(-1)?.steps).toMatchObject({ ended: 'loaded', files: { asked: 2, served: 1, failed: 0, bytes: 2048, waiting: '/b.css' } })
    vi.advanceTimersByTime(10 * LOAD_PROGRESS_INTERVAL_MS)
    expect(post.mock.calls.length - before).toBe(2)
  })

  it('posts three file changes within 250 ms after the end as one message, however many bytes come', () => {
    const post = vi.fn<(message: FromHost) => void>()
    const progress = postedProgress('vitalik.eth', 'https://vitalik.eth', post)
    progress.open({ stage: 'name', by: 'ENS', label: 'Finding' }).done('Found')
    progress.end('loaded')
    vi.advanceTimersByTime(LOAD_PROGRESS_INTERVAL_MS)
    const before = post.mock.calls.length
    const one = progress.file('/one.js')
    const two = progress.file('/two.js')
    for (let sent = 1; sent <= 50; sent++) one.received(sent * 1024)
    two.done()
    expect(post.mock.calls.length - before).toBe(1)
    vi.advanceTimersByTime(LOAD_PROGRESS_INTERVAL_MS)
    expect(post.mock.calls.length - before).toBe(2)
    expect(sent(post).at(-1)?.steps.files).toMatchObject({ asked: 2, served: 1, bytes: 50 * 1024 })
  })

  it('leaves a timer for the files only while there is a change to send, and none for ever after the load', () => {
    const post = vi.fn<(message: FromHost) => void>()
    const progress = postedProgress('vitalik.eth', 'https://vitalik.eth', post)
    progress.open({ stage: 'name', by: 'ENS', label: 'Finding' }).done('Found')
    progress.end('loaded')
    progress.file('/a.js').done()
    vi.advanceTimersByTime(10 * LOAD_PROGRESS_INTERVAL_MS)
    expect(vi.getTimerCount()).toBe(0)
  })
})
