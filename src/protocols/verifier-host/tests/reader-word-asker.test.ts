import { describe, expect, it, vi } from 'vitest'
import type { FromHost } from '../protocol.js'
import { MAX_PENDING_READERS, createReaderWordAsker } from '../reader-word-asker.js'

const ROW = 'https://reader.example#ipfs@ipfs'

function asker (timeoutMs = 50) {
  const sent: FromHost[] = []
  const made = createReaderWordAsker({ post: (message) => { sent.push(message) }, timeoutMs })
  return { ...made, sent }
}

describe('the host\'s ask of main whether a reader\'s word counts', () => {
  it('posts the row and resolves with main\'s answer for that question alone', async () => {
    const { counts, receive, sent } = asker(1000)
    const first = counts(ROW)
    const second = counts('another-row')
    expect(sent).toEqual([{ type: 'reader-word', id: 1, row: ROW }, { type: 'reader-word', id: 2, row: 'another-row' }])
    receive({ type: 'reader-word-answer', id: 2, row: 'another-row', counts: false })
    receive({ type: 'reader-word-answer', id: 1, row: ROW, counts: true })
    expect(await first).toBe(true)
    expect(await second).toBe(false)
  })

  it('counts an ask main does not answer in time as a word that does not count', async () => {
    const { counts } = asker(10)
    expect(await counts(ROW)).toBe(false)
  })

  it('drops an answer for a question that is not waiting, and an answer that comes after the time', async () => {
    const { counts, receive } = asker(10)
    receive({ type: 'reader-word-answer', id: 99, row: ROW, counts: true })
    expect(await counts(ROW)).toBe(false)
    receive({ type: 'reader-word-answer', id: 1, row: ROW, counts: true })
    const next = counts(ROW)
    receive({ type: 'reader-word-answer', id: 1, row: ROW, counts: true })
    expect(await next).toBe(false)
  })

  it('drops an answer that names another row than the one asked about, so the read counts nothing, and still takes the answer for its own row', async () => {
    const { counts, receive } = asker(40)
    const unanswered = counts(ROW)
    receive({ type: 'reader-word-answer', id: 1, row: 'another-row', counts: true })
    expect(await unanswered).toBe(false)
    const answered = counts(ROW)
    receive({ type: 'reader-word-answer', id: 2, row: 'another-row', counts: true })
    receive({ type: 'reader-word-answer', id: 2, row: ROW, counts: true })
    expect(await answered).toBe(true)
  })

  it('counts an ask that cannot be posted as a word that does not count, and asks no more than it can hold', async () => {
    const failing = createReaderWordAsker({ post: () => { throw new Error('the port is closed') }, timeoutMs: 1000 })
    expect(await failing.counts(ROW)).toBe(false)
    const post = vi.fn()
    const full = createReaderWordAsker({ post, timeoutMs: 20 })
    const waiting = Array.from({ length: MAX_PENDING_READERS }, () => full.counts(ROW))
    expect(await full.counts(ROW)).toBe(false)
    expect(post).toHaveBeenCalledTimes(MAX_PENDING_READERS)
    expect(await Promise.all(waiting)).toEqual(Array.from({ length: MAX_PENDING_READERS }, () => false))
  })
})
