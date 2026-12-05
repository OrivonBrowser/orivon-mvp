import { afterEach, describe, expect, it, vi } from 'vitest'
import { IMPORT_CHUNK_BYTES, IMPORT_IDLE_MS, ImportBook, MAX_OPEN_IMPORTS, MAX_OPEN_IMPORT_BYTES, MAX_OPEN_PER_CALLER } from '../imports.js'
import { MAX_IMPORT_BYTES } from '../../../../protocols/verifier-host/keep-protocol.js'

const SITE = 'https://site.example'
const OTHER = 'https://other.example'

function bookOf (): { book: ImportBook, lines: string[] } {
  const lines: string[] = []
  return { book: new ImportBook({ log: (line) => { lines.push(line) }, error: (code, reason) => Object.assign(new Error(reason), { code }) }), lines }
}

const codeOf = (action: () => unknown): string => {
  try {
    action()
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
  return 'returned'
}

afterEach(() => { vi.useRealTimers() })

describe('the imports a site has open with the IPFS node', () => {
  it('takes the bytes of a CAR in chunks and hands them back whole, once every declared byte is here', () => {
    const { book, lines } = bookOf()
    book.begin(SITE, 'folder', 6)
    expect(book.chunk(SITE, 'folder', Uint8Array.from([1, 2, 3, 4]))).toBe(4)
    expect(book.chunk(SITE, 'folder', Uint8Array.from([5, 6]))).toBe(6)
    expect(book.end(SITE, 'folder')).toEqual(Uint8Array.from([1, 2, 3, 4, 5, 6]))
    book.close(SITE, 'folder', { kept: { bytes: 6, blocks: 2 } })
    expect(book.counts).toEqual({ begun: 1, finished: 1, dropped: 0, refused: 0, open: 0 })
    expect(lines).toEqual([
      '[ipfs-import] begun: 6 bytes declared, 1 open',
      '[ipfs-import] finished: 6 bytes in 2 chunks, kept 6 bytes in 2 blocks'
    ])
  })

  it('keeps an import under the caller that began it: another origin cannot add to it, finish it, or tell it from one never begun', () => {
    const { book } = bookOf()
    book.begin(SITE, 'folder', 2)
    expect(codeOf(() => book.chunk(OTHER, 'folder', Uint8Array.from([1])))).toBe('invalid')
    expect(codeOf(() => book.end(OTHER, 'folder'))).toBe('invalid')
    expect(codeOf(() => book.end(SITE, 'never-begun'))).toBe('invalid')
    // The same id is the other origin's own to begin.
    book.begin(OTHER, 'folder', 1)
    book.chunk(SITE, 'folder', Uint8Array.from([1, 2]))
    expect(book.end(SITE, 'folder')).toEqual(Uint8Array.from([1, 2]))
    expect(book.counts.open).toBe(2)
  })

  it('refuses an id that is no good, a size outside the bounds and an id already open, and says why in the report without the id', () => {
    const { book, lines } = bookOf()
    for (const id of ['', 'a b', 'a/b', 'x'.repeat(65), 'é']) expect(codeOf(() => { book.begin(SITE, id, 10) }), id).toBe('invalid')
    for (const size of [0, -1, 1.5, MAX_IMPORT_BYTES + 1, Number.NaN]) expect(codeOf(() => { book.begin(SITE, 'folder', size) }), String(size)).toBe('invalid')
    book.begin(SITE, 'folder', 10)
    expect(codeOf(() => { book.begin(SITE, 'folder', 10) })).toBe('invalid')
    expect(book.counts).toMatchObject({ begun: 1, refused: 11 })
    expect(lines.filter((line) => line.startsWith('[ipfs-import] refused at the start'))).toHaveLength(11)
    expect(lines.join('\n')).not.toContain('folder')
  })

  it('holds a site to two imports open, and the computer to eight and to the bytes they declare', () => {
    const { book } = bookOf()
    for (let index = 0; index < MAX_OPEN_PER_CALLER; index += 1) book.begin(SITE, `own-${String(index)}`, 10)
    expect(codeOf(() => { book.begin(SITE, 'one-more', 10) })).toBe('limit')
    for (let index = 0; index < MAX_OPEN_IMPORTS - MAX_OPEN_PER_CALLER; index += 1) book.begin(`https://site-${String(index)}.example`, 'folder', 10)
    expect(codeOf(() => { book.begin('https://late.example', 'folder', 10) })).toBe('limit')
    const { book: greedy } = bookOf()
    for (let index = 0; index < MAX_OPEN_IMPORT_BYTES / MAX_IMPORT_BYTES; index += 1) greedy.begin(`https://site-${String(index)}.example`, 'folder', MAX_IMPORT_BYTES)
    expect(codeOf(() => { greedy.begin('https://late.example', 'folder', 1) })).toBe('limit')
  })

  it('ends an import whose chunk is empty, too large, or passes the declared size, and lets its place go', () => {
    const { book, lines } = bookOf()
    book.begin(SITE, 'empty', 10)
    expect(codeOf(() => book.chunk(SITE, 'empty', new Uint8Array(0)))).toBe('invalid')
    expect(codeOf(() => book.chunk(SITE, 'empty', Uint8Array.from([1])))).toBe('invalid')
    book.begin(SITE, 'large', MAX_IMPORT_BYTES)
    expect(codeOf(() => book.chunk(SITE, 'large', new Uint8Array(IMPORT_CHUNK_BYTES + 1)))).toBe('invalid')
    book.begin(SITE, 'past', 4)
    expect(codeOf(() => book.chunk(SITE, 'past', Uint8Array.from([1, 2, 3, 4, 5])))).toBe('limit')
    expect(book.counts).toMatchObject({ refused: 3, open: 0 })
    expect(lines.filter((line) => line.startsWith('[ipfs-import] refused:'))).toEqual([
      '[ipfs-import] refused: a chunk is empty or over the size a chunk may have (0 of 10 bytes received)',
      `[ipfs-import] refused: a chunk is empty or over the size a chunk may have (0 of ${String(MAX_IMPORT_BYTES)} bytes received)`,
      '[ipfs-import] refused: a chunk passes the declared size (0 of 4 bytes received)'
    ])
  })

  it('refuses to finish an import short of its bytes, and an import already finishing takes no more', () => {
    const { book } = bookOf()
    book.begin(SITE, 'short', 4)
    book.chunk(SITE, 'short', Uint8Array.from([1, 2]))
    expect(codeOf(() => book.end(SITE, 'short'))).toBe('invalid')
    expect(codeOf(() => book.chunk(SITE, 'short', Uint8Array.from([3, 4])))).toBe('invalid')
    book.begin(SITE, 'whole', 1)
    book.chunk(SITE, 'whole', Uint8Array.from([9]))
    book.end(SITE, 'whole')
    expect(codeOf(() => book.chunk(SITE, 'whole', Uint8Array.from([9])))).toBe('invalid')
    expect(codeOf(() => book.end(SITE, 'whole'))).toBe('invalid')
    book.close(SITE, 'whole', { refused: 'the node refused' })
    expect(book.counts).toMatchObject({ refused: 2, finished: 0, open: 0 })
    // Closing what is not open is a no-op.
    book.close(SITE, 'whole', { refused: 'again' })
    expect(book.counts.refused).toBe(2)
  })

  it('drops an import nothing is sent to for two minutes, and an import being fed is not idle', () => {
    vi.useFakeTimers()
    const { book, lines } = bookOf()
    book.begin(SITE, 'idle', 8)
    book.begin(SITE, 'fed', 8)
    vi.advanceTimersByTime(IMPORT_IDLE_MS - 1000)
    book.chunk(SITE, 'fed', Uint8Array.from([1, 2, 3, 4]))
    vi.advanceTimersByTime(2000)
    expect(codeOf(() => book.chunk(SITE, 'idle', Uint8Array.from([1])))).toBe('invalid')
    expect(book.counts).toMatchObject({ dropped: 1, open: 1 })
    expect(lines.at(-1)).toBe('[ipfs-import] dropped: idle for 120 s with 0 of 8 bytes received')
    vi.advanceTimersByTime(IMPORT_IDLE_MS)
    expect(book.counts).toMatchObject({ dropped: 2, open: 0 })
  })

  it('does not drop an import taken for the node while it works, and forgets every one when the browser quits', () => {
    vi.useFakeTimers()
    const { book } = bookOf()
    book.begin(SITE, 'working', 1)
    book.chunk(SITE, 'working', Uint8Array.from([1]))
    book.end(SITE, 'working')
    vi.advanceTimersByTime(IMPORT_IDLE_MS * 2)
    expect(book.counts).toMatchObject({ dropped: 0, open: 1 })
    book.dispose()
    expect(book.counts.open).toBe(0)
  })
})
