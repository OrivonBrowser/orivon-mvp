import { describe, expect, it } from 'vitest'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { bundleTreeFromLeaves } from '../../../broker/policy/bundle-hash.js'
import { DDOC_PATH } from '../../../loader/ddoc-declaration.js'
import { leafOf } from '../../../loader/leaf-hash.js'
import { checkReport } from '../../../standards/record-identity.js'
import type { GatheredFile, MountedSite } from '../../resolution/providers.js'
import { ResolutionError } from '../../resolution/records.js'
import type { NameRecord } from '../../resolution/records.js'
import { GatherCallFailed } from '../gather-asker.js'
import type { GatherAsk, GatherAsker } from '../gather-asker.js'
import { SPACE_CALLS_AT_ONCE, SPACE_CALLS_QUEUED } from '../call-turns.js'
import { INTEGRATION_NOT_TUNNELLED, acceptedGatherSources, createIntegrationSource, gatherRows, gatherValueOf } from '../integration-source.js'
import { partitionStoreKey } from '../partition-key.js'
import { MAX_GATHER_READ_BYTES } from '../protocol.js'
import type { FetchRoute, GatherSource } from '../protocol.js'
import { arweaveContent, ipfsContent, ipnsKey as ipnsKeyPointer, magnetContent } from '../../resolution/tests/content-pointers.test-helpers.js'

const MIB = 1024 * 1024
const ROW = 'https://arweave.example#arw-source'
const SALT = 'aabbccdd'
const ARW = 'a'.repeat(43)
const SOURCE: GatherSource = { row: ROW, record: 'arw', name: 'Arweave example' }
const TEXT = new TextEncoder()

/** A record of a kind no source of Arweave or torrent records is mounted with. */
const ipnsKey = (key = 'k51qzi5uqu5dexample'): NameRecord => ({ type: 'ipfs', pointer: ipnsKeyPointer(key), provenance: { via: 'fixture' } })
const arweave = (id = ARW): NameRecord => ({ type: 'arw', pointer: arweaveContent(id), provenance: { via: 'fixture' } })
const anchor = (bundleHash: string): NameRecord => ({ type: 'ddoc', pointer: { kind: 'ddoc-root', bundleHash }, provenance: { via: 'fixture' } })

interface Call { readonly ask: GatherAsk }
type Behaviour = (ask: GatherAsk, signal: AbortSignal | undefined) => unknown | Promise<unknown>

interface Rig {
  readonly asker: GatherAsker
  readonly calls: Call[]
  /** Most calls outstanding at once. */
  readonly widest: () => number
}

/** An asker that answers with `behaviour`, recording each call. */
function rig (behaviour: Behaviour): Rig {
  const calls: Call[] = []
  let outstanding = 0
  let widest = 0
  const asker: GatherAsker = {
    ask: async (ask, signal) => {
      calls.push({ ask })
      outstanding++
      widest = Math.max(widest, outstanding)
      try {
        const answer = await behaviour(ask, signal)
        if (answer instanceof Error) throw answer
        return answer
      } finally {
        outstanding--
      }
    },
    reply: () => {},
    progress: () => {}
  }
  return { asker, calls, widest: () => widest }
}

interface Store {
  readonly files: Record<string, Uint8Array>
  /** What the source answers a mount with, over the defaults. */
  readonly mount?: Record<string, unknown>
  readonly report?: Record<string, unknown>
}

/** A source holding `store`, serving files by path with `/` and a folder resolving to its index. */
function holding (store: Store, over: (ask: GatherAsk, signal: AbortSignal | undefined) => unknown | undefined = () => undefined): Behaviour {
  return (ask, signal) => {
    const special = over(ask, signal)
    if (special !== undefined) return special
    const { call } = ask
    if (call.fn === 'mount') return { mountId: 'm1', identity: `arw:${ARW}`, pointers: [], ddoc: { status: 'met', refusals: [] }, ...store.mount }
    if (call.fn === 'report') return { status: 'met', refusals: [], ...store.report }
    const wanted = call.path.endsWith('/') ? `${call.path}index.html` : call.path
    const bytes = store.files[wanted] ?? store.files[`${wanted}/index.html`]
    if (bytes === undefined) return { found: false, bytes: new Uint8Array(0) }
    const servedPath = store.files[wanted] === undefined ? `${wanted}/index.html` : wanted
    const typed = servedPath.includes('.') ? {} : { contentType: 'text/html; charset=utf-8' }
    return { found: true, servedPath, size: bytes.length, ...typed, bytes: bytes.subarray(call.offset, call.offset + call.length) }
  }
}

const filled = (length: number, seed = 1): Uint8Array => Uint8Array.from({ length }, (_, index) => (index * 7 + seed) % 251)
const equal = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, index) => byte === b[index])

async function bytesOf (file: GatheredFile): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  for await (const chunk of file.body) parts.push(chunk)
  return Buffer.concat(parts)
}

/** `partition` null is a load with no profile space. */
async function mounted (store: Store, over?: Parameters<typeof holding>[1], records: readonly NameRecord[] = [arweave()], partition: string | null = 'https://site.eth', from: GatherSource = SOURCE): Promise<{ site: MountedSite, test: Rig }> {
  const test = rig(holding(store, over))
  const source = createIntegrationSource({ source: from, asker: test.asker, salt: SALT })
  return { site: await source.mount('site.eth', records, undefined, partition ?? undefined), test }
}

async function failure (promise: Promise<unknown>): Promise<ResolutionError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof ResolutionError) return error
    throw error
  }
  throw new Error('expected a ResolutionError, none came')
}

const reads = (test: Rig): Array<{ path: string, offset: number, length: number }> =>
  test.calls.flatMap(({ ask }) => ask.call.fn === 'read' ? [{ path: ask.call.path, offset: ask.call.offset, length: ask.call.length }] : [])

describe('the value a source is mounted with', () => {
  it('is the one spelling each record type uses', () => {
    expect(gatherValueOf('arw', arweaveContent(ARW))).toBe(ARW)
    expect(gatherValueOf('magnet', magnetContent('ab'.repeat(20), 1))).toBe(`btih:${'ab'.repeat(20)}`)
    expect(gatherValueOf('magnet', magnetContent('ab'.repeat(32), 2))).toBe(`btmh:1220${'ab'.repeat(32)}`)
  })

  it('is none for a pointer of another kind, which the row then does not claim', () => {
    expect(gatherValueOf('arw', ipfsContent('bafy'))).toBeUndefined()
    const source = createIntegrationSource({ source: SOURCE, asker: rig(() => undefined).asker, salt: SALT })
    expect(source.supports([arweave()])).toBe(true)
    expect(source.supports([ipnsKey()])).toBe(false)
  })
})

describe('a source that lost the mounts it had', () => {
  /** Refuses the first `lost` reads of the first mount, as main does once the source's host started again, and hands a new id for each mount. */
  const forgetful = (files: Record<string, Uint8Array>, again: Record<string, unknown> = {}): { behaviour: Behaviour, mounts: () => number } => {
    let mounts = 0
    const behaviour = holding({ files }, (ask) => {
      if (ask.call.fn === 'mount') return { mountId: `m${String(++mounts)}`, identity: `arw:${ARW}`, pointers: [], ddoc: { status: 'met', refusals: [] }, ...(mounts > 1 ? again : {}) }
      if (ask.call.fn === 'read' && ask.call.mountId === 'm1') return new GatherCallFailed('denied', 'no such mount')
      return undefined
    })
    return { behaviour, mounts: () => mounts }
  }

  it('is mounted again, once, and the read goes on', async () => {
    const source = forgetful({ '/index.html': TEXT.encode('<h1>hi</h1>'), '/more.html': TEXT.encode('more') })
    const test = rig(source.behaviour)
    const site = await createIntegrationSource({ source: SOURCE, asker: test.asker, salt: SALT }).mount('site.eth', [arweave()], undefined, 'https://site.eth')
    const both = await Promise.all([site.open('/'), site.open('/more.html')])
    expect(await Promise.all(both.map(async (file) => new TextDecoder().decode(await bytesOf(file))))).toEqual(['<h1>hi</h1>', 'more'])
    expect(source.mounts()).toBe(2)
  })

  it('serves nothing from a new mount that reads another content', async () => {
    const test = rig(forgetful({ '/index.html': TEXT.encode('other') }, { identity: `arw:${'b'.repeat(43)}` }).behaviour)
    const site = await createIntegrationSource({ source: SOURCE, asker: test.asker, salt: SALT }).mount('site.eth', [arweave()], undefined, 'https://site.eth')
    expect((await failure(site.open('/'))).message).toContain('another content')
  })
})

describe('mounting', () => {
  it('asks for the record\'s value under a key for the profile space, never the space itself', async () => {
    const { test } = await mounted({ files: {} })
    const call = test.calls[0]?.ask
    expect(call).toMatchObject({ row: ROW, onBehalfOf: 'load of site.eth', call: { fn: 'mount', recordType: 'arw', value: ARW } })
    const key = partitionStoreKey(SALT, 'https://site.eth')
    expect(call?.partition).toBe(key)
    expect(call?.call).toMatchObject({ partition: key })
    // The origin goes to main beside the key, which makes the stamp the source is handed from it: the key and the call the source is asked name no origin.
    expect(call?.origin).toBe('https://site.eth')
    expect(JSON.stringify({ ...call, origin: undefined })).not.toContain('https://site.eth')
  })

  it('asks under another key for a site read through a tunnel than for the same site read directly, and the same key for the same route', async () => {
    const keyOn = async (route?: FetchRoute): Promise<string | undefined> => {
      const test = rig(holding({ files: {} }))
      await createIntegrationSource({ source: SOURCE, asker: test.asker, salt: SALT, ...(route === undefined ? {} : { route }) }).mount('site.eth', [arweave()], undefined, 'https://site.eth')
      return test.calls[0]?.ask.partition
    }
    const [direct, named, nym, again, socks] = [await keyOn(), await keyOn('direct'), await keyOn('nym'), await keyOn('nym'), await keyOn('socks5')]
    expect(named).toBe(direct)
    expect(again).toBe(nym)
    expect(new Set([direct, nym, socks]).size).toBe(3)
    expect(nym).toBe(partitionStoreKey(SALT, 'nym\nhttps://site.eth'))
  })

  it.each(['nym', 'socks5', 'integration'] as const)('names the %s tunnel on every call a load of a website on it makes, the mount, each read of a file and the report, so main answers each by the instance on that tunnel', async (route) => {
    const test = rig(holding({ files: { '/index.html': TEXT.encode('<h1>hi</h1>'), '/more.html': TEXT.encode('more') } }))
    const site = await createIntegrationSource({ source: SOURCE, asker: test.asker, salt: SALT, route }).mount('site.eth', [arweave()], undefined, 'https://site.eth')
    await bytesOf(await site.open('/'))
    await bytesOf(await site.open('/more.html'))
    const made = test.calls.map(({ ask }) => ask.call.fn)
    expect(made, 'the load made a mount, reads and a report').toEqual(expect.arrayContaining(['mount', 'read', 'report']))
    expect(test.calls.map(({ ask }) => ask.route), 'no call of the load names another route, or none').toEqual(made.map(() => route))
  })

  it('names no tunnel on any call of a load that is direct', async () => {
    const test = rig(holding({ files: { '/index.html': TEXT.encode('<h1>hi</h1>') } }))
    const site = await createIntegrationSource({ source: SOURCE, asker: test.asker, salt: SALT }).mount('site.eth', [arweave()], undefined, 'https://site.eth')
    await bytesOf(await site.open('/'))
    expect(test.calls.length).toBeGreaterThan(1)
    expect(test.calls.every(({ ask }) => !('route' in ask))).toBe(true)
  })

  it('gives a load that has no profile space a new key every time, so the source can file nothing under it', async () => {
    const first = await mounted({ files: {} }, undefined, [arweave()], null)
    const second = await mounted({ files: {} }, undefined, [arweave()], null)
    const keys = [first, second].map(({ test }) => test.calls[0]?.ask.partition)
    expect(keys[0]).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(keys[0]).not.toBe(keys[1])
  })

  it('reports the identity the source named, as the identity text and not as content the core checked', async () => {
    const { site } = await mounted({ files: {} })
    expect(site.root).toEqual({ identity: `arw:${ARW}` })
    expect(checkReport('arw', arweave(), site.root, site.pointers)).toEqual({ ok: true, fixed: true })
  })

  it('refuses, by the core\'s own check, an identity that is not the record\'s', async () => {
    const { site } = await mounted({ files: {}, mount: { identity: `arw:${'b'.repeat(43)}` } })
    expect(checkReport('arw', arweave(), site.root, site.pointers)).toMatchObject({ ok: false })
  })

  it('vouches for no identity when the source names none', async () => {
    const { site } = await mounted({ files: {}, mount: { identity: null } })
    expect(site.root).toBeUndefined()
  })

  it('starts the chain with the hop the host built from the record, whatever the source says', async () => {
    const { site } = await mounted({ files: {}, mount: { pointers: [{ step: 'ipns-record', subject: 'k', target: 't', sequence: '3' }] } })
    expect(site.pointers[0]).toMatchObject({ step: 'contenthash', name: 'site.eth', pointer: arweaveContent(ARW), record: 'arw' })
  })

  describe('the hops a source says it followed', () => {
    it('are dropped for a record that names its content by hash: it fixes the identity, and a hop would let the source choose', async () => {
      const { site } = await mounted({ files: {}, mount: { pointers: [{ step: 'ipns-record', subject: 'k', target: 't', sequence: '3' }, { step: 'dnslink', subject: 'example.com', target: '/ipfs/x' }] } })
      expect(site.pointers).toHaveLength(1)
      expect(checkReport('arw', arweave(), { identity: `arw:${'b'.repeat(43)}` }, site.pointers)).toMatchObject({ ok: false })
    })

    it('are at most four, or the source has sent what no source may', async () => {
      const pointers = Array.from({ length: 5 }, () => ({ step: 'ipns-record', subject: 'k', target: 't' }))
      expect(await failure(mounted({ files: {}, mount: { pointers } }))).toMatchObject({ failure: 'unverifiable', sourceFault: true })
    })
  })

  it('refuses, as a source fault, a mount answered in a shape that is not one', async () => {
    for (const mount of [{ mountId: '' }, { mountId: 'has space' }, { mountId: 'x'.repeat(65) }, { identity: 'has space' }, { ddoc: { status: 'weird', refusals: [] } }, { ddoc: { status: 'met', refusals: new Array(17).fill('/a') } }]) {
      const error = await failure(mounted({ files: {}, mount }))
      expect(error, JSON.stringify(mount)).toMatchObject({ failure: 'unverifiable', sourceFault: true })
    }
  })

  it('moves on to the next row when the source does not answer in time, without calling it at fault', async () => {
    const test = rig(() => new GatherCallFailed('timeout', 'the source did not answer in time'))
    const source = createIntegrationSource({ source: SOURCE, asker: test.asker, salt: SALT })
    const error = await failure(source.mount('site.eth', [arweave()], undefined, 'p'))
    expect(error).toMatchObject({ failure: 'unavailable', sourceFault: false })
    expect(error.message).toContain('Arweave example')
    expect(error.message).toContain('did not answer in time')
  })

  it('moves on when the load is given up', async () => {
    const controller = new AbortController()
    const test = rig((_ask, signal) => new Promise<never>((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(signal.reason) }) }))
    const source = createIntegrationSource({ source: SOURCE, asker: test.asker, salt: SALT })
    const pending = source.mount('site.eth', [arweave()], controller.signal, 'p')
    controller.abort(new Error('gave up'))
    await expect(pending).rejects.toThrow('gave up')
  })

  it('marks a mount that is refused as lasting, and a mount that ran out of time as one that may pass', async () => {
    const mountFailing = async (code: 'denied' | 'timeout'): Promise<unknown> => await failure(createIntegrationSource({ source: SOURCE, asker: rig(() => new GatherCallFailed(code, code)).asker, salt: SALT }).mount('site.eth', [arweave()], undefined, 'p'))
    expect(await mountFailing('denied')).toMatchObject({ failure: 'unavailable', lasting: true })
    expect((await mountFailing('timeout') as ResolutionError).lasting).toBeUndefined()
  })

  it('says why a record it cannot take is not its to load', async () => {
    const source = createIntegrationSource({ source: SOURCE, asker: rig(() => undefined).asker, salt: SALT })
    expect(await failure(source.mount('site.eth', [ipnsKey()], undefined, 'p'))).toMatchObject({ failure: 'unsupported' })
  })
})

describe('reading a file', () => {
  it('serves a small file from one read, with the size, the path it was served under and a type for a path with no extension', async () => {
    const { site, test } = await mounted({ files: { '/index.html': TEXT.encode('<h1>hi</h1>') } })
    const file = await site.open('/')
    expect(file).toMatchObject({ servedPath: '/index.html', size: 11 })
    expect('contentType' in file).toBe(false)
    expect(new TextDecoder().decode(await bytesOf(file))).toBe('<h1>hi</h1>')
    expect(reads(test)).toEqual([{ path: '/', offset: 0, length: MAX_GATHER_READ_BYTES }])
  })

  it('types a path with no extension by the source\'s word, within the types a site needs', async () => {
    const { site } = await mounted({ files: { '/about/index.html': TEXT.encode('x') } })
    expect(await site.open('/about')).toMatchObject({ servedPath: '/about/index.html' })
    const { site: other } = await mounted({ files: { '/data': TEXT.encode('x') } }, (ask) => ask.call.fn === 'read' ? { found: true, servedPath: '/data', size: 1, contentType: 'text/html; charset=utf-8', bytes: TEXT.encode('x') } : undefined)
    expect(await other.open('/data')).toMatchObject({ contentType: 'text/html; charset=utf-8' })
    const { site: odd } = await mounted({ files: {} }, (ask) => ask.call.fn === 'read' ? { found: true, servedPath: '/data', size: 1, contentType: 'application/x-msdownload', bytes: TEXT.encode('x') } : undefined)
    expect(await odd.open('/data')).toMatchObject({ contentType: 'application/octet-stream' })
  })

  it('reads a file of several megabytes in 1 MiB chunks, whole and in order', async () => {
    const big = filled(Math.floor(2.5 * MIB))
    const { site, test } = await mounted({ files: { '/big.bin': big } })
    const body = await bytesOf(await site.open('/big.bin'))
    expect(equal(body, big)).toBe(true)
    expect(reads(test).map((read) => [read.offset, read.length])).toEqual([[0, MIB], [MIB, MIB], [2 * MIB, big.length - 2 * MIB]])
  })

  it('serves a range from the chunks it spans and no more', async () => {
    const big = filled(3 * MIB)
    const { site, test } = await mounted({ files: { '/big.bin': big } })
    const file = await site.open('/big.bin', { start: MIB - 10, end: MIB + 19 })
    expect(file.size).toBe(3 * MIB)
    expect(equal(await bytesOf(file), big.subarray(MIB - 10, MIB + 20))).toBe(true)
    expect(reads(test)).toEqual([{ path: '/big.bin', offset: MIB - 10, length: 30 }])
  })

  it('asks for the next chunk while the page takes the one before', async () => {
    const big = filled(3 * MIB)
    const { site, test } = await mounted({ files: { '/big.bin': big } })
    const iterator = (await site.open('/big.bin')).body[Symbol.asyncIterator]()
    await iterator.next()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(reads(test).map((read) => read.offset)).toEqual([0, MIB])
    await iterator.return?.(undefined)
  })

  it('reads nothing past the first chunk of a file the page only asked the size of', async () => {
    const { site, test } = await mounted({ files: { '/big.bin': filled(5 * MIB) } })
    const file = await site.open('/big.bin')
    await file.body[Symbol.asyncIterator]().return?.(undefined)
    expect(reads(test)).toHaveLength(1)
  })

  it('answers a path the site does not have as not found', async () => {
    const { site } = await mounted({ files: {} })
    expect(await failure(site.open('/missing.html'))).toMatchObject({ failure: 'not-found' })
  })

  it('does not read at all for a path a site cannot hold', async () => {
    const { site, test } = await mounted({ files: {} })
    const before = test.calls.length
    expect(await failure(site.open('/a/../b'))).toMatchObject({ failure: 'not-found' })
    expect(test.calls).toHaveLength(before)
  })

  it('keeps the last chunks, so a size query and the range after it ask the source once', async () => {
    const { site, test } = await mounted({ files: { '/a.bin': filled(1000) } })
    await bytesOf(await site.open('/a.bin', { start: 0, end: 99 }))
    await bytesOf(await site.open('/a.bin', { start: 0, end: 99 }))
    expect(reads(test)).toHaveLength(1)
  })

  it('serves a mount only its own chunks: two mounts the source gave one id keep separate files', async () => {
    const same = (name: string): Behaviour => holding({ files: { '/index.html': TEXT.encode(name) } })
    const test = rig(same('first'))
    const source = createIntegrationSource({ source: SOURCE, asker: test.asker, salt: SALT })
    const first = await source.mount('a.eth', [arweave()], undefined, 'p')
    const other = rig(same('second'))
    const second = await createIntegrationSource({ source: SOURCE, asker: other.asker, salt: SALT }).mount('b.eth', [arweave()], undefined, 'p')
    expect(new TextDecoder().decode(await bytesOf(await first.open('/')))).toBe('first')
    expect(new TextDecoder().decode(await bytesOf(await second.open('/')))).toBe('second')
  })

  describe('a source that breaks the bounds of a read', () => {
    const lying = (answer: Record<string, unknown>): Parameters<typeof holding>[1] => (ask) => ask.call.fn === 'read' ? { found: true, servedPath: '/f.bin', size: 100, bytes: new Uint8Array(10), ...answer } : undefined

    it.each([
      ['sends more bytes than were asked for', { bytes: new Uint8Array(2000) }, { start: 0, end: 9 }],
      ['sends more bytes than the file holds', { size: 5, bytes: new Uint8Array(10) }, undefined],
      ['serves a path that is not a path', { servedPath: '/a/../b' }, undefined],
      ['serves a directory\'s listing', { servedPath: '/dir/' }, undefined],
      ['gives a size that is not a size', { size: -1 }, undefined],
      ['gives bytes that are not bytes', { bytes: 'text' }, undefined]
    ] as const)('%s', async (_name, answer, range) => {
      const { site } = await mounted({ files: {} }, lying(answer))
      expect(await failure(site.open('/f.bin', range))).toMatchObject({ failure: 'unverifiable', sourceFault: true })
    })

    it('gives a size past what one file may be: unavailable, not a fault', async () => {
      const { site } = await mounted({ files: {} }, lying({ size: 3 * 1024 * MIB, bytes: new Uint8Array(10) }))
      expect(await failure(site.open('/f.bin'))).toMatchObject({ failure: 'unavailable', sourceFault: false })
    })

    it('sends no byte of a file it said had some', async () => {
      const { site } = await mounted({ files: {} }, lying({ size: 100, bytes: new Uint8Array(0) }))
      expect(await failure(site.open('/f.bin'))).toMatchObject({ failure: 'unverifiable', sourceFault: true })
    })

    it('changes the file under the read: the size, or the path', async () => {
      for (const change of [{ size: 99 }, { servedPath: '/other.bin' }]) {
        let calls = 0
        const { site } = await mounted({ files: {} }, (ask) => {
          if (ask.call.fn !== 'read') return undefined
          calls++
          const first = { found: true, servedPath: '/f.bin', size: 2 * MIB, bytes: new Uint8Array(ask.call.length) }
          return calls === 1 ? first : { ...first, ...change, size: 'size' in change ? 2 * MIB - 1 : 2 * MIB }
        })
        const file = await site.open('/f.bin')
        await expect(bytesOf(file)).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
      }
    })

    it('stops giving bytes before the end', async () => {
      let calls = 0
      const { site } = await mounted({ files: {} }, (ask) => {
        if (ask.call.fn !== 'read') return undefined
        calls++
        return { found: true, servedPath: '/f.bin', size: 2 * MIB, bytes: calls === 1 ? new Uint8Array(ask.call.length) : new Uint8Array(0) }
      })
      const file = await site.open('/f.bin')
      await expect(bytesOf(file)).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    })

    it('accepts a short read that makes progress', async () => {
      const whole = filled(3000)
      const { site } = await mounted({ files: { '/f.bin': whole } }, (ask) => ask.call.fn === 'read' ? { found: true, servedPath: '/f.bin', size: 3000, bytes: whole.subarray(ask.call.offset, ask.call.offset + Math.min(ask.call.length, 1000)) } : undefined)
      expect(equal(await bytesOf(await site.open('/f.bin')), whole)).toBe(true)
    })
  })

  it('has at most a profile space\'s share of calls to the source outstanding, the rest waiting their turn', async () => {
    const files = Object.fromEntries(Array.from({ length: 30 }, (_, index) => [`/f${String(index)}.txt`, TEXT.encode(`file ${String(index)}`)]))
    const test = rig(async (ask, signal) => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      return await holding({ files })(ask, signal)
    })
    const source = createIntegrationSource({ source: SOURCE, asker: test.asker, salt: SALT })
    const site = await source.mount('site.eth', [arweave()], undefined, 'p')
    const bodies = await Promise.all(Object.keys(files).map(async (path) => new TextDecoder().decode(await bytesOf(await site.open(path)))))
    expect(bodies).toEqual(Object.keys(files).map((_path, index) => `file ${String(index)}`))
    expect(test.widest()).toBeLessThanOrEqual(SPACE_CALLS_AT_ONCE)
  })
})

describe('what the source says of how it checked its files', () => {
  it('is never more than the floor: a source that says met for files nothing else checked is unchecked', async () => {
    const { site } = await mounted({ files: {} })
    expect(site.ddoc()).toEqual({ status: 'unchecked', refusals: [] })
  })

  it('lowers the report to failed, with the resource it names, after the files that were read', async () => {
    const { site } = await mounted({ files: { '/index.html': TEXT.encode('x') }, report: { status: 'failed', resource: '/bad.js', refusals: ['/bad.js'] } })
    await bytesOf(await site.open('/'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(site.ddoc()).toEqual({ status: 'failed', resource: '/bad.js', refusals: [{ source: ROW, resource: '/bad.js' }] })
  })

  it('takes a failure the mount itself reports', async () => {
    const { site } = await mounted({ files: {}, mount: { ddoc: { status: 'failed', resource: '/x', refusals: [] } } })
    expect(site.ddoc()).toMatchObject({ status: 'failed', resource: '/x' })
  })

  it('does not break a load when the source cannot be asked for its report', async () => {
    const { site } = await mounted({ files: { '/index.html': TEXT.encode('x') } }, (ask) => ask.call.fn === 'report' ? new GatherCallFailed('unavailable', 'gone') : undefined)
    await bytesOf(await site.open('/'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(site.ddoc().status).toBe('unchecked')
  })
})

describe('a name whose DDOC record anchors the tree', () => {
  async function publish (files: Record<string, string>): Promise<{ declaration: { bundleHash: string, leaves: Record<string, string> }, root: string }> {
    const all = { [MANIFEST_PATH]: '{}', ...files }
    const entries = await Promise.all(Object.entries(all).map(async ([path, text]) => ({ path, byteLength: TEXT.encode(text).length, leaf: await leafOf(path, TEXT.encode(text).length, [TEXT.encode(text)]) })))
    const root = (await bundleTreeFromLeaves(entries)).root
    return { declaration: { bundleHash: root, leaves: Object.fromEntries(entries.map((entry) => [entry.path, entry.leaf])) }, root }
  }

  async function checked (served: Record<string, string>, declared: Record<string, string> = served): Promise<{ site: MountedSite, test: Rig, root: string }> {
    const { declaration, root } = await publish(declared)
    const files = { [DDOC_PATH]: TEXT.encode(JSON.stringify(declaration)), ...Object.fromEntries(Object.entries(served).map(([path, text]) => [path, TEXT.encode(text)])) }
    const test = rig(holding({ files }))
    const site = await createIntegrationSource({ source: SOURCE, asker: test.asker, salt: SALT }).mount('site.eth', [arweave(), anchor(root)], undefined, 'p')
    return { site, test, root }
  }

  it('asks the registry for the anchor beside the record', () => {
    expect(createIntegrationSource({ source: SOURCE, asker: rig(() => undefined).asker, salt: SALT }).checksDdoc).toBe(true)
  })

  it('serves a file whose bytes are the leaf\'s, and reports the tree met', async () => {
    const { site } = await checked({ '/index.html': 'hello' })
    expect(new TextDecoder().decode(await bytesOf(await site.open('/')))).toBe('hello')
    expect(site.ddoc()).toEqual({ status: 'met', refusals: [] })
  })

  it('refuses a file that is not the leaf\'s, as a source fault, and reports the tree failed', async () => {
    const { site } = await checked({ '/index.html': 'tampered' }, { '/index.html': 'hello' })
    expect(await failure(site.open('/'))).toMatchObject({ failure: 'unverifiable', sourceFault: true })
    expect(site.ddoc()).toEqual({ status: 'failed', resource: '/index.html', refusals: [{ source: ROW, resource: '/index.html' }] })
  })

  it('refuses a path the tree does not list', async () => {
    const { site } = await checked({ '/index.html': 'hello' })
    expect(await failure(site.open('/other.html'))).toMatchObject({ failure: 'not-found' })
  })

  it('answers unavailable, never not found, for a file the tree lists and the source does not give: no absence was vouched for', async () => {
    const { site } = await checked({}, { '/index.html': 'hello' })
    expect(await failure(site.open('/'))).toMatchObject({ failure: 'unavailable', message: expect.stringContaining('hash tree') })
    expect(site.ddoc().status).toBe('met')
  })

  it('refuses a source that publishes a tree that is not the one the record names', async () => {
    const { declaration } = await publish({ '/index.html': 'hello' })
    const test = rig(holding({ files: { [DDOC_PATH]: TEXT.encode(JSON.stringify(declaration)) } }))
    const error = await failure(createIntegrationSource({ source: SOURCE, asker: test.asker, salt: SALT }).mount('site.eth', [arweave(), anchor('sha256:' + '0'.repeat(64))], undefined, 'p'))
    expect(error).toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('refuses a source that says it publishes no tree for a record that names one, as a source fault', async () => {
    const { root } = await publish({ '/index.html': 'hello' })
    const test = rig(holding({ files: { '/index.html': TEXT.encode('hello') } }))
    const error = await failure(createIntegrationSource({ source: SOURCE, asker: test.asker, salt: SALT }).mount('site.eth', [arweave(), anchor(root)], undefined, 'p'))
    expect(error).toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('carries on unchecked for a name with no DDOC record', async () => {
    const test = rig(holding({ files: { '/index.html': TEXT.encode('hello') } }))
    const site = await createIntegrationSource({ source: SOURCE, asker: test.asker, salt: SALT }).mount('site.eth', [arweave()], undefined, 'p')
    expect(site.ddoc().status).toBe('unchecked')
    expect(new TextDecoder().decode(await bytesOf(await site.open('/index.html')))).toBe('hello')
  })

  it('refuses a read answered under another path than the leaf it was asked for, so the tree\'s non-script file is never served as a page', async () => {
    const { declaration, root } = await publish({ '/data.json': '{}' })
    const files = { [DDOC_PATH]: TEXT.encode(JSON.stringify(declaration)), '/data.json': TEXT.encode('{}'), '/data.html': TEXT.encode('{}') }
    const test = rig(holding({ files }, (ask) => ask.call.fn === 'read' && ask.call.path === '/data.json' ? { found: true, servedPath: '/data.html', size: 2, bytes: TEXT.encode('{}') } : undefined))
    const site = await createIntegrationSource({ source: SOURCE, asker: test.asker, salt: SALT }).mount('site.eth', [arweave(), anchor(root)], undefined, 'p')
    expect(await failure(site.open('/data.json'))).toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('serves a checked file with no extension under the path asked for, typed inertly whatever the source says', async () => {
    const { declaration, root } = await publish({ '/notes': 'plain' })
    const files = { [DDOC_PATH]: TEXT.encode(JSON.stringify(declaration)), '/notes': TEXT.encode('plain') }
    const test = rig(holding({ files }, (ask) => ask.call.fn === 'read' && ask.call.path === '/notes' ? { found: true, servedPath: '/notes', size: 5, contentType: 'text/html', bytes: TEXT.encode('plain') } : undefined))
    const site = await createIntegrationSource({ source: SOURCE, asker: test.asker, salt: SALT }).mount('site.eth', [arweave(), anchor(root)], undefined, 'p')
    const file = await site.open('/notes')
    expect(file.servedPath).toBe('/notes')
    expect(file.contentType).toBe('application/octet-stream')
    expect(new TextDecoder().decode(await bytesOf(file))).toBe('plain')
  })

  it('hands the budget back once, whether the timer or the end of the body comes first', async () => {
    const released: number[] = []
    const budget = { reserveWithin: async () => true, release: (_partition: string | undefined, bytes: number) => { released.push(bytes) } }
    const { declaration, root } = await publish({ '/index.html': 'hello' })
    const files = { [DDOC_PATH]: TEXT.encode(JSON.stringify(declaration)), '/index.html': TEXT.encode('hello') }
    const test = rig(holding({ files }))
    const site = await createIntegrationSource({ source: SOURCE, asker: test.asker, salt: SALT, budget }).mount('site.eth', [arweave(), anchor(root)], undefined, 'p')
    const file = await site.open('/index.html')
    await new Promise((resolve) => setTimeout(resolve, 1100))
    await bytesOf(file)
    expect(released).toEqual([10])
  })

  it('refuses a file larger than the host holds to check', async () => {
    const big = 'x'.repeat(17 * MIB)
    const { site } = await checked({ '/big.txt': big })
    expect(await failure(site.open('/big.txt'))).toMatchObject({ failure: 'unavailable' })
  })
})

describe('the rows of the sources that run as pages', () => {
  const other: GatherSource = { row: 'https://arweave.example#magnet-source', record: 'magnet', name: '  A torrent source  ' }

  it('are one for each accepted source, in order, named as the installed row says', () => {
    const rows = gatherRows({ gather: { sources: [SOURCE, other], partitionSalt: SALT } }, rig(() => undefined).asker, { reserveWithin: async () => true, release: () => {} })
    expect(rows.map((row) => row.row)).toEqual([ROW, other.row])
    expect(rows.map((row) => row.installed)).toEqual([{ type: 'arw', name: 'Arweave example' }, { type: 'magnet', name: 'A torrent source' }])
  })

  it('name no scheme of their own, so a name they load is shown as its own https URL', () => {
    const rows = gatherRows({ gather: { sources: [SOURCE], partitionSalt: SALT } }, rig(() => undefined).asker, { reserveWithin: async () => true, release: () => {} })
    expect(rows[0]).not.toHaveProperty('scheme')
  })

  it('are none for a source of IPFS or Swarm, whose blocks the host checks itself: a page\'s word that it did would be taken as the check', () => {
    const sources = [{ ...SOURCE, record: 'ipfs' }, { ...SOURCE, row: 'https://arweave.example#bee', record: 'bzz' }] as unknown as GatherSource[]
    expect(acceptedGatherSources(sources)).toEqual([])
    expect(gatherRows({ gather: { sources, partitionSalt: SALT } }, rig(() => undefined).asker, { reserveWithin: async () => true, release: () => {} })).toEqual([])
  })

  it('are none when the host was given none', () => {
    expect(gatherRows({}, rig(() => undefined).asker, { reserveWithin: async () => true, release: () => {} })).toEqual([])
  })

  it('leave out a built-in row\'s id, a row twice, a record type no source is asked for, and a row an endpoint already holds', () => {
    const accepted = acceptedGatherSources([
      { row: 'https', record: 'arw', name: 'x' },
      SOURCE,
      { ...SOURCE, name: 'twice' },
      { row: 'https://arweave.example#web', record: 'https' as 'arw', name: 'web' },
      { row: 'https://arweave.example#mirror', record: 'magnet', name: 'mirror' }
    ], new Set(['https://arweave.example#mirror']))
    expect(accepted.map((entry) => entry.row)).toEqual([ROW])
  })

  it('refuse to load a tunnelled website, in the words the person is told, and call the source for nothing', async () => {
    const test = rig(() => undefined)
    const [row] = gatherRows({ gather: { sources: [SOURCE], partitionSalt: SALT } }, test.asker, { reserveWithin: async () => true, release: () => {} }, INTEGRATION_NOT_TUNNELLED)
    expect(row?.gatherer.supports([arweave()])).toBe(true)
    const error = await failure((row as NonNullable<typeof row>).gatherer.mount('site.eth', [arweave()], undefined, 'p'))
    expect(error).toMatchObject({ failure: 'unavailable', sourceFault: false })
    expect(error.message).toBe(INTEGRATION_NOT_TUNNELLED)
    expect(test.calls).toEqual([])
  })

  it('load a tunnelled website when the whole browser is on that tunnel: no refusal is given', async () => {
    const test = rig(holding({ files: {} }))
    const [row] = gatherRows({ gather: { sources: [SOURCE], partitionSalt: SALT } }, test.asker, { reserveWithin: async () => true, release: () => {} })
    const site = await (row as NonNullable<typeof row>).gatherer.mount('site.eth', [arweave()], undefined, 'p')
    expect(site.gatherer).toBe(ROW)
  })
})

describe('a mount the browser no longer holds', () => {
  /** A source whose mount ids are numbered, and whose reads of any id before `live` are refused as main refuses one it forgot. */
  const forgetting = (live: { from: number }, identities: (made: number) => string = () => `arw:${ARW}`): Parameters<typeof holding>[1] => {
    let made = 0
    return (ask) => {
      const { call } = ask
      if (call.fn === 'mount') { made++; return { mountId: `m${String(made)}`, identity: identities(made), pointers: [], ddoc: { status: 'met', refusals: [] } } }
      if (call.fn === 'read' && Number(call.mountId.slice(1)) < live.from) return new GatherCallFailed('denied', 'no such mount')
      return undefined
    }
  }
  const files = { '/index.html': TEXT.encode('<h1>hi</h1>') }

  it('is made again once, and the read is asked again under the new one', async () => {
    const live = { from: 1 }
    const { site, test } = await mounted({ files }, forgetting(live))
    live.from = 2
    expect(TEXT.encode('<h1>hi</h1>')).toEqual(new Uint8Array(await bytesOf(await site.open('/'))))
    expect(test.calls.filter(({ ask }) => ask.call.fn === 'mount')).toHaveLength(2)
  })

  it('is not read from when the source now answers for other content', async () => {
    const live = { from: 1 }
    const { site } = await mounted({ files }, forgetting(live, (made) => `arw:${(made === 1 ? 'a' : 'b').repeat(43)}`))
    live.from = 2
    expect(await failure(site.open('/'))).toMatchObject({ failure: 'unavailable' })
  })

  it('is made again no more than once for a read that stays refused', async () => {
    const live = { from: 1 }
    const { site, test } = await mounted({ files }, forgetting(live))
    live.from = 100
    expect(await failure(site.open('/'))).toMatchObject({ failure: 'unavailable' })
    expect(test.calls.filter(({ ask }) => ask.call.fn === 'mount')).toHaveLength(2)
  })
})

describe('the calls of one source', () => {
  it('are shared out by profile space: a space that asks for a great deal holds its share, what it asks past its queue is refused, and another space is still served', async () => {
    const release: Array<() => void> = []
    const test = rig(async (ask) => {
      if (ask.call.fn !== 'mount') return await holding({ files: {} })(ask, undefined)
      await new Promise<void>((resolve) => { release.push(resolve) })
      return { mountId: 'm1', identity: null, pointers: [], ddoc: { status: 'met', refusals: [] } }
    })
    const source = createIntegrationSource({ source: SOURCE, asker: test.asker, salt: SALT })
    const busy = Array.from({ length: SPACE_CALLS_QUEUED }, async () => await source.mount('site.eth', [arweave()], undefined, 'https://busy.example'))
    await expect(source.mount('site.eth', [arweave()], undefined, 'https://busy.example')).rejects.toMatchObject({ failure: 'unavailable' })
    const other = source.mount('site.eth', [arweave()], undefined, 'https://other.example')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(test.calls).toHaveLength(SPACE_CALLS_AT_ONCE + 1)
    let done = false
    const settled = Promise.all([...busy, other]).then(() => { done = true })
    while (!done) {
      release.splice(0).forEach((go) => { go() })
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    await settled
  })
})
