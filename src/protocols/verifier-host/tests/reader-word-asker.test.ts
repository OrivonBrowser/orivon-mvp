import { describe, expect, it, vi } from 'vitest'
import type { FromHost } from '../protocol.js'
import { MAX_KEPT_READERS, MAX_PENDING_READERS, READER_ANSWER_KEEP_MS, createReaderWordAsker } from '../reader-word-asker.js'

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
    const waiting = Array.from({ length: MAX_PENDING_READERS }, (_unused, index) => full.counts(`${ROW}-${String(index)}`))
    expect(await full.counts(ROW)).toBe(false)
    expect(post).toHaveBeenCalledTimes(MAX_PENDING_READERS)
    expect(await Promise.all(waiting)).toEqual(Array.from({ length: MAX_PENDING_READERS }, () => false))
  })
})

describe('the host keeping main\'s answer for a row, so a page of many files costs one question a row', () => {
  /** An asker whose clock a spec moves; main answers the question `id` as `answer` says. */
  function keeping () {
    const clock = { at: 1_000 }
    const sent: FromHost[] = []
    const made = createReaderWordAsker({ post: (message) => { sent.push(message) }, timeoutMs: 20, now: () => clock.at })
    const answer = (id: number, row: string, counts: boolean): void => { made.receive({ type: 'reader-word-answer', id, row, counts }) }
    return { ...made, sent, clock, answer }
  }

  it('asks main once for a hundred answers about one row, which all take main\'s word', async () => {
    const { counts, sent, answer } = keeping()
    const answers = Array.from({ length: 100 }, () => counts(ROW))
    expect(sent).toEqual([{ type: 'reader-word', id: 1, row: ROW }])
    answer(1, ROW, true)
    expect(await Promise.all(answers)).toEqual(Array.from({ length: 100 }, () => true))
    expect(await Promise.all(Array.from({ length: 100 }, () => counts(ROW)))).toEqual(Array.from({ length: 100 }, () => true))
    expect(sent).toHaveLength(1)
  })

  it('asks again for a row once the answer has been kept as long as it may be, and about another row at once', async () => {
    const { counts, sent, clock, answer } = keeping()
    const first = counts(ROW)
    answer(1, ROW, true)
    await first
    clock.at += READER_ANSWER_KEEP_MS - 1
    expect(await counts(ROW)).toBe(true)
    expect(sent).toHaveLength(1)
    void counts('another-row')
    expect(sent).toHaveLength(2)
    clock.at += 1
    const later = counts(ROW)
    expect(sent).toHaveLength(3)
    answer(3, ROW, false)
    expect(await later).toBe(false)
  })

  it('drops what it kept when told the person\'s rows or readers changed, and asks main again', async () => {
    const { counts, forget, sent, answer } = keeping()
    const first = counts(ROW)
    answer(1, ROW, true)
    await first
    forget()
    const second = counts(ROW)
    expect(sent).toHaveLength(2)
    answer(2, ROW, false)
    expect(await second).toBe(false)
  })

  it('never keeps an answer main did not give or one that was overtaken by a forget, and never shares an ask a forget overtook with a later one', async () => {
    const { counts, forget, sent, answer } = keeping()
    expect(await counts(ROW)).toBe(false)
    expect(await counts(ROW)).toBe(false)
    expect(sent).toHaveLength(2)
    const overtaken = counts(ROW)
    forget()
    const next = counts(ROW)
    expect(sent).toHaveLength(4)
    answer(3, ROW, true)
    answer(4, ROW, false)
    expect(await overtaken).toBe(true)
    expect(await next).toBe(false)
    expect(await counts(ROW)).toBe(false)
    expect(sent).toHaveLength(4)
  })

  it('asks main afresh for what outlives the read, whatever it kept and whatever is on its way, so a rating moved to Level 1 is seen by the next one', async () => {
    const { counts, countsNow, sent, answer } = keeping()
    const first = counts(ROW)
    answer(1, ROW, true)
    expect(await first).toBe(true)
    // Kept for the files of a page: the rating moved after it, and nothing tells this process.
    expect(await counts(ROW)).toBe(true)
    const now = countsNow(ROW)
    expect(sent).toEqual([{ type: 'reader-word', id: 1, row: ROW }, { type: 'reader-word', id: 2, row: ROW }])
    answer(2, ROW, false)
    expect(await now).toBe(false)
    // What main last said is what the files after it take.
    expect(await counts(ROW)).toBe(false)
    expect(sent).toHaveLength(2)
  })

  it('does not join an ask that was on its way before it, which may be older than a rating that moved', async () => {
    const { counts, countsNow, sent, answer } = keeping()
    const underway = counts(ROW)
    const now = countsNow(ROW)
    expect(sent).toHaveLength(2)
    answer(2, ROW, false)
    answer(1, ROW, true)
    expect(await now).toBe(false)
    expect(await underway).toBe(true)
  })

  it('keeps the answer of the later ask when an earlier one is answered after it, so a rating moved to Level 1 is never put back for a page\'s files by an answer main gave before it moved', async () => {
    const { counts, countsNow, sent, answer } = keeping()
    const earlier = counts(ROW)
    const later = countsNow(ROW)
    expect(sent).toHaveLength(2)
    // Main answers the later question first: the earlier one is answered after, with what the rating was before it moved.
    answer(2, ROW, false)
    expect(await later).toBe(false)
    answer(1, ROW, true)
    expect(await earlier).toBe(true)
    expect(await counts(ROW)).toBe(false)
    expect(sent).toHaveLength(2)
  })

  it('lets an earlier ask\'s no replace the later ask\'s yes: main reads the rating after it has waited, so the earlier no may be the fresher word, and what is kept never says yes on an older answer\'s say-so', async () => {
    const { counts, countsNow, sent, answer } = keeping()
    const earlier = counts(ROW)
    const later = countsNow(ROW)
    expect(sent).toHaveLength(2)
    answer(2, ROW, true)
    expect(await later).toBe(true)
    answer(1, ROW, false)
    expect(await earlier).toBe(false)
    expect(await counts(ROW)).toBe(false)
    expect(sent).toHaveLength(2)
  })

  it('keeps the highest ask number it has seen, so a no from an older ask never lets a yes from an ask between them replace it', async () => {
    const { countsNow, counts, sent, answer } = keeping()
    const first = countsNow(ROW)
    const second = countsNow(ROW)
    const third = countsNow(ROW)
    expect(sent).toHaveLength(3)
    answer(3, ROW, true)
    expect(await third).toBe(true)
    answer(1, ROW, false)
    expect(await first).toBe(false)
    answer(2, ROW, true)
    expect(await second).toBe(true)
    expect(await counts(ROW), 'the kept no stands: the yes of ask 2 is older than the ask 3 whose number the no kept').toBe(false)
    expect(sent).toHaveLength(3)
  })

  it('keeps a no of the latest ask when an older ask is answered yes afterwards', async () => {
    const { countsNow, counts, sent, answer } = keeping()
    const first = countsNow(ROW)
    const second = countsNow(ROW)
    const third = countsNow(ROW)
    answer(3, ROW, false)
    expect(await third).toBe(false)
    answer(2, ROW, true)
    expect(await second).toBe(true)
    answer(1, ROW, true)
    expect(await first).toBe(true)
    expect(await counts(ROW)).toBe(false)
    expect(sent).toHaveLength(3)
  })

  it('keeps the later ask\'s answer when the earlier one is answered first, as it was before', async () => {
    const { counts, countsNow, sent, answer } = keeping()
    const earlier = counts(ROW)
    const later = countsNow(ROW)
    answer(1, ROW, true)
    expect(await earlier).toBe(true)
    answer(2, ROW, false)
    expect(await later).toBe(false)
    expect(await counts(ROW)).toBe(false)
    expect(sent).toHaveLength(2)
  })

  it('counts an afresh ask main does not answer, or that cannot be posted, as a word that does not count, and keeps nothing of it', async () => {
    const { counts, countsNow, sent } = keeping()
    expect(await countsNow(ROW)).toBe(false)
    expect(sent).toHaveLength(1)
    const failing = createReaderWordAsker({ post: () => { throw new Error('the port is closed') }, timeoutMs: 1000 })
    expect(await failing.countsNow(ROW)).toBe(false)
    void counts(ROW)
    expect(sent).toHaveLength(2)
  })

  it('keeps at most as many rows as it can hold', async () => {
    const { counts, sent, answer } = keeping()
    for (let index = 0; index <= MAX_KEPT_READERS; index++) {
      const pending = counts(`row-${String(index)}`)
      answer(index + 1, `row-${String(index)}`, true)
      await pending
    }
    void counts('row-0')
    expect(sent).toHaveLength(MAX_KEPT_READERS + 2)
  })
})
