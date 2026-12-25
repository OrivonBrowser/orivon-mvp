import { describe, expect, it } from 'vitest'
import { shortenAddress } from '../address.js'

describe('shortening an address for a sheet', () => {
  it('leaves a short address whole', () => {
    expect(shortenAddress('https://a.test/x', 52)).toBe('https://a.test/x')
    expect(shortenAddress('x'.repeat(52), 52)).toBe('x'.repeat(52))
  })

  it('cuts the path before the site\'s name', () => {
    const short = shortenAddress(`https://example.com/${'p/'.repeat(60)}end.html`, 52)
    expect(short).toHaveLength(52)
    expect(short.startsWith('https://example.com/')).toBe(true)
  })

  it('keeps the end of a long host, which names the site', () => {
    const short = shortenAddress(`https://www.library.example.org.${'a'.repeat(30)}.hosting.example/books/page.html`, 52)
    expect([...short].length).toBeLessThanOrEqual(52)
    expect(short.endsWith('.hosting.example')).toBe(true)
  })

  it('never splits a character made of two code units', () => {
    const short = shortenAddress('\u{1F600}'.repeat(100), 10)
    expect([...short].length).toBeLessThanOrEqual(10)
    expect(short).not.toMatch(/\p{Surrogate}/u)
  })
})
