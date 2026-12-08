import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createLoader } from '../index.js'
import type { FirstManifestApp } from '../index.js'
import type { PageReads } from '../fetch/page-reads.js'
import { DDOC_PATH } from '../ddoc-declaration.js'
import { MANIFEST_PATH } from '../../broker/policy/canonical-path.js'
import { routeDomains, routeNothing } from '../../protocols/tests/name-router.test-helpers.js'
import { PUBLIC_RESOLVER, manifestJson, memoryStorage, stubFetch, utf8 } from './test-helpers.js'

// A first visit's download stands behind the page it was started for: the app is served live to a page that is loading it, and the
// download keeps its files for later. It asks nothing of the verifier before that page has made its first read.

describe('Loader.fetchForInstall before the page has read', () => {
  // `.eth` is a name of the verifier only while the name router puts it on the integration path.
  beforeEach(() => { routeDomains('eth') })
  afterEach(() => { routeNothing() })

  const FIRST = 'https://first.eth'
  const SECOND = 'https://second.eth'
  const files = ['a', 'b', 'c'].map((name) => `${name}.js`)

  /** Two apps behind one loader, every request each saw by origin, and the page reads each one's live serving was given. */
  function apps (): { loader: ReturnType<typeof createLoader>, seen: Map<string, string[]>, reads: Map<string, PageReads> } {
    const routes = Object.fromEntries([FIRST, SECOND].flatMap((origin) => [
      [`${origin}${MANIFEST_PATH}`, { body: utf8(manifestJson({ assets: files })) }],
      [`${origin}/index.html`, { body: utf8('<!doctype html>') }],
      [`${origin}${DDOC_PATH}`, { status: 404, body: utf8('') }],
      ...files.map((file) => [`${origin}/${file}`, { body: utf8(file) }])
    ]))
    const inner = stubFetch(routes)
    const seen = new Map<string, string[]>([[FIRST, []], [SECOND, []]])
    const reads = new Map<string, PageReads>()
    const loader = createLoader({
      storage: memoryStorage(),
      now: () => 1_700_000_000_000,
      resolve: PUBLIC_RESOLVER,
      serveLive: async (bundle) => { if (bundle.pageReads !== undefined) reads.set(bundle.origin, bundle.pageReads) },
      fetch: async (url, pinned, signal, headers) => {
        seen.get(new URL(url).origin)?.push(url)
        return await inner(url, pinned, signal, headers)
      }
    })
    return { loader, seen, reads }
  }

  async function served (made: ReturnType<typeof apps>, origin: string): Promise<FirstManifestApp> {
    const read = await made.loader.readManifest(origin)
    if (read.kind !== 'app') throw new Error(`expected an app, got ${read.kind}`)
    expect(await made.loader.serveLive(read, undefined, { onBadData: () => {} })).toBe(true)
    made.seen.get(origin)!.length = 0
    return read
  }

  const pause = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 25)) }

  it('asks for no file until the page has begun its first read', async () => {
    const made = apps()
    const read = await served(made, FIRST)
    const download = made.loader.fetchForInstall(read, FIRST)
    await pause()
    expect(made.seen.get(FIRST)).toEqual([])
    await made.reads.get(FIRST)!.during(async () => {})
    expect((await download).ok).toBe(true)
    expect(made.seen.get(FIRST)!.length).toBeGreaterThan(files.length)
  })

  it('starts when the pages are over with no read made', async () => {
    const made = apps()
    const read = await served(made, FIRST)
    const download = made.loader.fetchForInstall(read, FIRST)
    await pause()
    expect(made.seen.get(FIRST)).toEqual([])
    await made.loader.endLive(FIRST)
    expect((await download).ok).toBe(true)
    expect(made.seen.get(FIRST)!.length).toBeGreaterThan(files.length)
  })

  it('stops waiting for a caller that left, and fails the download', async () => {
    const made = apps()
    const read = await served(made, FIRST)
    const left = new AbortController()
    const download = made.loader.fetchForInstall(read, FIRST, left.signal)
    await pause()
    left.abort()
    expect((await download).ok).toBe(false)
    expect(made.seen.get(FIRST)).toEqual([])
  })

  it('never holds one app\'s download behind another app\'s page', async () => {
    const made = apps()
    const waiting = await served(made, FIRST)
    const reading = await served(made, SECOND)
    const held = made.loader.fetchForInstall(waiting, FIRST)
    const going = made.loader.fetchForInstall(reading, SECOND)
    await pause()
    await made.reads.get(SECOND)!.during(async () => {})
    expect((await going).ok).toBe(true)
    expect(made.seen.get(FIRST)).toEqual([])
    await made.reads.get(FIRST)!.during(async () => {})
    expect((await held).ok).toBe(true)
  })

  it('leaves a download whose app no page is served for as it was: it starts at once', async () => {
    const made = apps()
    const read = await made.loader.readManifest(FIRST)
    if (read.kind !== 'app') throw new Error('expected an app')
    made.seen.get(FIRST)!.length = 0
    expect((await made.loader.fetchForInstall(read, FIRST)).ok).toBe(true)
    expect(made.seen.get(FIRST)!.length).toBeGreaterThan(files.length)
  })
})
