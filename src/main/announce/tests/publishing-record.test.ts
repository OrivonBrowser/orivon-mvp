import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PUBLISHING_RECORD_FILE, publishingRecordIn } from '../publishing-record.js'

let dir: string
let path: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-publishing-record-'))
  path = join(dir, PUBLISHING_RECORD_FILE)
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const copies = (): string[] => readdirSync(dir).filter((name) => name.startsWith(`${PUBLISHING_RECORD_FILE}.unreadable`)).sort()

describe('the record that says the node held something the last time it was asked', () => {
  it('reads as not held, and not blocked, before anything is recorded', () => {
    expect(publishingRecordIn(dir).read()).toEqual({ held: false, blocked: false })
  })

  it('keeps what was recorded for the next run, whole or not at all', () => {
    const record = publishingRecordIn(dir)
    expect(record.write(true)).toBe(true)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 1, held: true })
    expect(publishingRecordIn(dir).read()).toEqual({ held: true, blocked: false })
    expect(record.write(false)).toBe(true)
    expect(publishingRecordIn(dir).read()).toEqual({ held: false, blocked: false })
    expect(readdirSync(dir)).toEqual([PUBLISHING_RECORD_FILE])
  })

  it('writes nothing when the value did not change', () => {
    const record = publishingRecordIn(dir)
    expect(record.write(false)).toBe(true)
    expect(existsSync(path)).toBe(false)
    record.write(true)
    const before = readFileSync(path, 'utf8')
    expect(record.write(true)).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe(before)
  })

  it('carries a member this build does not know when it writes the ones it does', () => {
    writeFileSync(path, JSON.stringify({ version: 1, held: true, later: { note: 'x' } }))
    const record = publishingRecordIn(dir)
    expect(record.read()).toEqual({ held: true, blocked: false })
    expect(record.write(false)).toBe(true)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 1, held: false, later: { note: 'x' } })
  })

  describe('a file that is not JSON', () => {
    it('reads as not held, is copied byte for byte before anything is written over it, and then starts over', () => {
      const damaged = Buffer.from([0x7b, 0x7b, 0xff, 0xfe, 0x00, 0x41])
      writeFileSync(path, damaged)
      const record = publishingRecordIn(dir)
      expect(record.read()).toEqual({ held: false, blocked: false })
      expect(copies()).toEqual([`${PUBLISHING_RECORD_FILE}.unreadable`])
      expect(readFileSync(join(dir, copies()[0] ?? ''))).toEqual(damaged)
      expect(record.write(true)).toBe(true)
      expect(publishingRecordIn(dir).read()).toEqual({ held: true, blocked: false })
      expect(readFileSync(join(dir, copies()[0] ?? ''))).toEqual(damaged)
    })

    it('keeps the copy of an earlier file when another is set aside, rather than writing over it', () => {
      writeFileSync(`${path}.unreadable`, 'first')
      writeFileSync(path, 'second {')
      publishingRecordIn(dir).read()
      expect(copies()).toHaveLength(2)
      expect(readFileSync(`${path}.unreadable`, 'utf8')).toBe('first')
      expect(readFileSync(join(dir, copies()[1] ?? ''), 'utf8')).toBe('second {')
    })

    it('is blocked, and left as it is, when no copy of it can be made', () => {
      writeFileSync(path, 'not json')
      for (let index = 0; index < 8; index++) writeFileSync(index === 0 ? `${path}.unreadable` : `${path}.unreadable.${String(index)}`, 'taken')
      const record = publishingRecordIn(dir)
      expect(record.read()).toEqual({ held: false, blocked: true })
      expect(record.write(true)).toBe(false)
      expect(readFileSync(path, 'utf8')).toBe('not json')
    })
  })

  describe.each([
    ['a version this build does not know', JSON.stringify({ version: 2, held: true, other: 1 })],
    ['no version', JSON.stringify({ held: true })],
    ['a value that is not a boolean', JSON.stringify({ version: 1, held: 'yes' })],
    ['an array', '[true]'],
    ['null', 'null'],
    ['a number', '1']
  ])('a file that is JSON of %s', (_name, text) => {
    it('reads as not held, is copied, is blocked and is never written over', () => {
      writeFileSync(path, text)
      const record = publishingRecordIn(dir)
      expect(record.read()).toEqual({ held: false, blocked: true })
      expect(copies()).toHaveLength(1)
      expect(readFileSync(join(dir, copies()[0] ?? ''), 'utf8')).toBe(text)
      expect(record.write(true)).toBe(false)
      expect(record.write(false)).toBe(false)
      expect(readFileSync(path, 'utf8')).toBe(text)
      expect(publishingRecordIn(dir).read()).toEqual({ held: false, blocked: true })
      expect(copies()).toHaveLength(1)
    })
  })

  it('is blocked by a file past the size it reads, and writes nothing over it', () => {
    const big = JSON.stringify({ version: 1, held: true, pad: 'x'.repeat(8192) })
    writeFileSync(path, big)
    const record = publishingRecordIn(dir)
    expect(record.read()).toEqual({ held: false, blocked: true })
    expect(record.write(true)).toBe(false)
    expect(readFileSync(path, 'utf8')).toBe(big)
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('is blocked by a file it cannot read, and writes nothing over it', () => {
    writeFileSync(path, JSON.stringify({ version: 1, held: true }))
    chmodSync(path, 0o000)
    const record = publishingRecordIn(dir)
    expect(record.read()).toEqual({ held: false, blocked: true })
    expect(record.write(false)).toBe(false)
    chmodSync(path, 0o600)
    expect(readFileSync(path, 'utf8')).toBe(JSON.stringify({ version: 1, held: true }))
  })

  it('says it was not kept when the folder cannot be written, and does not throw', () => {
    rmSync(dir, { recursive: true, force: true })
    writeFileSync(dir, 'a file where the folder should be')
    const record = publishingRecordIn(dir)
    expect(record.read()).toEqual({ held: false, blocked: false })
    expect(record.write(true)).toBe(false)
    rmSync(dir, { force: true })
  })
})
