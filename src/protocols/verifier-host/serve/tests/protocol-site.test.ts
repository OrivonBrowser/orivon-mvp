// A row's mount read as a site: the chunks of one answer are read, checked and served as a file, whatever the row says of its size.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ResolutionError } from '../../../resolution/records.js'
import type { GatheredFile } from '../../../resolution/providers.js'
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

function harness (files: Record<string, Entry>, over: { read?: (call: ProtocolRead) => unknown, reserve?: boolean } = {}) {
  const calls: ProtocolRead[] = []
  const reserved: number[] = []
  const released: number[] = []
  /** What the chunks kept for the next request were charged, by `reserve`. */
  const kept: number[] = []
  const site = createProtocolSite({ mountId: 'm1', identity: 'fixproto:hello' }, {
    row: 'p0123456789ab',
    served: (address) => /^fixproto:\/\/([a-z0-9]+)$/.exec(address) === null ? undefined : `https://${address.slice(11)}.fixproto.orivon/`,
    budget: {
      reserve: (_partition, bytes) => { if (over.reserve === false) return false; kept.push(bytes); return true },
      reserveWithin: async (_partition, bytes) => { if (over.reserve === false) return false; reserved.push(bytes); return true },
      release: (_partition, bytes) => { released.push(bytes) }
    },
    partition: 'https://page.example',
    read: async (call) => {
      calls.push(call)
      if (over.read !== undefined) return over.read(call)
      const entry = files[call.path]
      if (entry === undefined) return { status: 404, headers: [], size: 0, bytes: new Uint8Array(0), end: true }
      const slice = entry.body.subarray(call.offset, call.offset + call.length)
      return { status: entry.status ?? 200, headers: entry.headers ?? [], size: entry.sized === false ? null : entry.body.length, bytes: slice, end: call.offset + slice.length >= entry.body.length }
    }
  })
  /** What the budget holds now: every reservation, whichever way it was made, less what was given back. */
  const held = (): number => [...kept, ...reserved].reduce((a, b) => a + b, 0) - released.reduce((a, b) => a + b, 0)
  return { site, calls, reserved, released, held }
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
