// A read only being kept for later (a first visit's own copy of the app a page is loading) asks the row for less while a page of its profile space is reading, and for whole chunks again once none is.
import { describe, expect, it } from 'vitest'
import type { GatheredFile } from '../../resolution/providers.js'
import type { SchemeClaim } from '../../scheme-claims.js'
import { BEHIND_READ_BYTES } from '../call-turns.js'
import { createSchemeAnswerer } from '../scheme-answerer.js'
import { MAX_READ_BYTES } from '../serve/protocol-answer.js'
import type { ProtocolAsk, ProtocolAsker } from '../protocol-asker.js'

const CLAIM: SchemeClaim = { scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789ab', name: 'Fixture Protocol' } }
const MOUNTED = { mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null }
/** A file longer than any one read, so a read never reaches its end. */
const LONG = 8 * 1024 * 1024
const PAGE = 'https://page.example'

/** The bytes of the first chunk of a file's body, taken and the body left. */
async function firstChunk (file: GatheredFile): Promise<Uint8Array> {
  const body = file.body[Symbol.asyncIterator]()
  const first = await body.next()
  await body.return?.()
  if (first.done === true) throw new Error('the body held no chunk')
  return first.value
}

const tick = async (ms = 20): Promise<void> => await new Promise((resolve) => { setTimeout(resolve, ms) })

/**
 * A row whose reads answer the length they were asked for, except that a read whose query is held waits until `release` of that query is called.
 * `asked` is every read, in the order it was asked.
 */
function harness () {
  const asked: ProtocolAsk[] = []
  const held = new Map<string, () => void>()
  const holding = new Set<string>()
  const asker: ProtocolAsker = {
    ask: async (ask) => {
      asked.push(ask)
      if (ask.call.fn === 'canonical') return { name: ask.call.name.toLowerCase(), refusal: null }
      if (ask.call.fn === 'mount') return MOUNTED
      const { query, length } = ask.call as { query: string, length: number }
      if (holding.has(query)) await new Promise<void>((resolve) => { held.set(query, resolve) })
      return { status: 200, headers: [], size: query === 'page' ? 1 : LONG, bytes: new Uint8Array(query === 'page' ? 1 : length), end: query === 'page' }
    },
    reply: () => {},
    progress: () => {}
  }
  const answerer = createSchemeAnswerer({ asker, claimOf: (scheme) => scheme === CLAIM.scheme ? CLAIM : undefined, salt: 'ab'.repeat(32), served: () => undefined })
  return {
    answerer,
    /** The reads of `query` that began at `offset`, with the length each was asked for. */
    lengths: (query: string, offset = 0): number[] => asked.filter((ask) => ask.call.fn === 'read' && ask.call.query === query && ask.call.offset === offset).map((ask) => (ask.call as { length: number }).length),
    hold: (query: string): void => { holding.add(query) },
    release: async (query: string): Promise<void> => { holding.delete(query); held.get(query)?.(); held.delete(query); await tick(5) }
  }
}

describe('a read kept for later', () => {
  it('is the shorter length that is a share of what a read may ask', () => {
    expect(BEHIND_READ_BYTES).toBeGreaterThan(0)
    expect(BEHIND_READ_BYTES).toBeLessThan(MAX_READ_BYTES)
  })

  it('asks the row for the shorter length while a read a page waits on is queued or running in its profile space', async () => {
    const { answerer, lengths, hold, release } = harness()
    const site = await answerer.mount('fixproto', 'hello', PAGE, undefined, undefined)
    hold('page')
    site.open('/page', undefined, undefined, undefined, 'page').catch(() => {})
    await tick()
    await site.open('/big', undefined, undefined, undefined, 'later', true)
    expect(lengths('later')).toEqual([BEHIND_READ_BYTES])
    await release('page')
  })

  it('asks for whole chunks once no read a page waits on is left in the profile space, and asked for less before that', async () => {
    const { answerer, lengths, hold, release } = harness()
    const site = await answerer.mount('fixproto', 'hello', PAGE, undefined, undefined)
    hold('page')
    site.open('/page', undefined, undefined, undefined, 'page').catch(() => {})
    await tick()
    await site.open('/big', undefined, undefined, undefined, 'while', true)
    await release('page')
    await site.open('/big', undefined, undefined, undefined, 'after', true)
    expect(lengths('while')).toEqual([BEHIND_READ_BYTES])
    expect(lengths('after')).toEqual([MAX_READ_BYTES])
  })

  it('asks for whole chunks when a page of another profile space is the one reading', async () => {
    const { answerer, lengths, hold, release } = harness()
    const other = await answerer.mount('fixproto', 'hello', 'https://other.example', undefined, undefined)
    const mine = await answerer.mount('fixproto', 'hello', PAGE, undefined, undefined)
    hold('page')
    other.open('/page', undefined, undefined, undefined, 'page').catch(() => {})
    await tick()
    await mine.open('/big', undefined, undefined, undefined, 'later', true)
    expect(lengths('later')).toEqual([MAX_READ_BYTES])
    await release('page')
  })

  it('answers a read a page waits on for the bytes it holds with no read of its own, and the rest of the file is read from where the held bytes end', async () => {
    const { answerer, lengths, hold, release } = harness()
    const site = await answerer.mount('fixproto', 'hello', PAGE, undefined, undefined)
    hold('page')
    site.open('/page', undefined, undefined, undefined, 'page').catch(() => {})
    await tick()
    const later = await site.open('/big', undefined, undefined, undefined, 'file', true)
    expect(lengths('file')).toEqual([BEHIND_READ_BYTES])
    expect(await firstChunk(await site.open('/big', undefined, undefined, undefined, 'file'))).toHaveLength(BEHIND_READ_BYTES)
    // The page's read is the same read: the bytes held are not asked for again, at the length it was made for or at any other.
    expect(lengths('file')).toEqual([BEHIND_READ_BYTES])
    expect(later.size).toBe(LONG)
    // What follows the held bytes is a read of its own, from where they end.
    expect(lengths('file', BEHIND_READ_BYTES)).not.toHaveLength(0)
    await release('page')
  })

  it('is joined by a read a page waits on while it is running, which waits for no second read and is told the bytes the one read answers', async () => {
    const { answerer, lengths, hold, release } = harness()
    const site = await answerer.mount('fixproto', 'hello', PAGE, undefined, undefined)
    hold('page')
    hold('file')
    site.open('/page', undefined, undefined, undefined, 'page').catch(() => {})
    await tick()
    const later = site.open('/big', undefined, undefined, undefined, 'file', true)
    await tick()
    expect(lengths('file')).toEqual([BEHIND_READ_BYTES])
    const now = site.open('/big', undefined, undefined, undefined, 'file')
    await tick()
    expect(lengths('file')).toEqual([BEHIND_READ_BYTES])
    await release('file')
    const [behind, front] = await Promise.all([later, now])
    expect([(await firstChunk(behind)).length, (await firstChunk(front)).length]).toEqual([BEHIND_READ_BYTES, BEHIND_READ_BYTES])
    expect(lengths('file')).toEqual([BEHIND_READ_BYTES])
    await release('page')
  })
})
