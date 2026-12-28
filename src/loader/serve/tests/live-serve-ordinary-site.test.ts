import { describe, expect, it, vi } from 'vitest'
import { leafOf } from '../../leaf-hash.js'
import { createLiveRequestHandler } from '../live-serve.js'
import type { LiveServeDeps, LiveVersion } from '../live-serve.js'
import { ORIGIN, utf8 } from '../../tests/test-helpers.js'
import { FILES, declared, manifestOf, verifier } from './live-serve.test-helpers.js'
import type { Seen } from './live-serve.test-helpers.js'

/** An ordinary host that serves FILES, noting what it was asked and answering as `answer` says. */
function host (answer?: (url: string) => Response | undefined): { fetchNetwork: NonNullable<LiveServeDeps['fetchNetwork']>, seen: Seen[] } {
  const seen: Seen[] = []
  return {
    seen,
    fetchNetwork: async (url, init) => {
      seen.push({ url, headers: init.headers, method: init.method })
      const custom = answer?.(url)
      if (custom !== undefined) return custom
      const body = FILES[new URL(url).pathname]
      if (body === undefined) return new Response('not found', { status: 404 })
      return new Response(body, { status: 200, headers: { 'content-length': String(body.length) } })
    }
  }
}

async function networkHandler (overrides: Partial<LiveServeDeps> = {}, used = host()): Promise<{ handle: (path: string, init?: RequestInit) => Promise<Response>, seen: Seen[], badData: ReturnType<typeof vi.fn> }> {
  const badData = vi.fn()
  const handler = createLiveRequestHandler({ origin: ORIGIN, manifest: manifestOf(), declaration: await declared(), content: undefined, fetchNetwork: used.fetchNetwork, onBadData: badData, ...overrides })
  return { handle: async (path, init) => await handler(new Request(`${ORIGIN}${path}`, init)), seen: used.seen, badData }
}

describe('the handler an app on an ordinary site runs on before its files are pinned', () => {
  it('delivers the very bytes it hashed, once they match the declared leaf, and asks the host for nothing of its own making', async () => {
    const { handle, seen } = await networkHandler()
    const response = await handle('/app.js')
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('run()')
    expect(response.headers.get('content-security-policy')).toContain("default-src 'self'")
    expect(seen).toHaveLength(1)
    expect(seen[0]?.url).toBe(`${ORIGIN}/app.js`)
    expect(Object.keys(seen[0]?.headers ?? {})).toEqual([])
  })

  it('never delivers a file whose bytes are not the declared ones, whatever the host sends beside them', async () => {
    const lying = host((url) => url.endsWith('/app.js') ? new Response('steal()', { status: 200, headers: { 'x-orivon-failure': 'nothing' } }) : undefined)
    const { handle, badData } = await networkHandler({}, lying)
    const response = await handle('/app.js')
    expect(response.type).toBe('error')
    expect(badData).toHaveBeenCalledWith({ differing: ['/app.js'] })
    expect((await handle('/index.html')).status).toBe(404)
  })

  it('serves a range of the checked file, cut from what it held', async () => {
    const { handle, seen } = await networkHandler()
    const response = await handle('/app.js', { headers: { range: 'bytes=1-3' } })
    expect(response.status).toBe(206)
    expect(await response.text()).toBe('un(')
    expect(response.headers.get('content-range')).toBe('bytes 1-3/5')
    expect(seen[0]?.headers['range']).toBeUndefined()
    expect((await handle('/app.js', { headers: { range: 'bytes=10-20' } })).status).toBe(416)
  })

  it('answers HEAD with the headers of a file it checked', async () => {
    const { handle } = await networkHandler()
    const response = await handle('/app.js', { method: 'HEAD' })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-length')).toBe('5')
    expect(await response.text()).toBe('')
  })

  it('ends the request made for a HEAD of a file passed on as it came, leaving no body unread', async () => {
    let cancelled = false
    let ended: AbortSignal | undefined
    const used = { seen: [], fetchNetwork: async (_url: string, init: { signal: AbortSignal }) => { ended = init.signal; return { status: 200, body: new ReadableStream<Uint8Array>({ cancel: () => { cancelled = true } }) } } }
    const { handle } = await networkHandler({ declaration: undefined }, used)
    const response = await handle('/app.js', { method: 'HEAD' })
    expect(response.status).toBe(200)
    expect(cancelled).toBe(true)
    expect(ended?.aborted).toBe(true)
  })

  it('believes no header the host sends: one that says the content failed verification is just a header', async () => {
    const sending = host((url) => url.endsWith('/app.js') ? new Response('run()', { status: 200, headers: { 'x-orivon-failure': 'unverifiable' } }) : undefined)
    const { handle, badData } = await networkHandler({}, sending)
    expect(await (await handle('/app.js')).text()).toBe('run()')
    const failing = host(() => new Response('', { status: 502, headers: { 'x-orivon-failure': 'ddoc-mismatch' } }))
    const second = await networkHandler({}, failing)
    expect((await second.handle('/app.js')).type).toBe('error')
    expect(second.badData).not.toHaveBeenCalled()
    expect(badData).not.toHaveBeenCalled()
  })

  it('treats a host that is unwell, or cannot be reached, as a failed load and judges nothing', async () => {
    const unwell = await networkHandler({}, host(() => new Response('', { status: 503 })))
    expect((await unwell.handle('/app.js')).type).toBe('error')
    const gone = await networkHandler({}, host(() => { throw new Error('ECONNREFUSED') }))
    expect((await gone.handle('/app.js')).type).toBe('error')
    expect(unwell.badData).not.toHaveBeenCalled()
    expect(gone.badData).not.toHaveBeenCalled()
  })

  it('passes a 404 on as one, and denies a path the manifest does not list without asking the host', async () => {
    const { handle, seen } = await networkHandler({}, host(() => new Response('', { status: 404 })))
    expect((await handle('/app.js')).status).toBe(404)
    expect((await handle('/secret.js')).status).toBe(404)
    expect(seen).toHaveLength(1)
  })

  it('treats a file past what an app may carry as not the declared one, never holding more than its share', async () => {
    const huge = host(() => new Response('x', { status: 200, headers: { 'content-length': String(65 * 1024 * 1024) } }))
    const { handle, badData } = await networkHandler({}, huge)
    expect((await handle('/app.js')).type).toBe('error')
    expect(badData).toHaveBeenCalledWith({ differing: ['/app.js'] })
  })

  it('serves a site that declares no tree on Orivon\'s own checks, passing a range on and streaming', async () => {
    const { handle, seen } = await networkHandler({ declaration: undefined })
    expect((await handle('/app.js', { headers: { range: 'bytes=1-3' } })).status).toBe(200)
    expect(seen[0]?.headers['range']).toBe('bytes=1-3')
    expect((await handle('/secret.js')).status).toBe(404)
  })

  it('treats a manifest-listed file the tree has no leaf for as bad data, as for a verifier', async () => {
    const tree = await declared()
    const { handle, seen, badData } = await networkHandler({ declaration: { ...tree, leaves: tree.leaves.filter((entry) => entry.path !== '/app.js') } })
    expect((await handle('/app.js')).type).toBe('error')
    expect(seen).toEqual([])
    expect(badData).toHaveBeenCalledWith({ differing: ['/app.js'] })
  })

  describe('bytes that are not the declared ones', () => {
    const NEW_APP_JS = 'run2()'

    async function deployed (current: (() => Promise<LiveVersion | undefined>) | undefined, bytes = NEW_APP_JS): Promise<{ handle: (path: string, init?: RequestInit) => Promise<Response>, badData: ReturnType<typeof vi.fn>, adopt: ReturnType<typeof vi.fn>, seen: Seen[] }> {
      const adopt = vi.fn(async () => {})
      const used = host((url) => url.endsWith('/app.js') ? new Response(bytes, { status: 200 }) : undefined)
      const handler = await networkHandler({ fresh: current, adopt }, used)
      return { handle: handler.handle, badData: handler.badData, adopt, seen: used.seen }
    }

    async function newVersion (listsApp = true, leafBytes = NEW_APP_JS): Promise<LiveVersion> {
      const tree = await declared()
      return {
        manifest: manifestOf(listsApp ? {} : { assets: [] }),
        declaration: { bundleHash: `sha256:${'f'.repeat(64)}`, leaves: [{ path: '/app.js', leaf: await leafOf('/app.js', leafBytes.length, [utf8(leafBytes)]) }, ...tree.leaves.filter((entry) => entry.path !== '/app.js')] },
        content: undefined
      }
    }

    it('are the next version, not bad data, when the current tree names them: it is adopted and the page gets those very bytes', async () => {
      const next = await newVersion()
      const { handle, badData, adopt } = await deployed(async () => next)
      const response = await handle('/app.js')
      expect(response.status).toBe(200)
      expect(await response.text()).toBe(NEW_APP_JS)
      expect(adopt).toHaveBeenCalledWith(next)
      expect(badData).not.toHaveBeenCalled()
      expect((await handle('/app.js')).status).toBe(200)
      expect(adopt).toHaveBeenCalledTimes(1)
    })

    it('are a failed load, not bad data, when they are a version the person kept the current one over', async () => {
      const next = await newVersion()
      const adopt = vi.fn(async () => { throw new Error('kept the current version') })
      const used = host((url) => url.endsWith('/app.js') ? new Response(NEW_APP_JS, { status: 200 }) : undefined)
      const handler = await networkHandler({ fresh: async () => next, adopt }, used)
      expect((await handler.handle('/app.js')).type).toBe('error')
      expect((await handler.handle('/app.js')).type).toBe('error')
      expect(adopt).toHaveBeenCalledTimes(1)
      expect(handler.badData).not.toHaveBeenCalled()
    })

    it('are bad data when the current tree does not name them, however new it is', async () => {
      const { handle, badData, adopt } = await deployed(async () => await newVersion(true, 'something else'))
      expect((await handle('/app.js')).type).toBe('error')
      expect(badData).toHaveBeenCalledWith({ differing: ['/app.js'] })
      expect(adopt).not.toHaveBeenCalled()
    })

    it('are bad data when the current version cannot be read, or is the one already served', async () => {
      const unread = await deployed(async () => undefined)
      expect((await unread.handle('/app.js')).type).toBe('error')
      expect(unread.badData).toHaveBeenCalledTimes(1)
      const none = await deployed(undefined)
      expect((await none.handle('/app.js')).type).toBe('error')
      expect(none.badData).toHaveBeenCalledTimes(1)
    })

    it('are bad data when the current manifest no longer lists the file, though its tree names the bytes', async () => {
      const { handle, badData } = await deployed(async () => await newVersion(false))
      expect((await handle('/app.js')).type).toBe('error')
      expect(badData).toHaveBeenCalledTimes(1)
    })
  })

  it('says the app is in use once, when its first checked file is delivered', async () => {
    const served = vi.fn()
    const { handle } = await networkHandler({ onServed: served })
    await handle('/app.js')
    await handle('/')
    expect(served).toHaveBeenCalledTimes(1)
  })
})

describe('files of an ordinary site held whole on their way to being checked', () => {
  const MIB = 1024 * 1024
  const declaration = (leaves: Array<{ path: string, leaf: string }>): NonNullable<LiveServeDeps['declaration']> => ({ bundleHash: `sha256:${'b'.repeat(64)}`, leaves })
  /** Every file below is views of this one chunk, so a file of any size costs this much memory and no more. */
  const chunk = new Uint8Array(MIB)

  function viewsOf (size: number): Uint8Array[] {
    return Array.from({ length: size / MIB }, () => chunk)
  }

  /** One chunk per read. */
  function streamOf (views: readonly Uint8Array[]): ReadableStream<Uint8Array> {
    let read = 0
    return new ReadableStream<Uint8Array>({
      pull (controller) {
        const view = views[read++]
        if (view === undefined) controller.close()
        else controller.enqueue(view)
      }
    }, { highWaterMark: 0 })
  }

  it('answers every one of several large files read together, though they hold more than the reserve between them', async () => {
    const paths = ['/big0.js', '/big1.js', '/big2.js', '/big3.js']
    const views = viewsOf(25 * MIB)
    const leaves = await Promise.all(paths.map(async (path) => ({ path, leaf: await leafOf(path, 25 * MIB, views) })))
    const used = { seen: [], fetchNetwork: async () => ({ status: 200, body: streamOf(views) }) }
    const { handle } = await networkHandler({ manifest: manifestOf({ assets: paths.map((path) => path.slice(1)) }), declaration: declaration(leaves) }, used)
    const statuses = await Promise.all(paths.map(async (path) => (await handle(path)).status))
    expect(statuses).toEqual([200, 200, 200, 200])
  }, 30_000)

  it('keeps a file counted until its body is read or cancelled, so responses left unread do not pile up', async () => {
    const paths = ['/big0.js', '/big1.js', '/big2.js', '/big3.js']
    const views = viewsOf(60 * MIB)
    const leaves = await Promise.all(paths.map(async (path) => ({ path, leaf: await leafOf(path, 60 * MIB, views) })))
    const used = { seen: [], fetchNetwork: async () => ({ status: 200, body: streamOf(views) }) }
    const { handle } = await networkHandler({ manifest: manifestOf({ assets: paths.map((path) => path.slice(1)) }), declaration: declaration(leaves) }, used)
    const first = await handle('/big0.js')
    const second = await handle('/big1.js')
    expect([first.status, second.status]).toEqual([200, 200])
    // Nothing moves for the whole wait: there is no room for a third while the first two are unread.
    expect((await handle('/big2.js')).type).toBe('error')
    await first.body?.cancel()
    expect((await second.arrayBuffer()).byteLength).toBe(60 * MIB)
    expect((await handle('/big3.js')).status).toBe(200)
  }, 30_000)

  it('gives back what a refused file had taken, so a file read after it fits in that room', async () => {
    // A gathers 60 MiB and its host then goes silent; B takes the other 36 MiB of the 96 MiB reserve and finds no room for more.
    let goSilent: () => void = () => {}
    let release: () => void = () => {}
    const silent = new Promise<void>((resolve) => { goSilent = resolve })
    let reads = 0
    const hostA = new ReadableStream<Uint8Array>({
      async pull (controller) {
        if (reads++ < 60) { controller.enqueue(chunk); return }
        goSilent()
        await new Promise<void>((resolve) => { release = resolve })
        controller.error(new Error('the host went silent'))
      }
    }, { highWaterMark: 0 })
    const leafC = await leafOf('/c.js', 30 * MIB, viewsOf(30 * MIB))
    const bodies: Record<string, ReadableStream<Uint8Array>> = { '/a.js': hostA, '/b.js': streamOf(viewsOf(40 * MIB)), '/c.js': streamOf(viewsOf(30 * MIB)) }
    const unchecked = `sha256:${'0'.repeat(64)}`
    const used = { seen: [], fetchNetwork: async (url: string) => ({ status: 200, body: bodies[new URL(url).pathname] ?? null }) }
    const { handle } = await networkHandler({
      manifest: manifestOf({ assets: ['a.js', 'b.js', 'c.js'] }),
      declaration: declaration([{ path: '/a.js', leaf: unchecked }, { path: '/b.js', leaf: unchecked }, { path: '/c.js', leaf: leafC }])
    }, used)
    const a = handle('/a.js')
    try {
      await silent
      expect((await handle('/b.js')).type).toBe('error')
      expect((await handle('/c.js')).status).toBe(200)
    } finally {
      release()
    }
    expect((await a).type).toBe('error')
  }, 30_000)
})
