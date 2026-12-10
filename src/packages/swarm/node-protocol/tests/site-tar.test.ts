import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ERROR_DOCUMENT, hasErrorDocument, hasIndexDocument, INDEX_DOCUMENT, MAX_PATH_BYTES, pathProblem, tarLength, tarOf } from '../site-tar.js'
import type { TarFile } from '../site-tar.js'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const file = (path: string, body: string | Uint8Array = 'x'): TarFile => ({ path, bytes: typeof body === 'string' ? text(body) : body })
const field = (block: Uint8Array, from: number, to: number): string => new TextDecoder().decode(block.subarray(from, to)).replace(/\0.*$/s, '')

interface Entry { readonly path: string, readonly size: number, readonly type: string, readonly mode: string, readonly mtime: number, readonly body: Uint8Array, readonly checksumOk: boolean }

/** A reader written apart from the writer: every field of every header, the checksum recomputed, and the trailing blocks counted. */
function readTar (archive: Uint8Array): { entries: Entry[], trailing: number } {
  const entries: Entry[] = []
  let at = 0
  while (at + 512 <= archive.length) {
    const block = archive.subarray(at, at + 512)
    if (block.every((byte) => byte === 0)) break
    const size = parseInt(field(block, 124, 136), 8)
    const stored = parseInt(field(block, 148, 156), 8)
    const blank = block.slice()
    blank.fill(0x20, 148, 156)
    const sum = blank.reduce((total, byte) => total + byte, 0)
    const name = field(block, 0, 100)
    const prefix = field(block, 345, 500)
    entries.push({
      path: prefix === '' ? name : `${prefix}/${name}`,
      size,
      type: field(block, 156, 157),
      mode: field(block, 100, 108),
      mtime: parseInt(field(block, 136, 148), 8),
      body: archive.subarray(at + 512, at + 512 + size),
      checksumOk: sum === stored && field(block, 257, 262) === 'ustar'
    })
    at += 512 + Math.ceil(size / 512) * 512
  }
  return { entries, trailing: (archive.length - at) / 512 }
}

describe('the archive of a folder', () => {
  it('holds one regular file per path, with its bytes, in the order of the paths', () => {
    const archive = tarOf([file('b/two.txt', 'second'), file('index.html', '<h1>hi</h1>'), file('a.css', 'body{}')])
    const { entries } = readTar(archive)
    expect(entries.map((entry) => entry.path)).toEqual(['a.css', 'b/two.txt', 'index.html'])
    expect(entries.map((entry) => new TextDecoder().decode(entry.body))).toEqual(['body{}', 'second', '<h1>hi</h1>'])
    expect(entries.every((entry) => entry.type === '0' && entry.checksumOk)).toBe(true)
  })

  it('is the same bytes for the same folder however the files were listed, so the same reference', () => {
    const files = [file('z.txt', 'z'), file('a/b.txt', 'b'), file('index.html', 'i')]
    expect(tarOf(files)).toEqual(tarOf([...files].reverse()))
  })

  it('carries no owner, no time and no mode beyond the fixed ones', () => {
    const { entries } = readTar(tarOf([file('index.html', 'i')]))
    expect(entries[0]?.mode).toBe('0000644')
    expect(entries[0]?.mtime).toBe(0)
  })

  it('pads every body to a whole block and ends with two empty blocks', () => {
    for (const size of [0, 1, 511, 512, 513, 1500]) {
      const archive = tarOf([file('f.bin', new Uint8Array(size).fill(7))])
      expect(archive.length).toBe(512 + Math.ceil(size / 512) * 512 + 1024)
      expect(archive.length % 512).toBe(0)
      const { entries, trailing } = readTar(archive)
      expect(entries[0]?.size).toBe(size)
      expect(trailing).toBe(2)
    }
  })

  it('has the length tarLength names, for any sizes', () => {
    const sizes = [0, 5, 512, 700, 4096]
    const archive = tarOf(sizes.map((size, at) => file(`f${String(at)}`, new Uint8Array(size))))
    expect(archive.length).toBe(tarLength(sizes))
    expect(tarLength([])).toBe(1024)
  })

  it('holds the bytes of a file exactly, whatever they are', () => {
    const body = Uint8Array.from({ length: 1300 }, (_, at) => at % 256)
    expect(readTar(tarOf([file('data.bin', body)])).entries[0]?.body).toEqual(body)
  })

  it('writes a path of more than 100 bytes as a prefix and a name, and reads back whole', () => {
    const long = `${'d'.repeat(60)}/${'e'.repeat(60)}/${'f'.repeat(60)}/index.html`
    expect(long.length).toBeGreaterThan(100)
    expect(readTar(tarOf([file(long, 'deep')])).entries[0]?.path).toBe(long)
  })

  it('writes a multi-byte name by its bytes, not its characters', () => {
    const path = `${'é'.repeat(40)}/${'ü'.repeat(30)}.txt`
    expect(text(path).length).toBeGreaterThan(100)
    expect(readTar(tarOf([file(path, 'u')])).entries[0]?.path).toBe(path)
  })

  it('is read by the system tar to the same files', () => {
    const probe = spawnSync('tar', ['--version'], { encoding: 'utf8' })
    if (probe.error !== undefined || probe.status !== 0) return
    const dir = mkdtempSync(join(tmpdir(), 'orivon-site-tar-'))
    try {
      const long = `${'d'.repeat(70)}/${'e'.repeat(70)}/page.html`
      const files = [file('index.html', '<p>one</p>'), file('assets/app.js', 'let a = 1'), file(long, 'deep'), file('empty.txt', '')]
      const archive = tarOf(files)
      const unpacked = spawnSync('tar', ['-x', '-C', dir, '-f', '-'], { input: archive })
      expect(unpacked.status, String(unpacked.stderr)).toBe(0)
      for (const each of files) expect(readFileSync(join(dir, each.path))).toEqual(Buffer.from(each.bytes))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the paths an archive will hold', () => {
  it('accepts a plain relative path and refuses what is not one', () => {
    for (const ok of ['index.html', 'a/b/c.txt', 'dot.file', '.well-known/x', 'a b/c d.txt', 'café.html']) expect(pathProblem(ok), ok).toBeUndefined()
    for (const bad of ['', '/abs.txt', 'trailing/', 'a//b', 'a/./b', '../up.txt', 'a/../b', '.', '..', 'a\\b', 'a\nb', 'a\0b', 'a\x7fb']) {
      expect(pathProblem(bad), JSON.stringify(bad)).toBeDefined()
    }
  })

  it('refuses a path that no split at a slash can fit into the header', () => {
    expect(pathProblem('f'.repeat(100))).toBeUndefined()
    expect(pathProblem('f'.repeat(101))).toBeDefined()
    expect(pathProblem(`${'d'.repeat(155)}/${'f'.repeat(100)}`)).toBeUndefined()
    expect(pathProblem(`${'d'.repeat(156)}/${'f'.repeat(99)}`)).toBeDefined()
    expect(pathProblem(`${'d'.repeat(150)}/${'f'.repeat(101)}`)).toBeDefined()
    expect(MAX_PATH_BYTES).toBe(256)
    expect(pathProblem('x'.repeat(MAX_PATH_BYTES + 1))).toBeDefined()
  })

  it('stops tarOf at a bad path or two files with one path, and writes nothing', () => {
    expect(() => tarOf([file('../escape.txt')])).toThrow(RangeError)
    expect(() => tarOf([file('a.txt'), file('a.txt')])).toThrow(RangeError)
    expect(() => tarOf([file('')])).toThrow(RangeError)
  })
})

describe('the documents a collection names', () => {
  it('finds the index and error page only at the top of the folder', () => {
    expect(INDEX_DOCUMENT).toBe('index.html')
    expect(ERROR_DOCUMENT).toBe('404.html')
    expect(hasIndexDocument(['a.txt', 'index.html'])).toBe(true)
    expect(hasIndexDocument(['docs/index.html'])).toBe(false)
    expect(hasErrorDocument(['404.html'])).toBe(true)
    expect(hasErrorDocument(['x/404.html', 'index.html'])).toBe(false)
  })
})
