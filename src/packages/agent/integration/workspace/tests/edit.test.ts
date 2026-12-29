import { describe, expect, it } from 'vitest'
import { replaceOnce } from '../edit.js'

describe('edit_file: replace an exact span that occurs once', () => {
  it('replaces the span when it occurs exactly once', () => {
    expect(replaceOnce('<h1>Old</h1>\n<p>Text</p>', '<h1>Old</h1>', '<h1>New</h1>')).toEqual({ ok: true, text: '<h1>New</h1>\n<p>Text</p>' })
  })

  it('can delete a span by replacing it with nothing', () => {
    expect(replaceOnce('keep drop keep', ' drop', '')).toEqual({ ok: true, text: 'keep keep' })
  })

  it('treats the replacement as text and never as a pattern', () => {
    expect(replaceOnce('a.b', '.', '$&$1')).toEqual({ ok: true, text: 'a$&$1b' })
  })

  it('refuses a span that does not occur, and changes nothing', () => {
    const result = replaceOnce('hello world', 'goodbye', 'x')
    expect(result).toMatchObject({ ok: false, reason: 'none', count: 0 })
    expect(result.ok ? '' : result.words).toContain('does not occur')
  })

  it('refuses a span that occurs twice and says how many times', () => {
    const result = replaceOnce('ab ab', 'ab', 'x')
    expect(result).toMatchObject({ ok: false, reason: 'many', count: 2 })
    expect(result.ok ? '' : result.words).toContain('occurs 2 times')
  })

  it('counts a span that overlaps itself every place it starts, so aaa holds aa twice', () => {
    expect(replaceOnce('aaa', 'aa', 'b')).toMatchObject({ ok: false, reason: 'many', count: 2 })
  })

  it('says how many for any number of occurrences', () => {
    const result = replaceOnce('x'.repeat(7), 'x', 'y')
    expect(result.ok ? '' : result.words).toContain('occurs 7 times')
  })

  it('refuses an empty span, which occurs everywhere', () => {
    expect(replaceOnce('abc', '', 'x')).toMatchObject({ ok: false, reason: 'empty' })
  })

  it('refuses a replacement equal to the span, which changes nothing', () => {
    expect(replaceOnce('abc', 'b', 'b')).toMatchObject({ ok: false, reason: 'same' })
  })

  it('matches line breaks and spaces exactly', () => {
    expect(replaceOnce('a\n  b', 'a\nb', 'x')).toMatchObject({ ok: false, reason: 'none' })
    expect(replaceOnce('a\n  b', 'a\n  b', 'x')).toEqual({ ok: true, text: 'x' })
  })
})
