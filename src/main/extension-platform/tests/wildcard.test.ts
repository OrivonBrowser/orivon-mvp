import { describe, expect, it } from 'vitest'
import { wildcardMatches } from '../wildcard.js'

describe('wildcardMatches', () => {
  it.each([
    ['sandbox.html', 'sandbox.html', true],
    ['sandbox.html', 'sandbox.htm', false],
    ['*', '', true],
    ['', '', true],
    ['', 'a', false],
    ['a*', 'a', true],
    ['*.html', 'a/b.html', true],
    ['a*c', 'abcbc', true],
    ['a*b*c', 'a-b-b-c', true],
    ['a*b*c', 'a-c-b', false],
    ['ab*ab', 'ab', false],
    ['**x**', 'x', true],
    ['a.c', 'abc', false],
    ['*Inbox*', 'Inbox (3) - Mail', true],
    ['Inbox', 'Inbox (3) - Mail', false],
    ['a*b', 'a\nb', true],
    ['a*b*c', 'abbc', true],
    ['*b*b', 'ab', false],
    ['**', '', true]
  ])('%j against %j: %s', (pattern, text, matches) => {
    expect(wildcardMatches(pattern, text)).toBe(matches)
  })

  it.each([
    ['many stars', 'a*'.repeat(200) + 'b', 'a'.repeat(20_000)],
    ['one long piece', `*${'a'.repeat(5000)}b*`, 'a'.repeat(100_000)]
  ])('answers a long near miss at once: %s', (_name, pattern, text) => {
    const started = performance.now()
    expect(wildcardMatches(pattern, text)).toBe(false)
    expect(performance.now() - started).toBeLessThan(500)
  })
})
