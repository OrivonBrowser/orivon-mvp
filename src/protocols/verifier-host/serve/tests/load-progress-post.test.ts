import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOAD_PROGRESS_INTERVAL_MS } from '../../protocol.js'
import type { FromHost, LoadProgressNotice } from '../../protocol.js'
import { postedProgress } from '../load-progress-post.js'

const sent = (post: ReturnType<typeof vi.fn>): LoadProgressNotice[] => post.mock.calls.map(([message]) => message as LoadProgressNotice)

beforeEach(() => { vi.useFakeTimers({ now: 1_700_000_000_000 }) })
afterEach(() => { vi.useRealTimers() })

describe('postedProgress', () => {
  it('posts the first change at once, as the host, partition and steps of the load', () => {
    const post = vi.fn<(message: FromHost) => void>()
    const progress = postedProgress('vitalik.eth', 'https://vitalik.eth', post)
    progress.open({ stage: 'name', by: 'ENS', label: 'Finding where vitalik.eth points' })
    expect(post).toHaveBeenCalledTimes(1)
    const [message] = sent(post)
    expect(message).toMatchObject({ type: 'load-progress', host: 'vitalik.eth', partition: 'https://vitalik.eth', steps: { startedAt: 1_700_000_000_000 } })
    expect(message?.steps.steps).toEqual([expect.objectContaining({ stage: 'name', by: 'ENS', state: 'running' })])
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
    expect(error.mock.calls.length).toBeLessThanOrEqual(1)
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
})
