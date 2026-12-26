// A row's mount read as a site: the chunks of one answer are read, checked and served as a file, whatever the row says of its size.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ResolutionError } from '../../../resolution/records.js'
import type { GatheredFile } from '../../../resolution/providers.js'
import type { SlotClaim } from '../../../resolution/slots.js'
import { createProtocolSite } from '../protocol-site.js'
import type { ProtocolRead } from '../protocol-site.js'
import type { RawHeader } from '../protocol-answer.js'

const MIB = 1024 * 1024

interface Entry {
  readonly status?: number
  readonly headers?: readonly RawHeader[]
  readonly body: Uint8Array
  /** `false`: the row does not say how long the answer is. */
  readonly sized?: boolean
}

function bytesOf (length: number, seed = 1): Uint8Array {
  const bytes = new Uint8Array(length)
  for (let i = 0; i < length; i++) bytes[i] = (i * 7 + seed) & 255
  return bytes
}

async function drain (file: GatheredFile): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  for await (const part of file.body) parts.push(part)
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let at = 0
  for (const part of parts) { out.set(part, at); at += part.length }
  return out
}

function harness (files: Record<string, Entry>, over: { read?: (call: ProtocolRead) => unknown, reserve?: boolean, version?: string } = {}) {
  const calls: ProtocolRead[] = []
  /** Whether each read in `calls` was asked as one only being kept for later. */
  const behinds: boolean[] = []
  /** The signal and the claim each read in `calls` was made with. */
  const signals: Array<AbortSignal | undefined> = []
  const claims: SlotClaim[] = []
  const reserved: number[] = []
  const released: number[] = []
  /** What the chunks kept for the next request were charged, by `reserve`. */
  const kept: number[] = []
  const site = createProtocolSite({ mountId: 'm1', identity: 'fixproto:hello', ...(over.version === undefined ? {} : { version: over.version }) }, {
    row: 'p0123456789ab',
    served: (address) => /^fixproto:\/\/([a-z0-9]+)$/.exec(address) === null ? undefined : `https://${address.slice(11)}.fixproto.orivon/`,
    budget: {
      reserve: (_partition, bytes) => { if (over.reserve === false) return false; kept.push(bytes); return true },
      reserveWithin: async (_partition, bytes) => { if (over.reserve === false) return false; reserved.push(bytes); return true },
      release: (_partition, bytes) => { released.push(bytes) }
    },
    partition: 'https://page.example',
    read: async (call, signal, _report, claim) => {
      calls.push(call)
      signals.push(signal)
      claims.push(claim)
      behinds.push(claim.behind)
      if (over.read !== undefined) return over.read(call)
      const entry = files[call.path]
      if (entry === undefined) return { status: 404, headers: [], size: 0, bytes: new Uint8Array(0), end: true }
      const slice = entry.body.subarray(call.offset, call.offset + call.length)
      return { status: entry.status ?? 200, headers: entry.headers ?? [], size: entry.sized === false ? null : entry.body.length, bytes: slice, end: call.offset + slice.length >= entry.body.length }
    }
  })
  /** What the budget holds now: every reservation, whichever way it was made, less what was given back. */
  const held = (): number => [...kept, ...reserved].reduce((a, b) => a + b, 0) - released.reduce((a, b) => a + b, 0)
  return { site, calls, behinds, signals, claims, reserved, released, held }
}

describe('a row\'s mount served as a site', () => {
  afterEach(() => { vi.useRealTimers() })

  it('reports the mount as a site whose root is the identity the row gave, with nothing checked by hash', () => {
    const { site } = harness({})
    expect(site.root).toEqual({ identity: 'fixproto:hello' })
    expect(site.gatherer).toBe('p0123456789ab')
    expect(site.pointers).toEqual([])
    expect(site.ddoc()).toEqual({ status: 'unchecked', refusals: [] })
    expect(createProtocolSite({ mountId: 'm', identity: undefined }, { row: 'r', served: () => undefined, budget: { reserve: () => true, reserveWithin: async () => true, release: () => {} }, partition: undefined, read: async () => ({}) }).root).toBeUndefined()
  })

  it('reports the version the row named for its mount, and none when it named none', () => {
    expect(harness({}, { version: 'update-2' }).site.version).toBe('update-2')
    expect(harness({}).site.version).toBeUndefined()
  })

  it('holds a newer version once a read of the row is answered newer, from then on, whatever the later reads say', async () => {
    let newer = false
    const { site } = harness({}, { read: (call) => ({ status: 200, headers: [], size: 3, bytes: new Uint8Array(3).subarray(call.offset), end: true, ...(newer ? { newer: true } : {}) }) })
    expect(site.hasNewer?.()).toBe(false)
    await drain(await site.open('/a'))
    expect(site.hasNewer?.()).toBe(false)
    newer = true
    await drain(await site.open('/b'))
    expect(site.hasNewer?.()).toBe(true)
    newer = false
    await drain(await site.open('/c'))
    expect(site.hasNewer?.()).toBe(true)
  })

  it('takes the newer of a read that asked what a path is, as of any other', async () => {
    const { site } = harness({}, { read: () => ({ status: 200, headers: [], size: null, bytes: new Uint8Array(0), end: true, newer: true, entry: { kind: 'file', size: 4 } }) })
    expect(site.hasNewer?.()).toBe(false)
    await site.stat?.('/a')
    expect(site.hasNewer?.()).toBe(true)
  })

  it('hands the server no verifier-page header whatever the row\'s answer says, so a page of the row\'s own can never read as one of the verifier\'s', async () => {
    const { site } = harness({ '/a': { body: bytesOf(3), headers: [{ name: 'X-Orivon-Verifier-Page', value: 'held' }, { name: 'x-orivon-verifier-page', value: 'not-found' }, { name: 'Content-Language', value: 'it' }] } })
    const file = await site.open('/a')
    expect(file.headers).toEqual({ 'content-language': 'it' })
  })

  it('serves a sized body chunk by chunk with its status, size and the headers the answer may carry', async () => {
    const body = bytesOf(2 * MIB + 5)
    const { site, calls } = harness({ '/a': { body, headers: [{ name: 'Content-Type', value: 'text/plain; charset=utf-8' }, { name: 'Set-Cookie', value: 'a=b' }, { name: 'Content-Language', value: 'it' }] } })
    const file = await site.open('/a')
    expect(file).toMatchObject({ servedPath: '/a', size: body.length, contentType: 'text/plain; charset=utf-8', status: 200, headers: { 'content-language': 'it' } })
    expect(Object.keys(file.headers ?? {})).toEqual(['content-language'])
    expect(Buffer.from(await drain(file)).equals(Buffer.from(body))).toBe(true)
    expect(calls.map((call) => [call.offset, call.length])).toEqual([[0, MIB], [MIB, MIB], [2 * MIB, 5]])
  })

  it('asks every read of a file opened as one only being kept for later as such, the chunk read ahead and an answer held whole included, and every other read as one something waits on', async () => {
    const sized = harness({ '/big': { body: bytesOf(3 * MIB) } })
    await drain(await sized.site.open('/big', undefined, undefined, undefined, '', true))
    expect(sized.calls).toHaveLength(3)
    expect(sized.behinds).toEqual([true, true, true])
    const whole = harness({ '/whole': { body: bytesOf(MIB + 100), sized: false } })
    await drain(await whole.site.open('/whole', undefined, undefined, undefined, '', true))
    expect(whole.behinds.length).toBeGreaterThan(1)
    expect(whole.behinds.every((behind) => behind)).toBe(true)
    const front = harness({ '/big': { body: bytesOf(3 * MIB) } })
    await drain(await front.site.open('/big'))
    expect(front.behinds).toEqual([false, false, false])
  })

  it('asks the row once for a chunk that is asked for again while it is being read, and gives every asker the bytes', async () => {
    const body = bytesOf(1000)
    let answer = (): void => {}
    const { site, calls } = harness({ '/f': { body } }, { read: async () => await new Promise((resolve) => { answer = () => { resolve({ status: 200, headers: [], size: body.length, bytes: body, end: true }) } }) })
    const opens = [site.open('/f'), site.open('/f', undefined, undefined, undefined, '', true), site.open('/f')]
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(calls).toHaveLength(1)
    answer()
    const files = await Promise.all(opens)
    for (const file of files) expect(await drain(file)).toEqual(body)
    expect(calls).toHaveLength(1)
  })

  it('asks the row again for a chunk that is another path, another query, or another range, and for one whose read was stopped by every asker leaving', async () => {
    const { site, calls, signals } = harness({ '/a': { body: bytesOf(3 * MIB) }, '/b': { body: bytesOf(10) } }, { read: async () => await new Promise(() => {}) })
    const first = new AbortController()
    const second = new AbortController()
    const open = (path: string, signal: AbortSignal, query = '', range?: { start: number, end: number }): Promise<unknown> => site.open(path, range, signal, undefined, query).catch((error: unknown) => error)
    const waiting = [open('/a', first.signal), open('/a', first.signal, 'q=1'), open('/a', first.signal, '', { start: 10, end: 20 }), open('/b', first.signal)]
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(calls).toHaveLength(4)
    first.abort(new Error('left'))
    await Promise.all(waiting)
    expect(signals.every((signal) => signal?.aborted === true)).toBe(true)
    void open('/a', second.signal)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(calls).toHaveLength(5)
    expect(signals[4]?.aborted).toBe(false)
    second.abort(new Error('left'))
  })

  it('stops the read of a chunk only when every one that asked for it has gone, and lets the others have the bytes', async () => {
    const body = bytesOf(100)
    let answer = (): void => {}
    const { site, calls, signals } = harness({ '/f': { body } }, { read: async () => await new Promise((resolve) => { answer = () => { resolve({ status: 200, headers: [], size: body.length, bytes: body, end: true }) } }) })
    const leaving = new AbortController()
    const staying = new AbortController()
    const gone = site.open('/f', undefined, leaving.signal).catch((error: unknown) => error)
    const kept = site.open('/f', undefined, staying.signal)
    await new Promise((resolve) => setTimeout(resolve, 5))
    leaving.abort(new Error('left'))
    expect(await gone).toEqual(new Error('left'))
    expect(signals[0]?.aborted).toBe(false)
    answer()
    expect(await drain(await kept)).toEqual(body)
    expect(calls).toHaveLength(1)
  })

  it('moves the read of a chunk up when a request a page waits on asks for it while it is only being kept for later', async () => {
    const body = bytesOf(100)
    let answer = (): void => {}
    const { site, claims } = harness({ '/f': { body } }, { read: async () => await new Promise((resolve) => { answer = () => { resolve({ status: 200, headers: [], size: body.length, bytes: body, end: true }) } }) })
    const later = site.open('/f', undefined, undefined, undefined, '', true)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(claims).toHaveLength(1)
    expect(claims[0]?.behind).toBe(true)
    const front = site.open('/f')
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(claims).toHaveLength(1)
    expect(claims[0]?.behind).toBe(false)
    answer()
    await Promise.all([later, front])
  })

  it('reads only the chunks of a range, from its offset', async () => {
    const body = bytesOf(3 * MIB)
    const { site, calls } = harness({ '/big': { body } })
    const range = { start: MIB + 10, end: MIB + 29 }
    const file = await site.open('/big', range)
    expect(file.size).toBe(3 * MIB)
    expect(Buffer.from(await drain(file)).equals(Buffer.from(body.subarray(range.start, range.end + 1)))).toBe(true)
    expect(calls).toEqual([{ path: '/big', query: '', offset: range.start, length: 20 }])
  })

  it('hands the query to every read of the answer and keeps the first chunk for the request that reopens it', async () => {
    const body = bytesOf(100)
    const { site, calls } = harness({ '/q': { body } })
    await drain(await site.open('/q', undefined, undefined, undefined, 'a=1&b=2'))
    await drain(await site.open('/q', undefined, undefined, undefined, 'a=1&b=2'))
    expect(calls).toEqual([{ path: '/q', query: 'a=1&b=2', offset: 0, length: MIB }])
  })

  it('holds an answer with no size whole, in the budget, and serves it as a file of the length it turned out to have', async () => {
    const body = bytesOf(MIB + 100)
    const { site, calls, reserved, released } = harness({ '/u': { body, sized: false } })
    const file = await site.open('/u')
    expect(file.size).toBe(body.length)
    expect(reserved.reduce((a, b) => a + b, 0)).toBe(body.length)
    expect(Buffer.from(await drain(file)).equals(Buffer.from(body))).toBe(true)
    expect(released.reduce((a, b) => a + b, 0)).toBe(body.length)
    expect(calls.map((call) => call.offset)).toEqual([0, MIB])
  })

  it('cuts a range from an answer with no size, and refuses the same answer growing between two reads', async () => {
    const body = bytesOf(500)
    const first = harness({ '/u': { body, sized: false } })
    const part = await first.site.open('/u', { start: 100, end: 199 })
    expect(part.size).toBe(500)
    expect(Buffer.from(await drain(part)).equals(Buffer.from(body.subarray(100, 200)))).toBe(true)

    // An answer long enough that its chunks outrun what the site keeps, read again with one more byte than before.
    const big = bytesOf(6 * MIB + 1)
    let length = 6 * MIB
    const growing = harness({}, { read: (call) => ({ status: 200, headers: [], size: null, bytes: big.subarray(call.offset, Math.min(call.offset + call.length, length)), end: call.offset + call.length >= length }) })
    await drain(await growing.site.open('/g'))
    length = 6 * MIB + 1
    await expect(growing.site.open('/g', { start: 1, end: 2 })).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('gives the budget back when an answer with no size cannot be held, and when it is too long, once the chunks kept have been let go of', async () => {
    vi.useFakeTimers()
    const refused = harness({ '/u': { body: bytesOf(10), sized: false } }, { reserve: false })
    await expect(refused.site.open('/u')).rejects.toMatchObject({ failure: 'unavailable' })
    const endless = harness({}, { read: (call) => ({ status: 200, headers: [], size: null, bytes: bytesOf(call.length), end: false }) })
    await expect(endless.site.open('/e')).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(endless.held()).toBe(0)
  })

  it('serves a status other than 200 with the body it came with, and a redirect with its location as the address it is served at', async () => {
    const { site } = harness({
      '/missing': { status: 404, body: new TextEncoder().encode('no such page') },
      '/old': { status: 301, body: new Uint8Array(0), headers: [{ name: 'Location', value: 'fixproto://other' }] },
      '/none': { status: 204, body: new Uint8Array(0) }
    })
    const missing = await site.open('/missing')
    expect(missing.status).toBe(404)
    expect(new TextDecoder().decode(await drain(missing))).toBe('no such page')
    expect((await site.open('/old')).headers).toEqual({ location: 'https://other.fixproto.orivon/' })
    const none = await site.open('/none')
    expect([none.status, none.size]).toEqual([204, 0])
    expect(await drain(none)).toHaveLength(0)
  })

  it('says a path is not found when the row answers a 404 with no byte and no type, so the browser words it', async () => {
    const { site } = harness({ '/typed': { status: 404, body: new Uint8Array(0), headers: [{ name: 'content-type', value: 'text/html' }] } })
    await expect(site.open('/nothing')).rejects.toMatchObject({ failure: 'not-found' })
    expect((await site.open('/typed')).status).toBe(404)
  })

  it('refuses an answer that breaks a rule as a fault of the source, and does so for a later read of the same answer too', async () => {
    const status = harness({ '/s': { status: 206, body: bytesOf(5) } })
    await expect(status.site.open('/s')).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })

    let changed = false
    const body = bytesOf(2 * MIB)
    const moved = harness({}, { read: (call) => ({ status: changed && call.offset > 0 ? 404 : 200, headers: [], size: body.length, bytes: body.subarray(call.offset, call.offset + call.length), end: call.offset + call.length >= body.length }) })
    const file = await moved.site.open('/m')
    changed = true
    await expect(drain(file)).rejects.toMatchObject({ failure: 'unverifiable' })

    const silent = harness({}, { read: () => ({ status: 200, headers: [], size: 10, bytes: new Uint8Array(0), end: false }) })
    await expect(silent.site.open('/z')).rejects.toBeInstanceOf(ResolutionError)
  })

  it('takes a later good answer for a path it once answered with a temporary error', async () => {
    let down = true
    const body = bytesOf(5)
    const { site } = harness({}, { read: () => down ? { status: 503, headers: [], size: 4, bytes: bytesOf(4), end: true } : { status: 200, headers: [], size: 5, bytes: body, end: true } })
    expect((await site.open('/a.png')).status).toBe(503)
    down = false
    const again = await site.open('/a.png')
    expect(again.status).toBe(200)
    expect(await drain(again)).toHaveLength(5)
    expect(site.ddoc().status).toBe('unchecked')
  })

  it('says a temporary error in the middle of an answer is a source that could not be reached, not a failed check', async () => {
    let down = false
    const body = bytesOf(2 * MIB)
    const { site } = harness({}, { read: (call) => down && call.offset > 0 ? { status: 503, headers: [], size: body.length, bytes: new Uint8Array(0), end: false } : { status: 200, headers: [], size: body.length, bytes: body.subarray(call.offset, call.offset + call.length), end: call.offset + call.length >= body.length } })
    const file = await site.open('/m')
    down = true
    await expect(drain(file)).rejects.toMatchObject({ failure: 'unavailable' })
    expect(site.ddoc().status).toBe('unchecked')
  })

  it('reads again, not from memory, when the path or the query is another', async () => {
    const { site, calls } = harness({ '/a': { body: bytesOf(4) }, '/b': { body: bytesOf(4) } })
    await drain(await site.open('/a'))
    await drain(await site.open('/b'))
    await drain(await site.open('/a', undefined, undefined, undefined, 'x=1'))
    expect(calls.map((call) => `${call.path}?${call.query}`)).toEqual(['/a?', '/b?', '/a?x=1'])
  })

  it('refuses a path or a query it is not asked about', async () => {
    const { site, calls } = harness({})
    await expect(site.open('no-slash')).rejects.toMatchObject({ failure: 'not-found' })
    await expect(site.open(`/${'a'.repeat(1100)}`)).rejects.toMatchObject({ failure: 'not-found' })
    await expect(site.open('/a', undefined, undefined, undefined, 'q'.repeat(2100))).rejects.toMatchObject({ failure: 'not-found' })
    expect(calls).toHaveLength(0)
  })

  it('stops reading when the request that opened it goes away', async () => {
    const body = bytesOf(3 * MIB)
    const { site, calls } = harness({ '/big': { body } })
    const stop = new AbortController()
    const file = await site.open('/big', undefined, stop.signal)
    const iterator = file.body[Symbol.asyncIterator]()
    await iterator.next()
    await iterator.return?.()
    expect(calls.length).toBeLessThanOrEqual(3)
  })

  it('charges the chunks it keeps for the request that follows to the budget of its partition, and gives them back when it forgets them', async () => {
    vi.useFakeTimers()
    const { site, held } = harness({ '/big': { body: bytesOf(3 * MIB) } })
    await drain(await site.open('/big'))
    expect(held()).toBe(3 * MIB)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(held()).toBe(0)
  })

  it('keeps no chunk the budget has no room for, so the next request asks the row again', async () => {
    const { site, calls } = harness({ '/big': { body: bytesOf(MIB / 2) } }, { reserve: false })
    await drain(await site.open('/big'))
    await drain(await site.open('/big'))
    expect(calls).toHaveLength(2)
  })
})

describe('a row\'s mount asked what a path is, and the entries of a folder', () => {
  const none = new Uint8Array(0)
  const answered = (entry: unknown, over: Record<string, unknown> = {}): unknown => ({ status: 200, headers: [], size: null, bytes: none, end: true, entry, ...over })

  it('asks the row for the entries of a folder with the form list and no byte, and takes them as the folder\'s', async () => {
    const entries = [{ name: 'a.txt', kind: 'file', size: 5 }, { name: 'docs', kind: 'folder', size: 40 }]
    const { site, calls } = harness({}, { read: () => answered({ kind: 'folder', entries, more: true }) })
    expect(await site.folder?.('/')).toEqual({ kind: 'folder', entries, more: true })
    expect(calls).toEqual([{ path: '/', query: '', offset: 0, length: 0, form: 'list' }])
  })

  it('lists a file as a file with no entries, and a folder that says nothing of more as one with no more', async () => {
    expect(await harness({}, { read: () => answered({ kind: 'file', size: 5 }) }).site.folder?.('/a.txt')).toEqual({ kind: 'file', entries: [], more: false })
    expect(await harness({}, { read: () => answered({ kind: 'folder', entries: [] }) }).site.folder?.('/')).toEqual({ kind: 'folder', entries: [], more: false })
  })

  it('asks the row what a path is with the form stat, and calls a folder a directory as the content readers do', async () => {
    const { site, calls } = harness({}, { read: (call) => answered(call.path === '/docs' ? { kind: 'folder', size: 40 } : { kind: 'file', size: 5 }) })
    expect(await site.stat?.('/docs')).toEqual({ kind: 'directory', size: 40 })
    expect(await site.stat?.('/a.txt')).toEqual({ kind: 'file', size: 5 })
    expect(calls.map((call) => call.form)).toEqual(['stat', 'stat'])
  })

  it('says a path the row answers 404 for is not found, with no entry', async () => {
    const { site } = harness({}, { read: () => ({ status: 404, headers: [], size: 0, bytes: none, end: true }) })
    await expect(site.folder?.('/nothing')).rejects.toMatchObject({ failure: 'not-found' })
    await expect(site.stat?.('/nothing')).rejects.toMatchObject({ failure: 'not-found' })
  })

  it('says a row that answers a form with no entry cannot say, and one that answers another status is unavailable', async () => {
    const plain = harness({ '/': { body: bytesOf(3) } })
    await expect(plain.site.folder?.('/')).rejects.toMatchObject({ failure: 'unsupported' })
    await expect(plain.site.stat?.('/')).rejects.toMatchObject({ failure: 'unsupported' })
    const failing = harness({}, { read: () => ({ status: 503, headers: [], size: null, bytes: none, end: true }) })
    await expect(failing.site.stat?.('/')).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('refuses a list with no entries and a stat with no size, and an entry past the contract\'s bounds, as faults of the source', async () => {
    await expect(harness({}, { read: () => answered({ kind: 'folder' }) }).site.folder?.('/')).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    await expect(harness({}, { read: () => answered({ kind: 'file' }) }).site.stat?.('/')).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    const many = Array.from({ length: 1001 }, (_, index) => ({ name: `f${String(index)}`, kind: 'file', size: 1 }))
    await expect(harness({}, { read: () => answered({ kind: 'folder', entries: many, more: false }) }).site.folder?.('/')).rejects.toMatchObject({ failure: 'unverifiable' })
  })

  it('refuses a path it cannot ask about before it asks the row', async () => {
    const { site, calls } = harness({}, { read: () => answered({ kind: 'file', size: 1 }) })
    await expect(site.stat?.('no-slash')).rejects.toMatchObject({ failure: 'not-found' })
    expect(calls).toEqual([])
  })

  it('says unverifiable, a fault of the source, when the row says the bytes it read fail their check', async () => {
    const lied = { status: 502, headers: [], size: null, bytes: none, end: true, problem: 'unverifiable', detail: 'Block 2 does not hash.' }
    const { site } = harness({}, { read: () => lied })
    await expect(site.open('/a')).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true, said: 'Block 2 does not hash.' })
    await expect(site.folder?.('/')).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    await expect(site.stat?.('/')).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('says a file is a listing when the row says the bytes are the page of a folder, and says nothing of it otherwise', async () => {
    const page = bytesOf(30)
    const { site } = harness({ '/docs/': { body: page, headers: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }] }, '/a': { body: bytesOf(3) } }, {
      read: (call) => call.path === '/docs/'
        ? { status: 200, headers: [{ name: 'content-type', value: 'text/html; charset=utf-8' }], size: 30, bytes: page.subarray(call.offset, call.offset + call.length), end: true, listing: true }
        : { status: 200, headers: [], size: 3, bytes: bytesOf(3), end: true }
    })
    const listing = await site.open('/docs/')
    expect(listing.listing).toBe(true)
    expect(Buffer.from(await drain(listing)).equals(Buffer.from(page))).toBe(true)
    expect((await site.open('/a')).listing).toBeUndefined()
  })
})

describe('a row\'s mount reports DDOC from what the browser refused of its answers', () => {
  const lied = { status: 502, headers: [], size: null, bytes: new Uint8Array(0), end: true, problem: 'unverifiable', detail: 'Block 2 does not hash.' }

  it('is failed, naming the path, once a read is refused as unverifiable, whoever asked for it and wherever in the file it was', async () => {
    const body = bytesOf(2 * MIB)
    const { site } = harness({}, { read: (call) => call.path === '/bad.js' ? lied : call.path === '/late.js' && call.offset > 0 ? lied : { status: 200, headers: [], size: body.length, bytes: body.subarray(call.offset, call.offset + call.length), end: call.offset + call.length >= body.length } })
    await expect(site.open('/good.js')).resolves.toBeDefined()
    expect(site.ddoc()).toEqual({ status: 'unchecked', refusals: [] })
    await expect(site.open('/bad.js')).rejects.toMatchObject({ failure: 'unverifiable' })
    expect(site.ddoc()).toEqual({ status: 'failed', resource: '/bad.js', refusals: [{ source: 'p0123456789ab', resource: '/bad.js' }] })
    await expect(drain(await site.open('/late.js'))).rejects.toMatchObject({ failure: 'unverifiable' })
    expect(site.ddoc()).toEqual({ status: 'failed', resource: '/bad.js', refusals: [{ source: 'p0123456789ab', resource: '/bad.js' }, { source: 'p0123456789ab', resource: '/late.js' }] })
  })

  it('is failed by a folder or a path the row answered as unverifiable, and by an answer that breaks the contract', async () => {
    const listed = harness({}, { read: () => lied })
    await expect(listed.site.folder?.('/docs')).rejects.toMatchObject({ failure: 'unverifiable' })
    expect(listed.site.ddoc()).toMatchObject({ status: 'failed', resource: '/docs' })
    const broken = harness({ '/s': { status: 206, body: bytesOf(5) } })
    await expect(broken.site.open('/s')).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    expect(broken.site.ddoc()).toMatchObject({ status: 'failed', resource: '/s' })
  })

  it('stays unchecked for a path that is not there, a row that could not be reached, and a path it is not asked about', async () => {
    const { site } = harness({}, { read: (call) => { if (call.path === '/gone') throw new ResolutionError('unavailable', 'the integration did not answer'); return { status: 404, headers: [], size: 0, bytes: new Uint8Array(0), end: true } } })
    await expect(site.open('/missing')).rejects.toMatchObject({ failure: 'not-found' })
    await expect(site.open('/gone')).rejects.toMatchObject({ failure: 'unavailable' })
    await expect(site.open('no-slash')).rejects.toMatchObject({ failure: 'not-found' })
    expect(site.ddoc()).toEqual({ status: 'unchecked', refusals: [] })
  })
})
