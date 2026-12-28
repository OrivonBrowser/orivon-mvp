import { describe, expect, it } from 'vitest'
import { MAX_PATH_CHARS, MAX_PATH_DEPTH, MAX_SEGMENT_CHARS } from '../bounds.js'
import { checkPath, foldKey } from '../paths.js'

const refused = (input: unknown): string | undefined => {
  const result = checkPath(input)
  return result.ok ? undefined : result.reason
}

describe('the paths of the agent\'s workspace', () => {
  it('accepts a relative path of plain names and gives it back', () => {
    expect(checkPath('index.html')).toEqual({ ok: true, path: 'index.html' })
    expect(checkPath('site/css/main.css')).toEqual({ ok: true, path: 'site/css/main.css' })
    expect(checkPath('notes/.hidden-file_2.txt')).toEqual({ ok: true, path: 'notes/.hidden-file_2.txt' })
  })

  it('normalises: one leading ./ goes and the text is composed (NFC)', () => {
    expect(checkPath('./a/b.txt')).toEqual({ ok: true, path: 'a/b.txt' })
    expect(checkPath('cafe\u0301.txt')).toEqual({ ok: true, path: 'caf\u00e9.txt' })
  })

  it('refuses anything that is not text, and an empty path', () => {
    expect(refused(undefined)).toBe('not-text')
    expect(refused(7)).toBe('not-text')
    expect(refused({ toString: () => 'a' })).toBe('not-text')
    expect(refused('')).toBe('empty')
    expect(refused('./')).toBe('empty')
  })

  it('refuses a path that climbs out: .. at the start, in the middle or at the end', () => {
    expect(refused('..')).toBe('dot-segment')
    expect(refused('../secret.txt')).toBe('dot-segment')
    expect(refused('a/../../b')).toBe('dot-segment')
    expect(refused('a/b/..')).toBe('dot-segment')
  })

  it('refuses a . segment that is not the one leading ./', () => {
    expect(refused('a/./b')).toBe('dot-segment')
    expect(refused('.')).toBe('dot-segment')
    expect(refused('././a')).toBe('dot-segment')
    expect(refused('.//a')).toBe('absolute')
  })

  it('refuses every absolute form: a root, a drive, a share and a home', () => {
    expect(refused('/etc/passwd')).toBe('absolute')
    expect(refused('//server/share/a')).toBe('absolute')
    expect(refused('C:/Windows/a')).toBe('drive')
    expect(refused('c:a.txt')).toBe('drive')
    expect(refused('\\\\server\\share')).toBe('backslash')
    expect(refused('\\a')).toBe('backslash')
    expect(refused('a\\b')).toBe('backslash')
  })

  it('refuses an empty segment, which a double or trailing slash makes', () => {
    expect(refused('a//b')).toBe('empty-segment')
    expect(refused('a/')).toBe('empty-segment')
    expect(refused('a/b/')).toBe('empty-segment')
  })

  it('refuses control characters, a NUL and the characters that reorder or hide text', () => {
    expect(refused('a\u0000b')).toBe('control')
    expect(refused('a\nb')).toBe('control')
    expect(refused('a\u007fb')).toBe('control')
    expect(refused('a\u202eb.txt')).toBe('control')
    expect(refused('a\u200bb')).toBe('control')
    expect(refused('a\u2028b')).toBe('control')
    expect(refused('a\u2029b')).toBe('control')
  })

  it('refuses the characters Windows will not keep in a name', () => {
    for (const bad of ['<', '>', '"', '|', '?', '*']) expect(refused(`a${bad}b`), bad).toBe('bad-char')
    expect(refused('dir/a:stream')).toBe('bad-char')
  })

  it('refuses a name Windows keeps as a device, with or without an extension and in any letter case', () => {
    for (const name of ['CON', 'con.txt', 'PRN', 'Aux.tar.gz', 'NUL', 'COM1', 'com9.txt', 'LPT1', 'lpt9', 'CONIN$', 'CONOUT$', 'CLOCK$', 'com0', 'LPT0.txt', 'com\u00b9', 'LPT\u00b2', 'com\u00b3.txt']) {
      expect(refused(name), name).toBe('special-name')
      expect(refused(`site/${name}`), name).toBe('special-name')
    }
    expect(refused('console.txt')).toBeUndefined()
    expect(refused('com10.txt')).toBeUndefined()
  })

  it('refuses a segment that ends with a dot or a space, which Windows drops', () => {
    expect(refused('a.')).toBe('special-name')
    expect(refused('a ')).toBe('special-name')
    expect(refused('dir./a')).toBe('special-name')
    expect(refused('...')).toBe('special-name')
  })

  it('refuses a path or a segment past its length, and one past the depth', () => {
    expect(checkPath('a'.repeat(MAX_SEGMENT_CHARS))).toEqual({ ok: true, path: 'a'.repeat(MAX_SEGMENT_CHARS) })
    expect(refused('a'.repeat(MAX_SEGMENT_CHARS + 1))).toBe('segment-too-long')
    const long = Array.from({ length: 4 }, () => 'b'.repeat(40)).join('/')
    expect(long.length).toBeGreaterThan(MAX_PATH_CHARS)
    expect(refused(long)).toBe('too-long')
    const edge = `${'a'.repeat(60)}/${'b'.repeat(MAX_PATH_CHARS - 61)}`
    expect(edge.length).toBe(MAX_PATH_CHARS)
    expect(checkPath(edge).ok).toBe(true)
    expect(refused(`${edge}b`)).toBe('too-long')
    expect(checkPath(Array.from({ length: MAX_PATH_DEPTH }, () => 'd').join('/')).ok).toBe(true)
    expect(refused(Array.from({ length: MAX_PATH_DEPTH + 1 }, () => 'd').join('/'))).toBe('too-deep')
  })

  it('says in words what was wrong, and never repeats the path it was given', () => {
    const result = checkPath('../../very-secret-name')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.words.length).toBeGreaterThan(20)
      expect(result.words).not.toContain('very-secret-name')
    }
  })

  it('folds letter case, so two names a file system treats as one have one key', () => {
    expect(foldKey('Site/Index.HTML')).toBe(foldKey('site/index.html'))
    expect(foldKey('a/b')).not.toBe(foldKey('a/c'))
  })
})
