import { describe, expect, it } from 'vitest'
import { bytesText } from '../progress-words.js'

describe('bytesText', () => {
  it.each([
    [0, '0 B'],
    [512, '512 B'],
    [1024, '1 KB'],
    [1536, '1.5 KB'],
    [120 * 1024, '120 KB'],
    [1.2 * 1024 * 1024, '1.2 MB'],
    [1023.6 * 1024, '1 MB'],
    [5 * 1024 ** 3, '5 GB']
  ])('words %d bytes as %s', (bytes, text) => {
    expect(bytesText(bytes)).toBe(text)
  })

  it('reads a number that is not a size as nothing', () => {
    expect(bytesText(-5)).toBe('0 B')
    expect(bytesText(Number.NaN)).toBe('0 B')
    expect(bytesText(Number.POSITIVE_INFINITY)).toBe('0 B')
  })
})
