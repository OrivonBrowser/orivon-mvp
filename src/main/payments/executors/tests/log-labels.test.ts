// A log line names a thing by an index local to the launch, never by what could trace the person to a payment.
import { describe, expect, it } from 'vitest'
import { createLabels } from '../log-labels.js'

describe('the labels of the things a log line speaks of', () => {
  it('number the things in the order they were first named, and give one thing one label', () => {
    const label = createLabels('send')
    const first = 'ab'.repeat(32)
    const second = 'cd'.repeat(32)
    expect(label(first)).toBe('send #1')
    expect(label(second)).toBe('send #2')
    expect(label(first)).toBe('send #1')
    expect(label(second)).toBe('send #2')
  })

  it('do not carry the key they were made for', () => {
    const label = createLabels('swap')
    const key = 'bc1qexampleaddressexampleaddressexample'
    expect(label(key)).not.toContain(key)
    expect(label(key)).toMatch(/^swap #\d+$/)
  })

  it('count each kind apart and each set of labels apart', () => {
    const sends = createLabels('send')
    const swaps = createLabels('swap')
    expect(sends('a')).toBe('send #1')
    expect(swaps('a')).toBe('swap #1')
    expect(createLabels('send')('b')).toBe('send #1')
  })
})
