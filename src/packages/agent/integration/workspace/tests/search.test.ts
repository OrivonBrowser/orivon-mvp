import { describe, expect, it } from 'vitest'
import { MAX_PATTERN_CHARS, MAX_PATTERN_OPEN_REPEATS, MAX_PATTERN_REPEATS, MAX_SEARCH_CHARS, MAX_SEARCH_LINE_CHARS, MAX_SEARCH_MS, MAX_SEARCH_RESULTS } from '../bounds.js'
import { compilePattern, searchFiles } from '../search.js'
import type { SearchFile } from '../search.js'

const refusal = (source: string): string | undefined => {
  const result = compilePattern(source, false)
  return result.ok ? undefined : result.reason
}

const files: SearchFile[] = [
  { path: 'site/index.html', text: '<h1>Hello</h1>\n<p>hello world</p>\n<a href="a.html">A</a>\n' },
  { path: 'site/main.css', text: 'h1 { color: red }\np { margin: 0 }\n' },
  { path: 'notes.txt', text: 'Hello again\nnothing\n' }
]

describe('search_files: the pattern a regular expression may be', () => {
  it('names its provisional bounds', () => {
    expect([MAX_SEARCH_RESULTS, MAX_PATTERN_CHARS, MAX_SEARCH_LINE_CHARS, MAX_SEARCH_CHARS, MAX_SEARCH_MS, MAX_PATTERN_REPEATS, MAX_PATTERN_OPEN_REPEATS]).toEqual([30, 120, 300, 1024 * 1024, 1500, 6, 2])
  })

  it('accepts the patterns people write to find things in a site', () => {
    for (const source of ['foo\\d+', '^<h[1-6]>', 'colou?r', '(ab)+', 'a{2,5}', '\\bword\\b', '[a-z]+@[a-z]+\\.com', 'href="[^"]*"', '(?:png|jpg)$', '.*todo.*', '[(a+)+]', '\\(a+\\)+']) {
      expect(refusal(source), source).toBeUndefined()
    }
  })

  it('refuses an empty pattern and one past its length', () => {
    expect(refusal('')).toBe('empty')
    expect(refusal('a'.repeat(MAX_PATTERN_CHARS))).toBeUndefined()
    expect(refusal('a'.repeat(MAX_PATTERN_CHARS + 1))).toBe('too-long')
  })

  it('refuses a backreference, which can take exponential time', () => {
    expect(refusal('(a+)\\1')).toBe('backreference')
    expect(refusal('(?<n>a)\\k<n>')).toBe('named-group')
    expect(refusal('(a)\\k<x>')).toBe('backreference')
  })

  it('refuses a look-ahead or a look-behind', () => {
    for (const source of ['a(?=b)', 'a(?!b)', '(?<=a)b', '(?<!a)b']) expect(refusal(source), source).toBe('lookaround')
  })

  it('refuses a named group', () => {
    expect(refusal('(?<year>\\d+)')).toBe('named-group')
  })

  it('refuses a group that repeats, or chooses, inside a repeat: the shape of a pattern that never finishes', () => {
    for (const source of ['(a+)+$', '(a*)*b', '(a|b)*c', '(a|b)+c', '(.*)+x', '((a)+b)*', '(a+){2,}', '(a|a){100}b', '(a+){5}']) expect(refusal(source), source).toBe('nested-repeat')
  })

  it('still accepts a group that only chooses or only repeats once, and a group made optional', () => {
    for (const source of ['(a|b)', '(a|b)?', '(a+)?', '(ab)*', '(ab){2,5}', '(?:ab|cd)']) expect(refusal(source), source).toBeUndefined()
  })

  it('refuses a pattern that repeats more than six times, and one that repeats without an end more than twice', () => {
    expect(refusal('a?b?c?d?e?f?')).toBeUndefined()
    expect(refusal('a?b?c?d?e?f?g?')).toBe('too-many-repeats')
    expect(refusal('.*x.*')).toBeUndefined()
    expect(refusal('.*x.*y.*')).toBe('too-many-open-repeats')
    expect(refusal('a+b+c+')).toBe('too-many-open-repeats')
    expect(refusal('a{1,}b{2,}c{3,}')).toBe('too-many-open-repeats')
  })

  it('does not count a lazy mark as another repeat', () => {
    expect(refusal('a*?b*?')).toBeUndefined()
  })

  it('refuses counts and choices that multiply to too many ways to take a line, and accepts the common ones', () => {
    for (const source of ['a{0,100}a{0,100}b', 'a{0,9}a{0,9}a{0,9}a{0,9}b', '(a|a)(a|a)(a|a)(a|a)(a|a)(a|a)(a|a)(a|a)(a|a)(a|a)b', 'a*a*a{0,100}b']) expect(refusal(source), source).toBe('too-many-ways')
    for (const source of ['\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}', '.{0,100}needle', '\\d{4}-\\d{2}-\\d{2}', 'https?://.*\\.(png|jpe?g)', '#[0-9a-f]{3,8}\\b']) expect(refusal(source), source).toBeUndefined()
  })

  it('refuses a count past what a repeat may count', () => {
    expect(refusal('a{100}')).toBeUndefined()
    expect(refusal('a{101}')).toBe('big-repeat')
    expect(refusal('a{1,1000}')).toBe('big-repeat')
    expect(refusal('a{3,')).toBeUndefined()
  })

  it('refuses a pattern the engine cannot read, with words and not a stack', () => {
    for (const source of ['(', 'a)', '[a', '*a', 'a**', '(?i)a']) {
      const result = compilePattern(source, false)
      expect(result.ok, source).toBe(false)
      if (!result.ok) expect(result.words.length, source).toBeGreaterThan(10)
    }
  })

  it('makes a pattern that ignores letter case only when asked', () => {
    const plain = compilePattern('hello', false)
    const loose = compilePattern('hello', true)
    expect(plain.ok && plain.regex.test('HELLO')).toBe(false)
    expect(loose.ok && loose.regex.test('HELLO')).toBe(true)
  })
})

describe('search_files: across the files, bounded', () => {
  const find = (pattern: string, options: { regex?: boolean, ignoreCase?: boolean, files?: SearchFile[], now?: () => number } = {}) =>
    searchFiles(options.files ?? files, { pattern, regex: options.regex === true, ignoreCase: options.ignoreCase === true, now: options.now ?? (() => 0) })

  it('finds a plain string with its file, line and the line', () => {
    const result = find('hello')
    expect(result.ok).toBe(true)
    expect(result.words).toBe('1 match in 1 of 3 files:\nsite/index.html:2: <p>hello world</p>')
  })

  it('ignores letter case only when asked', () => {
    expect(find('hello', { ignoreCase: true }).words).toBe('3 matches in 2 of 3 files:\nnotes.txt:1: Hello again\nsite/index.html:1: <h1>Hello</h1>\nsite/index.html:2: <p>hello world</p>')
  })

  it('reads a plain string as text, never as a pattern', () => {
    expect(find('a.html').words).toBe('1 match in 1 of 3 files:\nsite/index.html:3: <a href="a.html">A</a>')
    expect(find('(').words).toContain('No match')
    expect(find('.*').words).toContain('No match')
  })

  it('finds a pattern when it is asked for as one', () => {
    expect(find('<h[1-6]>', { regex: true }).words).toBe('1 match in 1 of 3 files:\nsite/index.html:1: <h1>Hello</h1>')
  })

  it('says when nothing matched, and in how many files', () => {
    expect(find('zebra').words).toBe('No match in 3 files.')
  })

  it('refuses an empty search, and a pattern the rules refuse, naming the rule and running nothing', () => {
    expect(find('')).toMatchObject({ ok: false })
    const result = find('(a+)+$', { regex: true })
    expect(result.ok).toBe(false)
    expect(result.words).toContain('repeat')
  })

  it('stops at thirty matches, says there are more, and shows the first thirty by path and line', () => {
    const many: SearchFile[] = [{ path: 'a.txt', text: Array.from({ length: 100 }, () => 'match').join('\n') }]
    const result = find('match', { files: many })
    expect(result.words.split('\n').length).toBe(1 + MAX_SEARCH_RESULTS)
    expect(result.words).toContain(`More than ${String(MAX_SEARCH_RESULTS)} matches`)
    expect(result.words).toContain('a.txt:30: match')
    expect(result.words).not.toContain('a.txt:31:')
  })

  it('cuts each match to the characters one shows', () => {
    const long: SearchFile[] = [{ path: 'a.txt', text: `needle ${'x'.repeat(500)}` }]
    const shown = find('needle', { files: long }).words.split('\n')[1] ?? ''
    expect(shown.length).toBeLessThan(130)
    expect(shown.endsWith('...')).toBe(true)
  })

  it('searches only the start of a very long line, and says so', () => {
    const minified: SearchFile[] = [{ path: 'min.js', text: `${'a'.repeat(MAX_SEARCH_LINE_CHARS + 10)}needle` }]
    const result = find('needle', { files: minified })
    expect(result.words).toContain('No match')
    expect(result.words).toContain(`first ${String(MAX_SEARCH_LINE_CHARS)} characters`)
  })

  it('stops when the text searched passes its bound, and says how many files it left', () => {
    const big = 'x'.repeat(10_000)
    const wide: SearchFile[] = Array.from({ length: 200 }, (_, index) => ({ path: `f${String(index).padStart(3, '0')}.txt`, text: Array.from({ length: 10 }, () => big).join('\n') }))
    const result = find('zebra', { files: wide })
    expect(result.words).toMatch(/Searched \d+ of 200 files/)
    expect(result.words).toContain('the rest were not searched')
  })

  it('stops when it has run for its time, and says so', () => {
    let clock = 0
    const slow = () => { clock += MAX_SEARCH_MS / 2; return clock }
    const result = find('zebra', { now: slow })
    expect(result.words).toContain('the rest were not searched')
  })

  it('looks at its time between the lines of one file too', () => {
    let clock = 0
    const slow = () => { clock += MAX_SEARCH_MS / 4; return clock }
    const result = find('needle', { files: [{ path: 'a.txt', text: `${'x\n'.repeat(100)}needle` }], now: slow })
    expect(result.words).toContain('the rest were not searched')
  })

  it('finishes a pattern that is slow only on a long line, because the line is cut', () => {
    const lines: SearchFile[] = [{ path: 'a.txt', text: `${'a'.repeat(50_000)}\n`.repeat(20) }]
    const began = Date.now()
    const result = searchFiles(lines, { pattern: 'a*a*b', regex: true, ignoreCase: false, now: Date.now })
    expect(result.ok).toBe(true)
    expect(Date.now() - began).toBeLessThan(2000)
  })
})
