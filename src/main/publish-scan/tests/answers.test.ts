import { describe, expect, it } from 'vitest'
import { AnswerBook } from '../answers.js'
import { MAX_REMEMBERED_ANSWERS } from '../limits.js'
import type { PublishVerdict } from '../gate.js'

const passed: PublishVerdict = { ok: true, via: 'answered', warnings: [] }

describe('the answers kept for a caller and a content id', () => {
  it('recalls an answer for the caller and the content id it was given for, and for no other pair', () => {
    const book = new AnswerBook()
    book.remember('site:a', 'cid-1', 'publish', passed)
    expect(book.recall('site:a', 'cid-1')).toEqual({ answer: 'publish', verdict: passed })
    expect(book.recall('site:a', 'cid-2')).toBeUndefined()
    expect(book.recall('site:b', 'cid-1')).toBeUndefined()
    expect(book.recall('site:a\ncid', '1')).toBeUndefined()
  })

  it('replaces an answer given again, and forgets everything a caller answered when asked', () => {
    const book = new AnswerBook()
    book.remember('site:a', 'cid-1', 'ask-agent', { ok: false, answer: 'ask-agent', findings: [] })
    book.remember('site:a', 'cid-1', 'publish', passed)
    book.remember('site:a', 'cid-2', 'publish', passed)
    book.remember('site:b', 'cid-1', 'publish', passed)
    expect(book.recall('site:a', 'cid-1')?.answer).toBe('publish')
    book.forget('site:a')
    expect(book.size).toBe(1)
    expect(book.recall('site:b', 'cid-1')).toBeDefined()
  })

  it('keeps at most the bound, letting the oldest go so that it is asked about again', () => {
    const book = new AnswerBook()
    for (let i = 0; i < MAX_REMEMBERED_ANSWERS + 5; i += 1) book.remember('site:a', `cid-${String(i)}`, 'publish', passed)
    expect(book.size).toBe(MAX_REMEMBERED_ANSWERS)
    expect(book.recall('site:a', 'cid-0')).toBeUndefined()
    expect(book.recall('site:a', `cid-${String(MAX_REMEMBERED_ANSWERS + 4)}`)).toBeDefined()
  })

  it('recalls an answer only while the number of partitions the caller has had retired is the one it was given at, since a Delete of the site ends it', () => {
    const book = new AnswerBook()
    book.remember('site:a', 'cid-1', 'publish', passed, 2)
    expect(book.recall('site:a', 'cid-1', 2)).toEqual({ answer: 'publish', verdict: passed })
    expect(book.recall('site:a', 'cid-1', 3)).toBeUndefined()
    expect(book.recall('site:a', 'cid-1')).toBeUndefined()
    book.remember('site:a', 'cid-1', 'exclude', { ok: false, answer: 'exclude', findings: [], exclude: [] }, 3)
    expect(book.recall('site:a', 'cid-1', 3)?.answer).toBe('exclude')
    expect(book.recall('site:a', 'cid-1', 2)).toBeUndefined()
  })

  it('keeps answers given without a count as before: they are for a caller that was never retired', () => {
    const book = new AnswerBook()
    book.remember('site:a', 'cid-1', 'publish', passed)
    expect(book.recall('site:a', 'cid-1')).toBeDefined()
    expect(book.recall('site:a', 'cid-1', 0)).toBeDefined()
  })

  it('forgets every answer at once when cached data is cleared', () => {
    const book = new AnswerBook()
    book.remember('site:a', 'cid-1', 'publish', passed)
    book.remember('site:b', 'cid-2', 'publish', passed, 4)
    book.clear()
    expect(book.size).toBe(0)
    expect(book.recall('site:a', 'cid-1')).toBeUndefined()
    expect(book.recall('site:b', 'cid-2', 4)).toBeUndefined()
  })
})
