import { describe, expect, it } from 'vitest'
import { DEFAULT_READ_LINES, MAX_LISTED_FILES, MAX_READ_BYTES, MAX_READ_LINES } from '../bounds.js'
import { listFiles, readRange } from '../read.js'

const numbered = (count: number, text = 'line'): string => Array.from({ length: count }, (_, index) => `${text} ${String(index + 1)}`).join('\n')
const bytes = (text: string): number => new TextEncoder().encode(text).length

describe('read_file: a range of a file, bounded', () => {
  it('shows a small file whole, with how long it is and that it ends', () => {
    const result = readRange('a.txt', 'one\ntwo\nthree\n', undefined, undefined)
    expect(result).toEqual({ ok: true, words: 'a.txt (3 lines, 14 bytes), lines 1-3:\none\ntwo\nthree\n[end of file]' })
  })

  it('shows the lines asked for and says where to go on', () => {
    const result = readRange('a.txt', numbered(10), 3, 2)
    expect(result).toEqual({ ok: true, words: 'a.txt (10 lines, 70 bytes), lines 3-4:\nline 3\nline 4\n[more: go on from line 5]' })
  })

  it('shows the default number of lines when it is not told how many', () => {
    const result = readRange('a.txt', numbered(DEFAULT_READ_LINES * 2), undefined, undefined)
    expect(result.words).toContain(`lines 1-${String(DEFAULT_READ_LINES)}:`)
    expect(result.words).toContain(`[more: go on from line ${String(DEFAULT_READ_LINES + 1)}]`)
  })

  it('never shows more lines than the most one read may ask for', () => {
    const result = readRange('a.txt', numbered(MAX_READ_LINES * 2, 'x'), 1, 5 * MAX_READ_LINES)
    const shown = Number(/lines 1-(\d+):/.exec(result.words)?.[1])
    expect(shown).toBeLessThanOrEqual(MAX_READ_LINES)
  })

  it('shows fewer lines when they would pass the bytes of one read, and says where to go on', () => {
    const wide = Array.from({ length: MAX_READ_LINES }, (_, index) => `${String(index + 1).padStart(4, '0')}${'w'.repeat(196)}`).join('\n')
    const result = readRange('wide.txt', wide, 1, MAX_READ_LINES)
    expect(result.ok).toBe(true)
    expect(bytes(result.words)).toBeLessThanOrEqual(MAX_READ_BYTES + 400)
    const fit = Math.floor(MAX_READ_BYTES / 201)
    const to = Number(/lines 1-(\d+):/.exec(result.words)?.[1])
    expect(to).toBeGreaterThan(fit - 3)
    expect(to).toBeLessThanOrEqual(fit)
    expect(result.words).toContain(`[more: go on from line ${String(to + 1)}]`)
  })

  it('cuts one line longer than a read at a character boundary, and says so', () => {
    const result = readRange('min.js', `${'€'.repeat(MAX_READ_BYTES)}\nnext`, 1, 5)
    expect(result.ok).toBe(true)
    expect(bytes(result.words)).toBeLessThanOrEqual(MAX_READ_BYTES + 400)
    expect(result.words).toContain('[line 1 is longer than one read and is cut]')
    expect(result.words).toContain('[more: go on from line 2]')
    expect(result.words).not.toContain('�')
  })

  it('refuses a start past the end, and says how long the file is', () => {
    const result = readRange('a.txt', numbered(3), 9, 5)
    expect(result.ok).toBe(false)
    expect(result.words).toContain('only 3 lines')
  })

  it('says an empty file is empty', () => {
    expect(readRange('a.txt', '', undefined, undefined)).toEqual({ ok: true, words: 'a.txt is empty.' })
  })

  it('reads from the first line when told a start that is not a line', () => {
    expect(readRange('a.txt', numbered(3), 0, 1).words).toContain('lines 1-1:')
    expect(readRange('a.txt', numbered(3), -4, 1).words).toContain('lines 1-1:')
    expect(readRange('a.txt', numbered(3), 1.9, 1).words).toContain('lines 1-1:')
  })
})

describe('list_files: the files, by path', () => {
  const files = [{ path: 'site/b.css', bytes: 20 }, { path: 'a.txt', bytes: 5 }, { path: 'site/a.html', bytes: 30 }, { path: 'site2/x.txt', bytes: 1 }]

  it('lists every file by path with its bytes', () => {
    expect(listFiles(files, undefined)).toBe('4 files, 56 bytes:\na.txt (5 bytes)\nsite/a.html (30 bytes)\nsite/b.css (20 bytes)\nsite2/x.txt (1 bytes)')
  })

  it('lists one folder, never a folder whose name only starts the same', () => {
    expect(listFiles(files, 'site')).toBe('2 files in site/, 50 bytes:\nsite/a.html (30 bytes)\nsite/b.css (20 bytes)')
    expect(listFiles(files, 'site/')).toContain('2 files in site/')
  })

  it('says when the workspace or the folder holds nothing', () => {
    expect(listFiles([], undefined)).toBe('The workspace holds no files.')
    expect(listFiles(files, 'missing')).toBe('No files in missing/.')
  })

  it('stops at the bytes of one read and says how many it left out', () => {
    const many = Array.from({ length: MAX_LISTED_FILES * 4 }, (_, index) => ({ path: `${'d'.repeat(50)}/${'f'.repeat(60)}${String(index).padStart(3, '0')}.txt`, bytes: 1 }))
    const words = listFiles(many, undefined)
    expect(bytes(words)).toBeLessThanOrEqual(MAX_READ_BYTES + 200)
    expect(words).toMatch(/\d+ more files? not shown/)
  })
})
