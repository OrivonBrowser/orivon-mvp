// The checks a read for a principal's code makes before it asks anyone, and how it reads what it is answered with (`record-fetch.ts` makes both); the reads
// themselves, the partition they are made in and the limits they hold to are `record-fetch.test.ts`'s.

import { describe, expect, it } from 'vitest'
import { codeReadRefusal, pathRefusal, readFailure, readSiteFile } from '../code-reads.js'
import { MAX_CODE_READ_BYTES } from '../protocol.js'
import { ResolutionError } from '../../resolution/records.js'

describe('the checks a read makes before it asks anyone', () => {
  it('accepts a path without dot segments, controls or a query', () => {
    expect(pathRefusal(undefined)).toBeUndefined()
    expect(pathRefusal('a/b.txt')).toBeUndefined()
    expect(pathRefusal('a/./b')).toMatch(/dot/)
    expect(pathRefusal('a\u0000b')).toMatch(/character/)
    expect(pathRefusal('a#b')).toMatch(/character/)
    expect(pathRefusal('x'.repeat(1025))).toMatch(/longer/)
  })

  it('refuses a query and a backslash, and an empty segment before the last, and takes one leading slash as the way to spell a path from the root', () => {
    expect(pathRefusal('a.txt?x=1')).toMatch(/character/)
    expect(pathRefusal('docs\\b.txt')).toMatch(/character/)
    expect(pathRefusal('docs//b.txt')).toMatch(/empty segment/)
    expect(pathRefusal('//docs')).toMatch(/empty segment/)
    expect(pathRefusal('/docs/b.txt')).toBeUndefined()
  })

  it('holds a read to the partition of the code that asks, to at most 207 characters after `code:`, and to a limit between 1 byte and what the host holds', () => {
    expect(codeReadRefusal('code:app.example', 1024)).toBeUndefined()
    expect(codeReadRefusal(`code:${'x'.repeat(207)}`, 1024)).toBeUndefined()
    expect(codeReadRefusal(`code:${'x'.repeat(208)}`, 1024)).toMatch(/partition/)
    // A profile's name (`socks5:`) is part of the 200 characters of a principal, not beside them.
    expect(codeReadRefusal(`code:socks5:${'x'.repeat(200)}`, 1024)).toBeUndefined()
    expect(codeReadRefusal(`code:socks5:${'x'.repeat(201)}`, 1024)).toMatch(/partition/)
    expect(codeReadRefusal('code:has a space', 1024)).toMatch(/partition/)
    expect(codeReadRefusal('code:app.example', 1)).toBeUndefined()
    expect(codeReadRefusal('code:app.example', MAX_CODE_READ_BYTES)).toBeUndefined()
    expect(codeReadRefusal('code:app.example', MAX_CODE_READ_BYTES + 1)).toMatch(/limit must be between 1 and/)
    expect(codeReadRefusal('code:app.example', 0)).toMatch(/limit must be between/)
    expect(codeReadRefusal('code:app.example', 1.5)).toMatch(/limit must be between/)
  })
})

describe('a file a protocol\'s page answers with a status of its own', () => {
  const signal = new AbortController().signal
  const answering = (status: number | undefined) => ({
    open: async (path: string) => ({ servedPath: path, size: 12, ...(status !== undefined && { status }), body: (async function * () { yield new TextEncoder().encode('Not found: x') })() }),
  })

  it('is not found for a 404 or a 410, and no page\'s words are handed back as the file\'s bytes', async () => {
    for (const status of [404, 410]) await expect(readSiteFile(answering(status), 'a.txt', 1024, signal)).rejects.toMatchObject({ failure: 'not-found' })
  })

  it('is unavailable for any other status but 200, a redirect and a failure alike', async () => {
    for (const status of [301, 403, 500, 503]) expect(await readSiteFile(answering(status), 'a.txt', 1024, signal)).toMatchObject({ ok: false, failure: 'unavailable', reason: expect.stringContaining(String(status)) })
  })

  it('is the file for a 200 and for an answer that gives no status', async () => {
    for (const status of [200, undefined]) expect(await readSiteFile(answering(status), 'a.txt', 1024, signal)).toMatchObject({ ok: true, bytes: new TextEncoder().encode('Not found: x') })
  })
})

describe('what a read that threw means for the caller', () => {
  const stopped = (): AbortSignal => { const controller = new AbortController(); controller.abort(); return controller.signal }
  const running = new AbortController().signal

  it('says only that the read was stopped when its signal ended, whatever the libraries wrapped the abort in', () => {
    const reply = { ok: false, failure: 'unavailable', reason: 'the read was stopped before it finished' }
    expect(readFailure(new Error('aborted'), stopped())).toEqual(reply)
    expect(readFailure(new ResolutionError('not-found', 'nothing is at a.txt'), stopped())).toEqual(reply)
  })

  it('still says a lie was found when the read was stopped after it', () => {
    expect(readFailure(new ResolutionError('unverifiable', 'a block failed its hash'), stopped())).toMatchObject({ ok: false, failure: 'unverifiable' })
  })

  it('tells each error as what it is while the read runs', () => {
    expect(readFailure(new ResolutionError('not-found', 'nothing is at a.txt'), running)).toMatchObject({ failure: 'not-found' })
    expect(readFailure(new Error('the source went away'), running)).toMatchObject({ failure: 'unavailable', reason: 'the source went away' })
  })
})
