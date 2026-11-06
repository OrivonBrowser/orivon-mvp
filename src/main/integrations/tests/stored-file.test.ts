import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { SUMMARY_CHARS } from '../../diagnostics/problem-notes.js'
import { blockedStoredFiles, copyBeside, corruptCopiesOf, isStoredFileBlocked, readStoredFile } from '../stored-file.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'

const folder = (): string => mkdtempSync(join(tmpdir(), 'orivon-stored-file-'))

describe('a file that cannot be used', () => {
  it('is copied beside itself, and a second unusable file does not overwrite the first copy', () => {
    const dir = folder()
    const path = join(dir, 'grants.json')
    writeFileSync(path, '{ first')
    expect(readStoredFile(path, 1, () => {})).toEqual({ kind: 'unreadable', kept: true })
    writeFileSync(path, '{ second')
    expect(readStoredFile(path, 1, () => {})).toEqual({ kind: 'unreadable', kept: true })
    const copies = readdirSync(dir).filter((name) => name !== 'grants.json').sort()
    expect(copies).toEqual(['grants.json.corrupt', 'grants.json.corrupt-1'])
    expect(readFileSync(join(dir, 'grants.json.corrupt'), 'utf8')).toBe('{ first')
    expect(readFileSync(join(dir, 'grants.json.corrupt-1'), 'utf8')).toBe('{ second')
  })

  it('has its copies listed newest first, and none when there is none', () => {
    const dir = folder()
    const path = join(dir, 'grants.json')
    expect(corruptCopiesOf(path)).toEqual([])
    for (const text of ['{ first', '{ second', '{ third']) {
      writeFileSync(path, text)
      readStoredFile(path, 1, () => {})
    }
    const base = Date.now()
    ;[`${path}.corrupt`, `${path}.corrupt-1`, `${path}.corrupt-2`].forEach((copy, at) => { utimesSync(copy, new Date(base + at * 1000), new Date(base + at * 1000)) })
    expect(corruptCopiesOf(path)).toEqual([`${path}.corrupt-2`, `${path}.corrupt-1`, `${path}.corrupt`])
    expect(readFileSync(corruptCopiesOf(path)[0] ?? '', 'utf8')).toBe('{ third')
  })

  it('is not copied again when a copy of the same bytes is there: the copy is not written to', () => {
    const dir = folder()
    const path = join(dir, 'grants.json')
    writeFileSync(path, '{ same')
    readStoredFile(path, 1, () => {})
    const long = new Date(Date.now() - 86_400_000)
    utimesSync(`${path}.corrupt`, long, long)
    const before = statSync(`${path}.corrupt`).mtimeMs
    expect(readStoredFile(path, 1, () => {})).toEqual({ kind: 'unreadable', kept: true })
    expect(readdirSync(dir).sort()).toEqual(['grants.json', 'grants.json.corrupt'])
    expect(statSync(`${path}.corrupt`).mtimeMs).toBe(before)
  })

  it('is copied to the next name when a folder stands at the first, and when a file there is the same size and other bytes', () => {
    const dir = folder()
    const path = join(dir, 'grants.json')
    mkdirSync(`${path}.corrupt`)
    writeFileSync(`${path}.corrupt-1`, '{ abcd')
    writeFileSync(path, '{ wxyz')
    expect(readStoredFile(path, 1, () => {})).toEqual({ kind: 'unreadable', kept: true })
    expect(readFileSync(`${path}.corrupt-2`, 'utf8')).toBe('{ wxyz')
    expect(readFileSync(`${path}.corrupt-1`, 'utf8')).toBe('{ abcd')
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('is copied to the next name when the first copy cannot be read', () => {
    const dir = folder()
    const path = join(dir, 'grants.json')
    writeFileSync(`${path}.corrupt`, '{ old')
    chmodSync(`${path}.corrupt`, 0o000)
    writeFileSync(path, '{ new')
    expect(readStoredFile(path, 1, () => {})).toEqual({ kind: 'unreadable', kept: true })
    expect(readFileSync(`${path}.corrupt-1`, 'utf8')).toBe('{ new')
    chmodSync(`${path}.corrupt`, 0o600)
  })

  it('is left alone, with no copy, when the room for copies is used up, and stays blocked for the run', () => {
    const dir = folder()
    const path = join(dir, 'grants.json')
    for (let n = 0; n < 64; n += 1) writeFileSync(`${path}.corrupt${n === 0 ? '' : `-${String(n)}`}`, `taken ${String(n)}`)
    writeFileSync(path, '{ new')
    expect(isStoredFileBlocked(path)).toBe(false)
    expect(readStoredFile(path, 1, () => {})).toEqual({ kind: 'unreadable', kept: false })
    expect(readdirSync(dir)).toHaveLength(65)
    expect(isStoredFileBlocked(path)).toBe(true)
    expect(blockedStoredFiles()).toContain(path)
    writeFileSync(path, JSON.stringify({ version: 1 }))
    expect(readStoredFile(path, 1, () => {}).kind).toBe('read')
    expect(isStoredFileBlocked(path)).toBe(true)
  })

  it('says in the log that the file is not valid JSON and where, and quotes none of its text', () => {
    const dir = folder()
    mkdirSync(dir, { recursive: true })
    const path = join(dir, 'grants.json')
    writeFileSync(path, 'SECRET-LABEL-0123456789 not json')
    const lines: string[] = []
    readStoredFile(path, 1, (line) => { lines.push(line) })
    expect(lines.join('\n')).toMatch(/SyntaxError/)
    expect(lines.join('\n')).not.toContain('SECRET')
  })
})

describe('a file that is neither read nor copied', () => {
  const notes: NewProblem[] = []
  afterEach(() => { setProblemNoter(() => undefined); notes.length = 0 })

  it('reaches the problems path of a report once, with fixed words and the name of the file only', () => {
    setProblemNoter((problem) => { notes.push(problem); return 'id' })
    const dir = folder()
    const path = join(dir, 'grants.json')
    for (let n = 0; n < 64; n += 1) writeFileSync(`${path}.corrupt${n === 0 ? '' : `-${String(n)}`}`, `taken ${String(n)}`)
    writeFileSync(path, '{ new')
    readStoredFile(path, 1, () => {})
    readStoredFile(path, 1, () => {})
    expect(notes).toHaveLength(1)
    expect(notes[0]?.area).toBe('integration')
    expect(notes[0]?.code).toBe('stored-file-blocked')
    expect(notes[0]?.summary).not.toContain(dir)
    expect(notes[0]?.detail).toContain('grants.json')
    expect(notes[0]?.detail).not.toContain(dir)
  })

  it('gives a way out and claims nothing about what a store writes, since a store that does not ask is not held back by it', () => {
    setProblemNoter((problem) => { notes.push(problem); return 'id' })
    const dir = folder()
    const path = join(dir, 'releases-owed.json')
    for (let n = 0; n < 64; n += 1) writeFileSync(`${path}.corrupt${n === 0 ? '' : `-${String(n)}`}`, `taken ${String(n)}`)
    writeFileSync(path, '{ new')
    readStoredFile(path, 1, () => {})
    expect(notes[0]?.summary).toMatch(/Restart Orivon/)
    expect(notes[0]?.summary).toMatch(/move the file out of your profile folder/)
    expect(notes[0]?.summary?.length).toBeLessThanOrEqual(SUMMARY_CHARS)
    expect(notes[0]?.summary).not.toMatch(/writes nothing|nothing is written|leaves it as it is/)
  })

  it('reaches it for a file too large to read, and not for a file that a caller reads without keeping a copy', () => {
    setProblemNoter((problem) => { notes.push(problem); return 'id' })
    const dir = folder()
    const large = join(dir, 'large.json')
    writeFileSync(large, 'x'.repeat(8 * 1024 * 1024 + 1))
    expect(readStoredFile(large, 1, () => {})).toEqual({ kind: 'unreadable', kept: false })
    expect(notes.map((note) => note.code)).toEqual(['stored-file-blocked'])
    const plain = join(dir, 'plain.json')
    writeFileSync(plain, '{ broken')
    expect(readStoredFile(plain, 1, () => {}, { setAside: false })).toEqual({ kind: 'unreadable', kept: false })
    expect(isStoredFileBlocked(plain)).toBe(false)
    expect(notes).toHaveLength(1)
  })

  it('is not blocked when a copy was made', () => {
    const dir = folder()
    const path = join(dir, 'grants.json')
    writeFileSync(path, '{ broken')
    readStoredFile(path, 1, () => {})
    expect(isStoredFileBlocked(path)).toBe(false)
  })
})

describe('a copy kept beside a file', () => {
  it('is named by the prefix and the stamp, leaves the file where it is, and is the copy again when the same bytes stand beside the file', () => {
    const dir = folder()
    const path = join(dir, 'keys.json')
    writeFileSync(path, 'first')
    expect(copyBeside(path, 'keys.json.unreadable-', '7')).toBe('keys.json.unreadable-7')
    expect(copyBeside(path, 'keys.json.unreadable-', '8')).toBe('keys.json.unreadable-7')
    expect(readFileSync(path, 'utf8')).toBe('first')
    expect(readdirSync(dir).sort()).toEqual(['keys.json', 'keys.json.unreadable-7'])
  })

  it('never overwrites a copy of other bytes: the same stamp gets a number, and a file larger than a store keeps is not copied', () => {
    const dir = folder()
    const path = join(dir, 'keys.json')
    writeFileSync(path, 'first')
    copyBeside(path, 'keys.json.unreadable-', '7')
    writeFileSync(path, 'second')
    expect(copyBeside(path, 'keys.json.unreadable-', '7')).toBe('keys.json.unreadable-7-1')
    expect(readFileSync(join(dir, 'keys.json.unreadable-7'), 'utf8')).toBe('first')
    expect(readFileSync(join(dir, 'keys.json.unreadable-7-1'), 'utf8')).toBe('second')
    writeFileSync(path, 'x'.repeat(8 * 1024 * 1024 + 1))
    expect(() => copyBeside(path, 'keys.json.unreadable-', '9')).toThrow(/too large/)
  })

  it('throws, and writes nothing, when the copies beside the file are used up', () => {
    const dir = folder()
    const path = join(dir, 'keys.json')
    for (let n = 0; n < 64; n += 1) writeFileSync(`${path}.unreadable-${String(n)}`, `taken ${String(n)}`)
    writeFileSync(path, 'new')
    expect(() => copyBeside(path, 'keys.json.unreadable-', '70')).toThrow(/used up/)
    expect(readdirSync(dir)).toHaveLength(65)
  })
})
