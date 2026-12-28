import { describe, expect, it } from 'vitest'
import { CHUNK_TIMEOUT_SECONDS, CREDIT_BURST_BYTES, CREDIT_RATE_BYTES_PER_SECOND, expectedSeconds, failedWords, MAX_UPLOAD_SECONDS, pausedWords, phaseOf, sendingWords } from '../upload-clock.js'

const MB = 1_000_000

describe('how long an upload should take on the credit the peers give', () => {
  it('is the starting time alone while the folder fits in what the peers take at once', () => {
    expect(expectedSeconds(1 * MB)).toBe(expectedSeconds(CREDIT_BURST_BYTES))
    expect(expectedSeconds(0)).toBe(expectedSeconds(CREDIT_BURST_BYTES))
  })

  it('grows with what is past the first burst, at the rate the credit comes back', () => {
    const extra = 40 * MB
    expect(expectedSeconds(CREDIT_BURST_BYTES + extra) - expectedSeconds(CREDIT_BURST_BYTES)).toBeCloseTo(extra / CREDIT_RATE_BYTES_PER_SECOND, 5)
  })

  it('is monotonic', () => {
    let last = 0
    for (const bytes of [0, MB, 7 * MB, 20 * MB, 64 * MB]) {
      expect(expectedSeconds(bytes)).toBeGreaterThanOrEqual(last)
      last = expectedSeconds(bytes)
    }
  })
})

describe('when an upload is called paused', () => {
  it('is sending until the expected time and a grace have passed', () => {
    const expected = expectedSeconds(20 * MB) * 1000
    expect(phaseOf(20 * MB, 0)).toBe('sending')
    expect(phaseOf(20 * MB, expected)).toBe('sending')
    expect(phaseOf(20 * MB, expected * 2 + 30_000)).toBe('paused')
  })

  it('is never called failed by the clock alone before the ceiling', () => {
    expect(phaseOf(20 * MB, MAX_UPLOAD_SECONDS * 1000 - 1)).toBe('paused')
    expect(phaseOf(20 * MB, MAX_UPLOAD_SECONDS * 1000)).toBe('failed')
  })
})

describe('the words an upload is shown in', () => {
  it('says what is being sent and about how long it takes', () => {
    expect(sendingWords(2 * 1024 * 1024)).toContain('2 MB')
    expect(sendingWords(2 * 1024 * 1024)).toMatch(/about|under/)
  })

  it('explains a pause as the network giving credit back, with nothing lost and no failure', () => {
    const words = pausedWords()
    expect(words).toMatch(/credit/)
    expect(words).toMatch(/nothing is lost/i)
    expect(words).not.toMatch(/fail/i)
  })

  it('names the time with no chunk taken that ends an upload as failed', () => {
    expect(CHUNK_TIMEOUT_SECONDS).toBeGreaterThan(0)
    expect(failedWords('no-peer')).toContain(`${String(CHUNK_TIMEOUT_SECONDS)} seconds`)
    expect(failedWords('ceiling')).toContain(`${String(MAX_UPLOAD_SECONDS / 60)} minutes`)
    expect(failedWords('refused')).toMatch(/batch|storage/i)
    expect(failedWords('too-big')).toMatch(/folders/)
    expect(failedWords('unreachable')).toMatch(/Swarm package/)
  })
})
