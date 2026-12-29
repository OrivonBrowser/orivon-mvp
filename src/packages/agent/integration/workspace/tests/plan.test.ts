import { describe, expect, it } from 'vitest'
import { MAX_FILE_BYTES, MAX_WORKSPACE_BYTES, MAX_WORKSPACE_FILES } from '../bounds.js'
import { planWrite } from '../plan.js'
import type { HeldFile } from '../plan.js'

const held = (entries: ReadonlyArray<readonly [string, number]>): Map<string, HeldFile> => new Map(entries.map(([path, bytes]) => [path, { bytes }]))

describe('what the workspace holds: the bounds a write is checked against', () => {
  it('names its provisional bounds', () => {
    expect([MAX_WORKSPACE_FILES, MAX_WORKSPACE_BYTES, MAX_FILE_BYTES]).toEqual([100, 2 * 1024 * 1024, 128 * 1024])
  })

  it('accepts a new file and a replacement, and counts the bytes in UTF-8', () => {
    expect(planWrite(held([]), 'a.txt', 'héllo')).toEqual({ ok: true, bytes: 6 })
    expect(planWrite(held([['a.txt', 100]]), 'a.txt', 'x')).toEqual({ ok: true, bytes: 1 })
  })

  it('refuses one file past its bytes, and accepts one at the bound', () => {
    expect(planWrite(held([]), 'a.txt', 'x'.repeat(MAX_FILE_BYTES))).toMatchObject({ ok: true })
    expect(planWrite(held([]), 'a.txt', 'x'.repeat(MAX_FILE_BYTES + 1))).toMatchObject({ ok: false, reason: 'file-too-big' })
    expect(planWrite(held([]), 'a.txt', '€'.repeat(Math.floor(MAX_FILE_BYTES / 3) + 1))).toMatchObject({ ok: false, reason: 'file-too-big' })
  })

  it('refuses a file with a NUL, which is not text', () => {
    expect(planWrite(held([]), 'a.bin', 'a\u0000b')).toMatchObject({ ok: false, reason: 'not-text' })
  })

  it('refuses a new file past the file count, and still accepts a replacement at it', () => {
    const full = held(Array.from({ length: MAX_WORKSPACE_FILES }, (_, index) => [`f${String(index)}.txt`, 1] as const))
    expect(planWrite(full, 'one-more.txt', 'x')).toMatchObject({ ok: false, reason: 'too-many-files' })
    expect(planWrite(full, 'f3.txt', 'changed')).toMatchObject({ ok: true })
  })

  it('refuses a write that would take the workspace past its bytes, counting the file it replaces only once', () => {
    const near = held([['a.txt', MAX_FILE_BYTES], ...Array.from({ length: 14 }, (_, index) => [`b${String(index)}.txt`, MAX_FILE_BYTES] as const)])
    expect(planWrite(near, 'c.txt', 'x'.repeat(MAX_FILE_BYTES))).toMatchObject({ ok: true })
    expect(planWrite(near, 'c.txt', 'x'.repeat(MAX_FILE_BYTES + 1))).toMatchObject({ ok: false, reason: 'file-too-big' })
    const full = held([...Array.from({ length: 16 }, (_, index) => [`b${String(index)}.txt`, MAX_FILE_BYTES] as const)])
    expect(planWrite(full, 'c.txt', 'x')).toMatchObject({ ok: false, reason: 'workspace-full' })
    expect(planWrite(full, 'b3.txt', 'x'.repeat(MAX_FILE_BYTES))).toMatchObject({ ok: true })
  })

  it('refuses a name that differs from another only in letter case, which a file system keeps as one', () => {
    expect(planWrite(held([['Site/Index.html', 5]]), 'site/index.html', 'x')).toMatchObject({ ok: false, reason: 'case-clash' })
    expect(planWrite(held([['Site/Index.html', 5]]), 'Site/Index.html', 'x')).toMatchObject({ ok: true })
  })

  it('refuses a file where a folder is, and a folder where a file is', () => {
    expect(planWrite(held([['site', 5]]), 'site/index.html', 'x')).toMatchObject({ ok: false, reason: 'file-in-the-way' })
    expect(planWrite(held([['site/index.html', 5]]), 'site', 'x')).toMatchObject({ ok: false, reason: 'folder-in-the-way' })
    expect(planWrite(held([['Site', 5]]), 'site/index.html', 'x')).toMatchObject({ ok: false, reason: 'file-in-the-way' })
    expect(planWrite(held([['site/a.txt', 5]]), 'site/b.txt', 'x')).toMatchObject({ ok: true })
    expect(planWrite(held([['site2/a.txt', 5]]), 'site', 'x')).toMatchObject({ ok: true })
  })

  it('gives words for each refusal and never repeats a path', () => {
    const result = planWrite(held([['site', 5]]), 'site/secret-name.html', 'x')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.words).not.toContain('secret-name')
  })
})
