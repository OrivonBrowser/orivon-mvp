// What the browser accepts of a protocol row's answers: the shape of each, the bounds, the status and header rules, and that the reads of one answer agree. A rule that breaks is a source fault.
import { describe, expect, it } from 'vitest'
import { ResolutionError } from '../../../resolution/records.js'
import { FETCH_PARTITION_HEADER, VERIFIER_PAGE_HEADER } from '../../../../loader/fetch/content-root.js'
import { MAX_UNSIZED_BYTES, canonicalOf, entryOf, headOf, mountOf, readOf, sameHead } from '../protocol-answer.js'

const served = (address: string): string | undefined => address.startsWith('ipfs://') ? `https://ipfs.orivon/${address.slice('ipfs://'.length)}` : undefined

function fault (run: () => unknown): ResolutionError {
  try {
    run()
  } catch (error) {
    if (error instanceof ResolutionError) return error
    throw error
  }
  throw new Error('the answer was accepted')
}

const expectFault = (run: () => unknown, words?: RegExp): void => {
  const error = fault(run)
  expect(error.failure).toBe('unverifiable')
  expect(error.sourceFault).toBe(true)
  if (words !== undefined) expect(error.message).toMatch(words)
}

const read = (over: Record<string, unknown> = {}): unknown => ({ status: 200, headers: [], size: 5, bytes: new Uint8Array(5), end: true, ...over })
const asked = { offset: 0, length: 1024 }

describe('the answer of canonical', () => {
  it('takes a name or a refusal, never both and never neither', () => {
    expect(canonicalOf({ name: 'hello', refusal: null })).toEqual({ name: 'hello' })
    expect(canonicalOf({ name: null, refusal: 'No underscores.' })).toEqual({ refusal: 'No underscores.' })
    expectFault(() => canonicalOf({ name: 'hello', refusal: 'also this' }))
    expectFault(() => canonicalOf({ name: null, refusal: null }))
    expectFault(() => canonicalOf('hello'))
    expectFault(() => canonicalOf({ name: 7, refusal: null }))
  })

  it('refuses a name that is empty or longer than a name may be, and words a person cannot be shown', () => {
    expectFault(() => canonicalOf({ name: '', refusal: null }))
    expectFault(() => canonicalOf({ name: 'a'.repeat(254), refusal: null }))
    expectFault(() => canonicalOf({ name: null, refusal: 'a'.repeat(141) }))
    expectFault(() => canonicalOf({ name: null, refusal: 'two\nlines' }))
    expectFault(() => canonicalOf({ name: null, refusal: 'bidi ‮ override' }))
    expectFault(() => canonicalOf({ name: null, refusal: '   ' }))
  })
})

describe('the answer of mount', () => {
  it('takes a mount id with its identity, or a problem with its words, never both and never neither', () => {
    expect(mountOf({ mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null })).toEqual({ mountId: 'm1', identity: 'fixproto:hello' })
    expect(mountOf({ mountId: 'm1', identity: null, problem: null, detail: null })).toEqual({ mountId: 'm1', identity: undefined })
    expect(mountOf({ mountId: null, identity: null, problem: 'not-found', detail: 'No such name.' })).toEqual({ problem: 'not-found', detail: 'No such name.' })
    expect(mountOf({ mountId: null, identity: null, problem: 'unsupported', detail: null })).toEqual({ problem: 'unsupported', detail: undefined })
    expect(mountOf({ mountId: null, identity: null, problem: 'unverifiable', detail: 'The block does not hash.' })).toEqual({ problem: 'unverifiable', detail: 'The block does not hash.' })
    expectFault(() => mountOf({ mountId: 'm1', identity: null, problem: 'refused', detail: null }))
    expectFault(() => mountOf({ mountId: null, identity: null, problem: null, detail: null }))
    expectFault(() => mountOf(null))
  })

  it('refuses a problem that is not one of the five, and a detail that cannot be shown', () => {
    expectFault(() => mountOf({ mountId: null, identity: null, problem: 'broken', detail: null }))
    expectFault(() => mountOf({ mountId: null, identity: null, problem: 'refused', detail: 'x'.repeat(141) }))
    expectFault(() => mountOf({ mountId: null, identity: null, problem: 'refused', detail: 'a\u0000b' }))
  })

  it('refuses a mount id that is not a short word and an identity a score provider cannot file', () => {
    expectFault(() => mountOf({ mountId: '', identity: null, problem: null, detail: null }))
    expectFault(() => mountOf({ mountId: 'a b', identity: null, problem: null, detail: null }))
    expectFault(() => mountOf({ mountId: 'm'.repeat(65), identity: null, problem: null, detail: null }))
    expectFault(() => mountOf({ mountId: 'm1', identity: 'has space', problem: null, detail: null }))
    expectFault(() => mountOf({ mountId: 'm1', identity: 'x'.repeat(129), problem: null, detail: null }))
    expect(mountOf({ mountId: 'm'.repeat(64), identity: 'x'.repeat(128), problem: null, detail: null })).toEqual({ mountId: 'm'.repeat(64), identity: 'x'.repeat(128) })
  })
})

describe('the answer of mount: the version', () => {
  it('takes the version a row names for what it mounted, and none when it leaves it out or says null', () => {
    expect(mountOf({ mountId: 'm1', identity: 'fixproto:hello', version: 'update-2', problem: null, detail: null })).toEqual({ mountId: 'm1', identity: 'fixproto:hello', version: 'update-2' })
    expect(mountOf({ mountId: 'm1', identity: 'fixproto:hello', version: null, problem: null, detail: null })).toEqual({ mountId: 'm1', identity: 'fixproto:hello' })
    expect(mountOf({ mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null })).toEqual({ mountId: 'm1', identity: 'fixproto:hello' })
    expect(mountOf({ mountId: 'm1', identity: null, version: 'v'.repeat(128), problem: null, detail: null })).toMatchObject({ version: 'v'.repeat(128) })
  })

  it('refuses a version an entity tag cannot hold: empty, longer than 128, with a space, a quote or a character beyond ASCII, or not text', () => {
    for (const bad of ['', 'v'.repeat(129), 'has space', 'a"b', 'caf\u00e9', 'a\u0000b', 7, true, {}]) {
      expectFault(() => mountOf({ mountId: 'm1', identity: null, version: bad, problem: null, detail: null }), /version/)
    }
  })
})

describe('the answer of read: shape and bounds', () => {
  it('takes a status, headers, a size or none, bytes and whether the answer ends', () => {
    const answer = readOf(read({ headers: [{ name: 'Content-Type', value: 'text/html' }], size: null, end: true }), asked)
    expect(answer.status).toBe(200)
    expect(answer.headers).toEqual([{ name: 'content-type', value: 'text/html' }])
    expect(answer.size).toBeNull()
    expect(answer.bytes).toHaveLength(5)
    expect(answer.end).toBe(true)
  })

  it('takes whether the row found a newer version than the one mounted, false when it leaves it out', () => {
    expect(readOf(read(), asked).newer).toBe(false)
    expect(readOf(read({ newer: false }), asked).newer).toBe(false)
    expect(readOf(read({ newer: true }), asked).newer).toBe(true)
    expectFault(() => readOf(read({ newer: 'yes' }), asked), /newer/)
    expectFault(() => readOf(read({ newer: 1 }), asked), /newer/)
  })

  it('refuses what is not an object with these fields', () => {
    expectFault(() => readOf(null, asked))
    expectFault(() => readOf(read({ bytes: 'text' }), asked))
    expectFault(() => readOf(read({ end: 'yes' }), asked))
    expectFault(() => readOf(read({ size: 1.5 }), asked))
    expectFault(() => readOf(read({ size: -1 }), asked))
    expectFault(() => readOf(read({ headers: 'content-type: text/html' }), asked))
  })

  it('takes only the statuses a provider may answer, and leaves 206, 304 and 416 to the core', () => {
    for (const status of [200, 204, 301, 302, 303, 307, 308, 400, 401, 403, 404, 405, 410, 429, 451, 500, 501, 502, 503, 504]) {
      expect(readOf(read({ status, size: 0, bytes: new Uint8Array(0) }), asked).status).toBe(status)
    }
    for (const status of [100, 101, 201, 206, 304, 416, 418, 505, 599, 200.5, '200']) expectFault(() => readOf(read({ status }), asked), /status/)
  })

  it('bounds the headers: at most 32, a token for a name, printable ASCII at most 1024 for a value', () => {
    expect(readOf(read({ headers: Array.from({ length: 32 }, (_, i) => ({ name: `x-h${String(i)}`, value: 'v' })) }), asked).headers).toHaveLength(32)
    expectFault(() => readOf(read({ headers: Array.from({ length: 33 }, (_, i) => ({ name: `x-h${String(i)}`, value: 'v' })) }), asked))
    expectFault(() => readOf(read({ headers: [{ name: 'bad name', value: 'v' }] }), asked))
    expectFault(() => readOf(read({ headers: [{ name: 'n'.repeat(65), value: 'v' }] }), asked))
    expectFault(() => readOf(read({ headers: [{ name: 'x-a', value: 'a\r\nset-cookie: x=1' }] }), asked))
    expectFault(() => readOf(read({ headers: [{ name: 'x-a', value: 'café' }] }), asked))
    expectFault(() => readOf(read({ headers: [{ name: 'x-a', value: 'v'.repeat(1025) }] }), asked))
    expectFault(() => readOf(read({ headers: [{ name: 'x-a' }] }), asked))
  })

  it('holds a chunk to what was asked and to the size', () => {
    expectFault(() => readOf(read({ bytes: new Uint8Array(11), size: 100 }), { offset: 0, length: 10 }), /more/)
    expect(readOf(read({ bytes: new Uint8Array(10), size: 100, end: false }), { offset: 0, length: 10 }).bytes).toHaveLength(10)
    expectFault(() => readOf(read({ bytes: new Uint8Array(6), size: 10 }), { offset: 5, length: 6 }), /size/)
    expect(readOf(read({ bytes: new Uint8Array(5), size: 10 }), { offset: 5, length: 6 }).bytes).toHaveLength(5)
    expectFault(() => readOf(read({ bytes: new Uint8Array(1), size: 0 }), asked))
  })

  it('refuses a size past the largest an answer may have, and an end before the size', () => {
    expect(readOf(read({ size: 512 * 1024 * 1024, bytes: new Uint8Array(0), end: false }), asked).size).toBe(512 * 1024 * 1024)
    expectFault(() => readOf(read({ size: 512 * 1024 * 1024 + 1, bytes: new Uint8Array(0), end: false }), asked))
    expectFault(() => readOf(read({ size: 100, bytes: new Uint8Array(10), end: true }), { offset: 0, length: 10 }), /end/)
  })
})

describe('the answer of read: what a path is, a folder\'s page, and bytes that fail their check', () => {
  const stat = { offset: 0, length: 0, form: 'stat' as const }
  const list = { offset: 0, length: 0, form: 'list' as const }
  const bare = (over: Record<string, unknown> = {}): unknown => read({ size: null, bytes: new Uint8Array(0), ...over })

  it('says whether the bytes are the page that lists a folder, false when the answer leaves it out', () => {
    expect(readOf(read(), asked).listing).toBe(false)
    expect(readOf(read({ listing: true }), asked).listing).toBe(true)
    expect(readOf(read({ listing: false }), asked).listing).toBe(false)
    expectFault(() => readOf(read({ listing: 'yes' }), asked))
  })

  it('takes what a path is only from a read that asked a form, and never reads one it did not ask for', () => {
    expect(readOf(bare({ entry: { kind: 'file', size: 5 } }), stat).entry).toEqual({ kind: 'file', size: 5, entries: undefined, more: undefined })
    expect(readOf(bare({ entry: { kind: 'file', size: 5 } }), asked).entry).toBeUndefined()
    expect(readOf(bare({ entry: 'not even an entry' }), asked).entry).toBeUndefined()
    expect(readOf(bare(), stat).entry).toBeUndefined()
  })

  it('holds the entries of a folder to 1000, a name to 1024 characters, a kind of file, folder or other, and a size that is a whole number of bytes', () => {
    const entry = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ name: 'a.txt', kind: 'file', size: 3, ...over })
    expect(entryOf({ kind: 'folder', entries: [entry(), entry({ name: 'docs', kind: 'folder', size: 0 }), entry({ kind: 'other' })], more: true })).toEqual({
      kind: 'folder', size: undefined, more: true, entries: [{ name: 'a.txt', kind: 'file', size: 3 }, { name: 'docs', kind: 'folder', size: 0 }, { name: 'a.txt', kind: 'other', size: 3 }]
    })
    expect(entryOf({ kind: 'folder', entries: Array.from({ length: 1000 }, () => entry()), more: false }).entries).toHaveLength(1000)
    expectFault(() => entryOf({ kind: 'folder', entries: Array.from({ length: 1001 }, () => entry()), more: false }))
    expectFault(() => entryOf({ kind: 'folder', entries: [entry({ name: 'x'.repeat(1025) })], more: false }))
    expect(entryOf({ kind: 'folder', entries: [entry({ name: 'x'.repeat(1024) })], more: false }).entries).toHaveLength(1)
    for (const bad of [{ name: '' }, { name: 5 }, { kind: 'symlink' }, { size: -1 }, { size: 1.5 }, { size: '3' }, { extra: 1 }]) expectFault(() => entryOf({ kind: 'folder', entries: [entry(bad)], more: false }))
    expectFault(() => entryOf({ kind: 'folder', entries: [null], more: false }))
  })

  it('refuses an entry whose kind, size, more or fields are not what the contract names', () => {
    expectFault(() => entryOf(null))
    expectFault(() => entryOf('folder'))
    expectFault(() => entryOf({ kind: 'link' }))
    expectFault(() => entryOf({ kind: 'file', size: -1 }))
    expectFault(() => entryOf({ kind: 'file', size: Number.MAX_SAFE_INTEGER + 1 }))
    expectFault(() => entryOf({ kind: 'folder', entries: [], more: 'no' }))
    expectFault(() => entryOf({ kind: 'folder', entries: 'a.txt' }))
    expectFault(() => entryOf({ kind: 'file', size: 1, mode: 0o644 }))
    expect(entryOf({ kind: 'file', size: Number.MAX_SAFE_INTEGER }).size).toBe(Number.MAX_SAFE_INTEGER)
  })

  it('gives no byte with a form: a read that asked for no bytes is not handed any', () => {
    expectFault(() => readOf(read({ entry: { kind: 'file', size: 5 } }), list))
  })

  it('throws unverifiable, a fault of the source with its words, when the answer says its bytes fail their check, whatever else it holds', () => {
    const lied = fault(() => readOf({ status: 502, headers: [], size: null, bytes: new Uint8Array(0), end: true, problem: 'unverifiable', detail: 'The block 3 does not hash.' }, asked))
    expect(lied.failure).toBe('unverifiable')
    expect(lied.sourceFault).toBe(true)
    expect(lied.said).toBe('The block 3 does not hash.')
    expectFault(() => readOf({ problem: 'unverifiable' }, asked))
    expectFault(() => readOf(read({ problem: 'unverifiable' }), asked))
    expect(fault(() => readOf(read({ problem: 'unverifiable' }), asked)).said).toBeUndefined()
  })

  it('refuses a problem that is not unverifiable, and a detail that cannot be shown', () => {
    expectFault(() => readOf(read({ problem: 'refused' }), asked), /not one/)
    expectFault(() => readOf(read({ problem: 'unverifiable', detail: 'x'.repeat(141) }), asked))
    expectFault(() => readOf(read({ problem: 'unverifiable', detail: 'a\u0000b' }), asked))
  })
})

describe('the status and the headers an answer is served with', () => {
  const head = (over: Record<string, unknown> = {}, headers: Array<{ name: string, value: string }> = []): ReturnType<typeof headOf> => headOf(readOf(read({ headers, ...over }), asked), served)

  it('takes content-type, content-encoding, content-language, content-disposition, permissions-policy and referrer-policy as they are written', () => {
    const answer = head({}, [
      { name: 'Content-Type', value: 'text/html; charset=utf-8' },
      { name: 'content-encoding', value: 'GZIP' },
      { name: 'content-language', value: 'en' },
      { name: 'content-disposition', value: 'attachment; filename="a.txt"' },
      { name: 'permissions-policy', value: 'camera=()' },
      { name: 'referrer-policy', value: 'no-referrer' }
    ])
    expect(answer.contentType).toBe('text/html; charset=utf-8')
    expect(answer.headers).toEqual({ 'content-encoding': 'gzip', 'content-language': 'en', 'content-disposition': 'attachment; filename="a.txt"', 'permissions-policy': 'camera=()', 'referrer-policy': 'no-referrer' })
  })

  it('drops every header that is not on the list, and every x-orivon mark however it is spelled', () => {
    const answer = head({}, [
      { name: 'set-cookie', value: 'sid=1' }, { name: 'strict-transport-security', value: 'max-age=1' }, { name: 'alt-svc', value: 'h3=":443"' },
      { name: 'clear-site-data', value: '"*"' }, { name: 'service-worker-allowed', value: '/' }, { name: 'refresh', value: '0;url=https://x.example' },
      { name: 'link', value: '<https://x.example>; rel=preload' }, { name: 'report-to', value: '{}' }, { name: 'nel', value: '{}' }, { name: 'www-authenticate', value: 'Basic' },
      { name: 'x-orivon-loaded-under', value: 'checked' }, { name: 'X-Orivon-Own-Read', value: 'secret' }, { name: 'x-anything', value: 'v' }
    ])
    expect(answer.headers).toEqual({})
    expect(answer.contentType).toBeUndefined()
  })

  it('never passes the verifier-page header, however an integration spells it or whatever kind it says: only the verifier writes a page of its own', () => {
    for (const kind of ['held', 'no-integration', 'opens-only', 'not-found', '']) {
      const answer = head({}, [{ name: VERIFIER_PAGE_HEADER, value: kind }, { name: VERIFIER_PAGE_HEADER.toUpperCase(), value: kind }, { name: 'Content-Type', value: 'text/plain' }])
      expect(answer.headers, kind).toEqual({})
      expect(answer.contentType).toBe('text/plain')
    }
    expect(head({}, [{ name: FETCH_PARTITION_HEADER, value: 'secret https://victim.eth' }]).headers).toEqual({})
  })

  it('leaves to the core the headers it sets itself, however the answer words them', () => {
    const answer = head({}, [
      { name: 'x-content-type-options', value: 'sniff' }, { name: 'cache-control', value: 'max-age=999' }, { name: 'etag', value: '"a"' },
      { name: 'content-length', value: '1' }, { name: 'content-range', value: 'bytes 0-1/2' }, { name: 'accept-ranges', value: 'none' }
    ])
    expect(answer.headers).toEqual({})
  })

  it('takes a content-security-policy to send beside the core, one value for all the policies the answer carries', () => {
    expect(head({}, [{ name: 'content-security-policy', value: "default-src 'none'" }]).headers).toEqual({ 'content-security-policy': "default-src 'none'" })
    expect(head({}, [{ name: 'content-security-policy', value: "default-src 'none'" }, { name: 'Content-Security-Policy', value: "script-src 'self'" }]).headers).toEqual({ 'content-security-policy': "default-src 'none', script-src 'self'" })
  })

  it('takes access-control-allow-origin only as *, and x-frame-options only as DENY or SAMEORIGIN', () => {
    expect(head({}, [{ name: 'access-control-allow-origin', value: '*' }]).headers).toEqual({ 'access-control-allow-origin': '*' })
    expect(head({}, [{ name: 'access-control-allow-origin', value: 'https://evil.example' }]).headers).toEqual({})
    expect(head({}, [{ name: 'x-frame-options', value: 'deny' }]).headers).toEqual({ 'x-frame-options': 'DENY' })
    expect(head({}, [{ name: 'x-frame-options', value: 'SAMEORIGIN' }]).headers).toEqual({ 'x-frame-options': 'SAMEORIGIN' })
    expectFault(() => head({}, [{ name: 'x-frame-options', value: 'ALLOW-FROM https://x.example' }]), /x-frame-options/)
  })

  it('refuses a content-encoding the browser does not pass on and a content-type that is not a media type, and drops identity', () => {
    for (const value of ['gzip', 'br', 'deflate', 'zstd']) expect(head({}, [{ name: 'content-encoding', value }]).headers).toEqual({ 'content-encoding': value })
    expect(head({}, [{ name: 'content-encoding', value: 'identity' }]).headers).toEqual({})
    expectFault(() => head({}, [{ name: 'content-encoding', value: 'compress' }]), /content-encoding/)
    expectFault(() => head({}, [{ name: 'content-encoding', value: 'gzip, br' }]), /content-encoding/)
    expectFault(() => head({}, [{ name: 'content-type', value: 'not a type' }]), /content-type/)
    expectFault(() => head({}, [{ name: 'content-type', value: 'text/html\u0001' }]))
  })

  it('refuses a header that is said twice when only one value makes sense', () => {
    expectFault(() => head({}, [{ name: 'content-type', value: 'text/html' }, { name: 'content-type', value: 'text/plain' }]), /twice/)
    expectFault(() => head({}, [{ name: 'content-encoding', value: 'gzip' }, { name: 'content-encoding', value: 'gzip' }]), /twice/)
  })

  it('takes a location only on a redirect, and a redirect only with one', () => {
    expect(head({ status: 301, size: 0, bytes: new Uint8Array(0) }, [{ name: 'location', value: '/b' }]).headers).toEqual({ location: '/b' })
    expect(head({ status: 200 }, [{ name: 'location', value: '/b' }]).headers).toEqual({})
    expectFault(() => head({ status: 302, size: 0, bytes: new Uint8Array(0) }), /location/)
  })

  it('takes a location that is a path, an https address or an address of a scheme the browser serves, and rewrites the last to its served URL', () => {
    const at = (value: string): string => head({ status: 307, size: 0, bytes: new Uint8Array(0) }, [{ name: 'location', value }]).headers['location'] ?? ''
    expect(at('/docs/a?x=1#top')).toBe('/docs/a?x=1#top')
    expect(at('https://example.com/a')).toBe('https://example.com/a')
    expect(at('ipfs://bafyexample/page')).toBe('https://ipfs.orivon/bafyexample/page')
  })

  it('refuses a location that leaves for anywhere else', () => {
    for (const value of ['http://example.com/', '//example.com/x', '/\\example.com/x', 'javascript:alert(1)', 'data:text/html,x', 'other.html', '', 'nosuch://x/y', 'https://user:pw@example.com/', 'file:///etc/passwd', 'orivon://settings']) {
      expectFault(() => head({ status: 308, size: 0, bytes: new Uint8Array(0) }, [{ name: 'location', value }]), /location/)
    }
  })

  it('serves a 204 with no body at all', () => {
    expect(head({ status: 204, size: 0, bytes: new Uint8Array(0) }).status).toBe(204)
    expect(head({ status: 204, size: null, bytes: new Uint8Array(0) }).status).toBe(204)
    expectFault(() => head({ status: 204, size: 3, bytes: new Uint8Array(3) }), /204/)
    expectFault(() => head({ status: 204, size: null, bytes: new Uint8Array(3) }), /204/)
  })

  it('serves the status of the content\'s own page with a body: a 404 and a 500', () => {
    expect(head({ status: 404 }).status).toBe(404)
    expect(head({ status: 500 }).status).toBe(500)
  })
})

describe('the reads of one answer', () => {
  const answer = (over: Record<string, unknown> = {}, headers: Array<{ name: string, value: string }> = [{ name: 'content-type', value: 'text/html' }]): ReturnType<typeof headOf> => headOf(readOf(read({ headers, ...over }), asked), served)

  it('agree on the status, the size, the content-type and the content-encoding', () => {
    expect(() => { sameHead(answer(), answer()) }).not.toThrow()
    expectFault(() => { sameHead(answer(), answer({ status: 500 })) }, /status/)
    expectFault(() => { sameHead(answer(), answer({ size: 6, bytes: new Uint8Array(5) })) }, /size/)
    expectFault(() => { sameHead(answer({ size: null }), answer({ size: 5 })) }, /size/)
    expectFault(() => { sameHead(answer(), answer({}, [{ name: 'content-type', value: 'text/plain' }])) }, /content-type/)
    expectFault(() => { sameHead(answer(), answer({}, [])) }, /content-type/)
    expectFault(() => { sameHead(answer(), answer({}, [{ name: 'content-type', value: 'text/html' }, { name: 'content-encoding', value: 'gzip' }])) }, /content-encoding/)
  })

  it('may differ in the headers that say nothing about the bytes', () => {
    expect(() => { sameHead(answer({}, [{ name: 'content-type', value: 'text/html' }, { name: 'referrer-policy', value: 'no-referrer' }]), answer()) }).not.toThrow()
  })
})

describe('an answer with no size', () => {
  it('is held whole up to 16 MiB', () => {
    expect(MAX_UNSIZED_BYTES).toBe(16 * 1024 * 1024)
  })
})
