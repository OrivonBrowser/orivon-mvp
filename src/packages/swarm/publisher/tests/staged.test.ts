import { describe, expect, it } from 'vitest'
import { tarOf } from '../../../../protocols/swarm-node/site-tar.js'
import { MAX_OPEN_PER_SPACE, MAX_PIECE_BYTES, Staging, readArchive } from '../staged.js'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const SITE = tarOf([{ path: 'index.html', bytes: bytes('<h1>hi</h1>') }, { path: 'css/site.css', bytes: bytes('body{}') }])

describe('the archive a site hands over', () => {
  it('reads the files of the archive the node takes, in path order', () => {
    const read = readArchive(SITE)
    expect(read.ok && read.files.map((file) => file.path)).toEqual(['css/site.css', 'index.html'])
    expect(read.ok && new TextDecoder().decode(read.files[1]?.bytes)).toBe('<h1>hi</h1>')
  })

  it('refuses what is not an archive, a header that does not add up and an archive that stops short', () => {
    expect(readArchive(bytes('not an archive at all'))).toEqual({ ok: false, why: 'incomplete' })
    expect(readArchive(new Uint8Array(512).fill(7))).toEqual({ ok: false, why: 'not-an-archive' })
    const damaged = SITE.slice()
    damaged[3] = (damaged[3] as number) ^ 0x01
    expect(readArchive(damaged)).toEqual({ ok: false, why: 'not-an-archive' })
    expect(readArchive(SITE.subarray(0, 700))).toEqual({ ok: false, why: 'incomplete' })
  })

  it('refuses bytes after the end of the archive that are not its padding', () => {
    const tail = new Uint8Array(SITE.length + 1024)
    tail.set(SITE)
    tail[SITE.length + 700] = 1
    expect(readArchive(tail)).toEqual({ ok: false, why: 'not-an-archive' })
  })

  it('refuses a link, a name the archive cannot hold twice and a path that is not a plain relative one', () => {
    const link = SITE.slice()
    link[156] = 0x32
    let sum = 0
    for (let at = 0; at < 512; at++) sum += at >= 148 && at < 156 ? 0x20 : (link[at] as number)
    link.set(new TextEncoder().encode(`${sum.toString(8).padStart(6, '0')}\0 `), 148)
    expect(readArchive(link)).toEqual({ ok: false, why: 'not-an-archive' })
    const one = tarOf([{ path: 'a.txt', bytes: bytes('1') }])
    const twice = new Uint8Array(1024 + one.length)
    twice.set(one.subarray(0, 1024))
    twice.set(one, 1024)
    expect(readArchive(twice)).toEqual({ ok: false, why: 'path' })
  })

  it('holds a file to the size an upload takes', () => {
    expect(readArchive(tarOf([{ path: 'big.bin', bytes: new Uint8Array(4 * 1024 * 1024 + 1) }]))).toEqual({ ok: false, why: 'file-size' })
    expect(readArchive(tarOf([{ path: 'ok.bin', bytes: new Uint8Array(4 * 1024 * 1024) }])).ok).toBe(true)
  })

  it('holds the archive to the files, folders and levels an upload takes', () => {
    const many = Array.from({ length: 2_001 }, (_unused, at) => ({ path: `f${String(at)}.txt`, bytes: bytes('x') }))
    expect(readArchive(tarOf(many))).toEqual({ ok: false, why: 'count' })
    const deep = Array.from({ length: 18 }, (_unused, at) => 'd'.repeat(at + 1)).join('/')
    expect(readArchive(tarOf([{ path: `${deep}/f.txt`, bytes: bytes('x') }]))).toEqual({ ok: false, why: 'count' })
    const folders = Array.from({ length: 500 }, (_unused, at) => ({ path: `d${String(at)}/f.txt`, bytes: bytes('x') }))
    expect(readArchive(tarOf(folders))).toEqual({ ok: false, why: 'count' })
  })
})

describe('the uploads held between calls', () => {
  const clock = { now: 0 }
  const staging = (): Staging => new Staging({ now: () => clock.now })

  it('gives back the archive once, as the pieces came', () => {
    const held = staging()
    expect(held.begin('a', 'u1', 6)).toBe('accepted')
    expect(held.add('a', 'u1', bytes('abc'))).toEqual({ ok: true, received: 3 })
    expect(held.take('a', 'u1')).toEqual({ ok: false, why: 'incomplete' })
    expect(held.add('a', 'u1', bytes('def'))).toEqual({ ok: true, received: 6 })
    const taken = held.take('a', 'u1')
    expect(taken.ok && new TextDecoder().decode(taken.bytes)).toBe('abcdef')
    expect(held.take('a', 'u1')).toEqual({ ok: false, why: 'unknown' })
    expect(held.size).toBe(0)
  })

  it('treats an id another space names as one never begun', () => {
    const held = staging()
    held.begin('a', 'u1', 3)
    expect(held.add('b', 'u1', bytes('abc'))).toEqual({ ok: false })
    expect(held.take('b', 'u1')).toEqual({ ok: false, why: 'unknown' })
    expect(held.begin('b', 'u1', 3)).toBe('accepted')
  })

  it('holds a space to two open uploads, the computer to four and every upload to what it declared', () => {
    const held = staging()
    expect(held.begin('a', '1', 10)).toBe('accepted')
    expect(held.begin('a', '2', 10)).toBe('accepted')
    expect(held.begin('a', '3', 10)).toBe('limit')
    expect(MAX_OPEN_PER_SPACE).toBe(2)
    expect(held.begin('b', '1', 10)).toBe('accepted')
    expect(held.begin('b', '2', 10)).toBe('accepted')
    expect(held.begin('c', '1', 10)).toBe('limit')
    expect(held.begin('a', '1', 10)).toBe('duplicate')
    expect(new Staging({ now: () => 0, maxHeldBytes: 15 }).begin('a', '1', 16)).toBe('limit')
    expect(held.begin('d', '1', 0)).toBe('limit')
    expect(held.begin('d', '1', 64 * 1024 * 1024 + 1)).toBe('limit')
  })

  it('drops a piece that is more than a piece may be or more than the upload declared, and the upload with it', () => {
    const held = staging()
    held.begin('a', 'u1', 4)
    expect(held.add('a', 'u1', bytes('abcde'))).toEqual({ ok: false })
    expect(held.take('a', 'u1')).toEqual({ ok: false, why: 'unknown' })
    held.begin('a', 'u2', MAX_PIECE_BYTES + 10)
    expect(held.add('a', 'u2', new Uint8Array(MAX_PIECE_BYTES + 1))).toEqual({ ok: false })
  })

  it('drops an upload left idle for two minutes, and what a forgotten space held', () => {
    const held = staging()
    held.begin('a', 'u1', 3)
    held.begin('b', 'u1', 3)
    clock.now = 119_000
    expect(held.add('a', 'u1', bytes('a')).ok).toBe(true)
    clock.now = 119_000 + 119_999
    expect(held.add('a', 'u1', bytes('b')).ok).toBe(true)
    expect(held.add('b', 'u1', bytes('b'))).toEqual({ ok: false })
    held.forget(['a'])
    expect(held.add('a', 'u1', bytes('c'))).toEqual({ ok: false })
  })
})
