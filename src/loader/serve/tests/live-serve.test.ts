import { describe, expect, it, vi } from 'vitest'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { CONTENT_ROOT_HEADER, DDOC_MISMATCH, EXPECT_LEAF_HEADER, FAILURE_HEADER, HELD_FAILURE, LOADED_UNDER_HEADER, NAVIGATION_HEADER, NAVIGATION_SECRET, SERVICE_WORKER_HEADER, VERIFIER_PAGE_HEADER } from '../../fetch/content-root.js'
import { PageReads } from '../../fetch/page-reads.js'
import { leafOf } from '../../leaf-hash.js'
import { parseManifest } from '../../manifest/manifest.js'
import { createLiveRequestHandler } from '../live-serve.js'
import type { LiveServeDeps, LiveVersion } from '../live-serve.js'
import { manifestJson, ORIGIN, utf8 } from '../../tests/test-helpers.js'

const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const FILES: Record<string, string> = { '/index.html': '<h1>hello</h1>', '/app.js': 'run()', [MANIFEST_PATH]: manifestJson({ assets: ['app.js'] }) }

async function declared (): Promise<{ bundleHash: string, leaves: Array<{ path: string, leaf: string }> }> {
  const leaves = await Promise.all(Object.entries(FILES).map(async ([path, text]) => ({ path, leaf: await leafOf(path, utf8(text).length, [utf8(text)]) })))
  return { bundleHash: `sha256:${'a'.repeat(64)}`, leaves }
}

interface Seen { url: string, headers: Record<string, string>, method: string }

function manifestOf (overrides: Record<string, unknown> = {}): NonNullable<LiveServeDeps['manifest']> {
  const parsed = parseManifest(manifestJson({ assets: ['app.js'], ...overrides }))
  if (!parsed.ok) throw new Error(parsed.reason)
  return parsed.manifest
}

/** A verifier that serves FILES and notes what it was asked. */
function verifier (answer?: (url: string, seen: Seen) => Response | undefined): { fetchVerified: LiveServeDeps['fetchVerified'], seen: Seen[] } {
  const seen: Seen[] = []
  return {
    seen,
    fetchVerified: async (url, init) => {
      const entry: Seen = { url, headers: init.headers, method: init.method }
      seen.push(entry)
      const custom = answer?.(url, entry)
      if (custom !== undefined) return custom
      const body = FILES[new URL(url).pathname]
      if (body === undefined) return new Response('not found', { status: 404 })
      const range = init.headers['range']
      if (range !== undefined) return new Response(body.slice(1, 4), { status: 206, headers: { 'content-range': `bytes 1-3/${body.length}`, 'content-length': '3' } })
      return new Response(body, { status: 200, headers: { 'content-length': String(body.length), 'content-type': 'application/octet-stream' } })
    }
  }
}

async function handlerOver (overrides: Partial<LiveServeDeps> = {}, used = verifier()): Promise<{ handle: (path: string, init?: RequestInit) => Promise<Response>, seen: Seen[], badData: ReturnType<typeof vi.fn> }> {
  const badData = vi.fn()
  const handler = createLiveRequestHandler({ origin: ORIGIN, manifest: manifestOf(), declaration: await declared(), content: CID, fetchVerified: used.fetchVerified, onBadData: badData, ...overrides })
  return { handle: async (path, init) => await handler(new Request(`${ORIGIN}${path}`, init)), seen: used.seen, badData }
}

describe('the page\'s reads, noted for the download beside it', () => {
  it('notes each read of the app\'s own files, and nothing it refuses without asking the verifier', async () => {
    const pageReads = new PageReads()
    let noted = 0
    const during = pageReads.during.bind(pageReads)
    pageReads.during = async (read) => { noted++; return await during(read) }
    const { handle, seen } = await handlerOver({ pageReads })
    expect((await handle('/app.js')).status).toBe(200)
    expect((await handle('/not-listed.js')).status).toBe(404)
    expect(seen).toHaveLength(1)
    expect(noted).toBe(1)
  })
})

describe('the handler an app runs on before its files are pinned', () => {
  it('serves the entry for the root, from the root the manifest came from, naming the leaf the declared tree gives it', async () => {
    const { handle, seen } = await handlerOver()
    const response = await handle('/')
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('<h1>hello</h1>')
    expect(seen).toHaveLength(1)
    expect(seen[0]?.url).toBe(`${ORIGIN}/index.html`)
    expect(seen[0]?.headers[CONTENT_ROOT_HEADER]).toBe(CID)
    expect(seen[0]?.headers[EXPECT_LEAF_HEADER]).toBe(await leafOf('/index.html', 14, [utf8('<h1>hello</h1>')]))
  })

  it('answers with the policy a pinned app is served under, and the type of the path', async () => {
    const { handle } = await handlerOver()
    const response = await handle('/app.js')
    expect(response.headers.get('content-security-policy')).toContain("default-src 'self'")
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('content-type')).toMatch(/javascript/)
    expect(response.headers.has('cross-origin-opener-policy')).toBe(false)
    const isolated = await handlerOver({ manifest: manifestOf({ crossOriginIsolated: true }) })
    expect((await isolated.handle('/app.js')).headers.get('cross-origin-opener-policy')).toBe('same-origin')
  })

  it('passes a range on and answers it as a range', async () => {
    const { handle, seen } = await handlerOver()
    const response = await handle('/app.js', { headers: { range: 'bytes=1-3' } })
    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe('bytes 1-3/5')
    expect(seen[0]?.headers['range']).toBe('bytes=1-3')
  })

  it('asks the verifier for a service worker\'s script as one, so the host holds it to the rule it applies to a worker, and for nothing else as one', async () => {
    const { handle, seen } = await handlerOver()
    await handle('/app.js', { headers: { [SERVICE_WORKER_HEADER]: 'script' } })
    await handle('/app.js')
    await handle('/app.js', { headers: { [SERVICE_WORKER_HEADER]: 'something else' } })
    expect(seen.map((entry) => entry.headers[SERVICE_WORKER_HEADER])).toEqual(['script', undefined, undefined])
  })

  it('names the leaf the declared tree gives a worker\'s script on the request for it, the one thing that lets the host install it for a scheme an integration serves', async () => {
    const { handle, seen } = await handlerOver()
    expect((await handle('/app.js', { headers: { [SERVICE_WORKER_HEADER]: 'script' } })).status).toBe(200)
    expect(seen[0]?.headers[SERVICE_WORKER_HEADER]).toBe('script')
    expect(seen[0]?.headers[EXPECT_LEAF_HEADER]).toBe(await leafOf('/app.js', 5, [utf8('run()')]))
  })

  it('names no leaf for the script of a site that declares no tree, so the host refuses it, and asks for none the manifest does not list', async () => {
    const { handle, seen } = await handlerOver({ declaration: undefined })
    await handle('/app.js', { headers: { [SERVICE_WORKER_HEADER]: 'script' } })
    expect(seen[0]?.headers[SERVICE_WORKER_HEADER]).toBe('script')
    expect(seen[0]?.headers[EXPECT_LEAF_HEADER]).toBeUndefined()
    expect((await handle('/secret.js', { headers: { [SERVICE_WORKER_HEADER]: 'script' } })).status).toBe(404)
    expect(seen).toHaveLength(1)
  })

  it('does not ask the host for a worker\'s script the declared tree lacks, and delivers none the host found to differ from it', async () => {
    const tree = await declared()
    const lacking = await handlerOver({ declaration: { ...tree, leaves: tree.leaves.filter((entry) => entry.path !== '/app.js') } })
    expect((await lacking.handle('/app.js', { headers: { [SERVICE_WORKER_HEADER]: 'script' } })).status).not.toBe(200)
    expect(lacking.seen).toEqual([])
    expect(lacking.badData).toHaveBeenCalledTimes(1)
    const { fetchVerified, seen } = verifier(() => new Response('swapped()', { status: 502, headers: { [FAILURE_HEADER]: DDOC_MISMATCH } }))
    const differing = await handlerOver({}, { fetchVerified, seen })
    const reply = await differing.handle('/app.js', { headers: { [SERVICE_WORKER_HEADER]: 'script' } })
    expect(await reply.text()).not.toContain('swapped()')
    expect(differing.badData).toHaveBeenCalledTimes(1)
  })

  it('delivers nothing of a worker script the host refused, and goes on serving the same file to the page', async () => {
    const onServed = vi.fn()
    const { fetchVerified, seen } = verifier((_url, entry) => entry.headers[SERVICE_WORKER_HEADER] === 'script' ? new Response('a page Orivon could not check cannot install a service worker', { status: 403 }) : undefined)
    const { handle, badData } = await handlerOver({ onServed }, { fetchVerified, seen })
    const refused = await handle('/app.js', { headers: { [SERVICE_WORKER_HEADER]: 'script' } })
    expect(refused.status).toBe(403)
    expect(await refused.text()).not.toContain('run()')
    expect(onServed).not.toHaveBeenCalled()
    expect(badData).not.toHaveBeenCalled()
    expect((await handle('/app.js')).status).toBe(200)
    expect(onServed).toHaveBeenCalledTimes(1)
  })

  it('asks for the exact path and nothing the page put after it', async () => {
    const { handle, seen } = await handlerOver()
    await handle('/app.js?cache=1#x')
    expect(seen[0]?.url).toBe(`${ORIGIN}/app.js`)
  })

  it('names no leaf for a site that declares no tree, and still serves only the files the manifest lists', async () => {
    const { handle, seen } = await handlerOver({ declaration: undefined })
    expect((await handle('/app.js')).status).toBe(200)
    expect(seen[0]?.headers[EXPECT_LEAF_HEADER]).toBeUndefined()
    expect((await handle('/secret.js')).status).toBe(404)
    expect(seen).toHaveLength(1)
  })

  it('denies a path the manifest does not list without asking the verifier, as a pinned app would', async () => {
    const { handle, seen, badData } = await handlerOver()
    expect((await handle('/secret.js')).status).toBe(404)
    expect(seen).toEqual([])
    expect(badData).not.toHaveBeenCalled()
  })

  it('serves the entry for a navigation to a route, and not for a script', async () => {
    const { handle, seen } = await handlerOver()
    const route = await handle('/settings/profile', { headers: { 'upgrade-insecure-requests': '1', accept: 'text/html' } })
    expect(route.status).toBe(200)
    expect(seen[0]?.url).toBe(`${ORIGIN}/index.html`)
    expect((await handle('/settings/profile.js')).status).toBe(404)
  })

  it('treats a file the manifest lists but the declared tree does not as bad data, and sends the page a failure', async () => {
    const tree = await declared()
    const { handle, seen, badData } = await handlerOver({ declaration: { ...tree, leaves: tree.leaves.filter((entry) => entry.path !== '/app.js') } })
    const response = await handle('/app.js')
    expect(response.type).toBe('error')
    expect(seen).toEqual([])
    expect(badData).toHaveBeenCalledWith({ differing: ['/app.js'] })
  })

  it('never delivers a file the verifier says is not the declared one, and raises the block once', async () => {
    const { fetchVerified, seen } = verifier(() => new Response('<h1>not what was declared</h1>', { status: 502, headers: { [FAILURE_HEADER]: DDOC_MISMATCH } }))
    const { handle, badData } = await handlerOver({}, { fetchVerified, seen })
    const first = await handle('/')
    expect(first.type).toBe('error')
    expect((await handle('/app.js')).status).toBe(404)
    expect(badData).toHaveBeenCalledTimes(1)
    expect(badData).toHaveBeenCalledWith({ differing: ['/index.html'] })
  })

  it('raises the block, naming no file, for content the verifier proved is not what its address names', async () => {
    const { fetchVerified, seen } = verifier(() => new Response('tampered', { status: 502, headers: { [FAILURE_HEADER]: 'unverifiable' } }))
    const { handle, badData } = await handlerOver({}, { fetchVerified, seen })
    expect((await handle('/')).type).toBe('error')
    expect(badData).toHaveBeenCalledWith({ differing: [], invalid: expect.stringContaining('/index.html') })
  })

  it('denies everything once the block was raised: nothing more of this origin reaches the page', async () => {
    let bad = true
    const { fetchVerified, seen } = verifier(() => bad ? new Response('x', { status: 502, headers: { [FAILURE_HEADER]: DDOC_MISMATCH } }) : undefined)
    const { handle } = await handlerOver({}, { fetchVerified, seen })
    await handle('/')
    bad = false
    const later = await handle('/app.js')
    expect(later.status === 404 || later.type === 'error').toBe(true)
    expect(seen).toHaveLength(1)
  })

  it('is a failed load, not bad data, when a gateway lied and no honest one holds the block, or a host is unwell', async () => {
    for (const status of [500, 502, 503]) {
      const { fetchVerified, seen } = verifier(() => new Response('a source lied', { status }))
      const { handle, badData } = await handlerOver({}, { fetchVerified, seen })
      expect((await handle('/app.js')).type, String(status)).toBe('error')
      expect(badData, String(status)).not.toHaveBeenCalled()
      // The next file still loads: nothing was ended.
      expect(await handle('/index.html').then((response) => response.type)).toBe('error')
      expect(seen, String(status)).toHaveLength(2)
    }
    const refusing = verifier(() => { throw new Error('connection refused') })
    const { handle, badData } = await handlerOver({}, refusing)
    expect((await handle('/app.js')).type).toBe('error')
    expect(badData).not.toHaveBeenCalled()
  })

  describe('which files it says a page was answered with that nothing checked', () => {
    /** A verifier whose every file carries `word` as the word of how it was served; none when `word` is undefined. */
    const saying = (word: string | undefined): ReturnType<typeof verifier> => {
      const used = verifier()
      const answer = used.fetchVerified as NonNullable<LiveServeDeps['fetchVerified']>
      return { seen: used.seen, fetchVerified: async (url, init) => {
        const upstream = await answer(url, init) as Response
        if (word !== undefined) upstream.headers.set(LOADED_UNDER_HEADER, word)
        return upstream
      } }
    }

    it('tells of a file a mount nothing checked answered, or whose word is missing or not one it knows, and of no other', async () => {
      const told: Array<string | undefined> = []
      for (const word of ['checked', 'unchecked-https', 'unchecked-http', undefined, 'whatever']) {
        const onUncheckedAnswer = vi.fn()
        const { handle } = await handlerOver({ onUncheckedAnswer }, saying(word))
        expect((await handle('/app.js')).status).toBe(200)
        told.push(onUncheckedAnswer.mock.calls.length === 0 ? undefined : (word ?? 'none'))
      }
      expect(told).toEqual([undefined, 'unchecked-https', 'unchecked-http', 'none', 'whatever'])
    })

    it('tells of a range of such a file as of the whole, and of nothing the host refused', async () => {
      const onUncheckedAnswer = vi.fn()
      const used = saying('unchecked-https')
      const { handle } = await handlerOver({ onUncheckedAnswer }, used)
      expect((await handle('/app.js', { headers: { range: 'bytes=1-3' } })).status).toBe(206)
      expect(onUncheckedAnswer).toHaveBeenCalledOnce()
      expect((await handle('/nothing-listed.js')).status).toBe(404)
      const refusing = verifier((_url, entry) => entry.headers[SERVICE_WORKER_HEADER] === 'script' ? new Response('refused', { status: 403, headers: { [LOADED_UNDER_HEADER]: 'unchecked-https' } }) : undefined)
      const refused = vi.fn()
      const second = await handlerOver({ onUncheckedAnswer: refused }, refusing)
      expect((await second.handle('/app.js', { headers: { [SERVICE_WORKER_HEADER]: 'script' } })).status).toBe(403)
      expect(refused).not.toHaveBeenCalled()
    })

    it('does not tell of the verifier\'s own page that holds the site back', async () => {
      const onUncheckedAnswer = vi.fn()
      const held = verifier(() => new Response('<h1>Orivon is asking</h1>', { status: 503, headers: { [FAILURE_HEADER]: HELD_FAILURE, [LOADED_UNDER_HEADER]: 'unchecked-https', 'content-type': 'text/html' } }))
      const { handle } = await handlerOver({ onUncheckedAnswer }, held)
      expect((await handle('/')).status).toBe(503)
      expect(onUncheckedAnswer).not.toHaveBeenCalled()
    })
  })

  describe('when the verifier could not load the site and wrote its page for it', () => {
    const PAGE = '<h1>Cannot check this site right now</h1>'
    const unavailable = (): Response => new Response(PAGE, { status: 502, headers: { [VERIFIER_PAGE_HEADER]: 'unavailable', 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'", 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })

    it('shows a page being opened that page, under its own policy, and the app is neither blocked nor in use', async () => {
      const { fetchVerified, seen } = verifier(unavailable)
      const onServed = vi.fn()
      const { handle, badData } = await handlerOver({ onServed }, { fetchVerified, seen })
      const response = await handle('/', { headers: { 'sec-fetch-mode': 'navigate' } })
      expect(response.status).toBe(502)
      expect(await response.text()).toBe(PAGE)
      expect(response.headers.get('content-security-policy')).toBe("default-src 'none'")
      expect(badData).not.toHaveBeenCalled()
      expect(onServed).not.toHaveBeenCalled()
    })

    it('fails a file the page asked for, and a page whose failure the verifier wrote no page for', async () => {
      const { fetchVerified, seen } = verifier(unavailable)
      const { handle } = await handlerOver({}, { fetchVerified, seen })
      expect((await handle('/app.js')).type).toBe('error')
      const bare = verifier(() => new Response('a source lied', { status: 502 }))
      const second = await handlerOver({}, bare)
      expect((await second.handle('/', { headers: { 'sec-fetch-mode': 'navigate' } })).type).toBe('error')
    })
  })

  describe('when the verifier holds the site back from its server while the person is asked', () => {
    const HELD_PAGE = '<h1>Orivon is asking</h1>'
    const heldAnswer = (): Response => new Response(HELD_PAGE, { status: 503, headers: { [FAILURE_HEADER]: HELD_FAILURE, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'", 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'set-cookie': 'a=b', 'x-orivon-content-root': CID } })

    it('shows the verifier\'s page as it came, under its own policy and nothing else of its headers', async () => {
      const { fetchVerified, seen } = verifier(heldAnswer)
      const { handle, badData } = await handlerOver({}, { fetchVerified, seen })
      const response = await handle('/', { headers: { 'sec-fetch-mode': 'navigate' } })
      expect(response.status).toBe(503)
      expect(await response.text()).toBe(HELD_PAGE)
      expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
      expect(response.headers.get('content-security-policy')).toBe("default-src 'none'")
      expect(response.headers.get('cache-control')).toBe('no-store')
      for (const name of ['set-cookie', FAILURE_HEADER, CONTENT_ROOT_HEADER]) expect(response.headers.get(name), name).toBeNull()
      expect(badData).not.toHaveBeenCalled()
    })

    it('answers a HEAD with no body, and a file the page asked for with the same page', async () => {
      const { fetchVerified, seen } = verifier(heldAnswer)
      const { handle } = await handlerOver({}, { fetchVerified, seen })
      const head = await handle('/index.html', { method: 'HEAD' })
      expect(head.status).toBe(503)
      expect(await head.text()).toBe('')
      expect(await handle('/app.js').then(async (response) => await response.text())).toBe(HELD_PAGE)
    })

    /** What the shell saw start: the address of each load a tab began, claimed once. */
    function loads (...started: string[]): (url: string) => boolean {
      const left = [...started]
      return (url) => {
        const found = left.indexOf(url)
        if (found === -1) return false
        left.splice(found, 1)
        return true
      }
    }

    it('marks the request for the page the person opened, and not the files the page asks for', async () => {
      const { fetchVerified, seen } = verifier()
      const { handle } = await handlerOver({ takePageLoad: loads(`${ORIGIN}/`) }, { fetchVerified, seen })
      await handle('/', { headers: { 'sec-fetch-mode': 'navigate' } })
      await handle('/app.js', { headers: { 'sec-fetch-mode': 'no-cors' } })
      expect(seen.map((each) => each.headers[NAVIGATION_HEADER])).toEqual([NAVIGATION_SECRET, undefined])
    })

    it('does not mark a request the page made itself, whatever headers it gave it', async () => {
      const { fetchVerified, seen } = verifier()
      const { handle } = await handlerOver({ takePageLoad: loads() }, { fetchVerified, seen })
      await handle('/', { headers: { 'upgrade-insecure-requests': '1', accept: 'text/html', [NAVIGATION_HEADER]: NAVIGATION_SECRET } })
      await handle('/app.js', { headers: { 'sec-fetch-mode': 'navigate' } })
      expect(seen.map((each) => each.headers[NAVIGATION_HEADER])).toEqual([undefined, undefined])
    })

    it('marks no request when it is not told which loads the shell saw', async () => {
      const { fetchVerified, seen } = verifier()
      const { handle } = await handlerOver({}, { fetchVerified, seen })
      await handle('/', { headers: { 'sec-fetch-mode': 'navigate', 'upgrade-insecure-requests': '1', accept: 'text/html' } })
      expect(seen.map((each) => each.headers[NAVIGATION_HEADER])).toEqual([undefined])
    })

    it('marks a load once, so a second request for the same address is a file', async () => {
      const { fetchVerified, seen } = verifier()
      const { handle } = await handlerOver({ takePageLoad: loads(`${ORIGIN}/`) }, { fetchVerified, seen })
      await handle('/')
      await handle('/')
      expect(seen.map((each) => each.headers[NAVIGATION_HEADER])).toEqual([NAVIGATION_SECRET, undefined])
    })

    it('spends the note of an address it redirects, as the request that answers the load, and no other note', async () => {
      const take = loads(`${ORIGIN}/`, `${ORIGIN}/about`, `${ORIGIN}/about/`)
      const { fetchVerified, seen } = verifier((url) => url.endsWith('/about/index.html') ? new Response('<h1>about</h1>', { headers: { 'content-length': '14' } }) : undefined)
      const { handle } = await handlerOver({ manifest: manifestOf({ entry: 'app/index.html', assets: ['app.js', 'about/index.html'] }), declaration: undefined, takePageLoad: take }, { fetchVerified, seen })
      expect((await handle('/')).status).toBe(302)
      expect((await handle('/about')).status).toBe(302)
      expect([take(`${ORIGIN}/`), take(`${ORIGIN}/about`)]).toEqual([false, false])
      expect(seen).toEqual([])

      expect((await handle('/about/')).status).toBe(200)
      expect(seen.map((each) => each.headers[NAVIGATION_HEADER])).toEqual([NAVIGATION_SECRET])
    })
  })

  describe('when the name leads to another root than the one asked for', () => {
    const NEXT = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
    const NEW_APP_JS = 'run2()'

    async function movedTo (overrides: { fresh?: LiveServeDeps['fresh'] } = {}): Promise<{ handle: (path: string, init?: RequestInit) => Promise<Response>, seen: Seen[], badData: ReturnType<typeof vi.fn>, adopt: ReturnType<typeof vi.fn>, fresh: ReturnType<typeof vi.fn> }> {
      const newTree = { bundleHash: `sha256:${'e'.repeat(64)}`, leaves: [{ path: '/app.js', leaf: await leafOf('/app.js', NEW_APP_JS.length, [utf8(NEW_APP_JS)]) }, ...(await declared()).leaves.filter((entry) => entry.path !== '/app.js')] }
      const next = { manifest: manifestOf(), declaration: newTree, content: NEXT }
      const fresh = vi.fn(async () => next)
      const adopt = vi.fn(async () => {})
      const used = verifier((url, seen) => {
        if (seen.headers[CONTENT_ROOT_HEADER] === CID) return new Response('now points elsewhere', { status: 409 })
        return url.endsWith('/app.js') ? new Response(NEW_APP_JS, { status: 200, headers: { 'content-length': String(NEW_APP_JS.length) } }) : undefined
      })
      const { handle, badData } = await handlerOver({ fresh: overrides.fresh ?? fresh, adopt }, used)
      return { handle, seen: used.seen, badData, adopt, fresh }
    }

    it('is the next version, never bad data: the current version is adopted, and the request is answered from it', async () => {
      const { handle, seen, badData, adopt, fresh } = await movedTo()
      const response = await handle('/app.js')
      expect(response.status).toBe(200)
      expect(await response.text()).toBe(NEW_APP_JS)
      expect(adopt).toHaveBeenCalledTimes(1)
      expect(fresh).toHaveBeenCalledTimes(1)
      expect(badData).not.toHaveBeenCalled()
      expect(seen[0]?.headers[CONTENT_ROOT_HEADER]).toBe(CID)
      expect(seen[1]?.headers[CONTENT_ROOT_HEADER]).toBe(NEXT)
      expect(seen[1]?.headers[EXPECT_LEAF_HEADER]).toBe(await leafOf('/app.js', NEW_APP_JS.length, [utf8(NEW_APP_JS)]))
      // Later requests go to the new root at once, without asking again.
      await handle('/index.html')
      expect(seen[2]?.headers[CONTENT_ROOT_HEADER]).toBe(NEXT)
      expect(fresh).toHaveBeenCalledTimes(1)
    })

    it('asks for the current version once however many requests meet the move together', async () => {
      const { handle, adopt, fresh } = await movedTo()
      const answers = await Promise.all([handle('/app.js'), handle('/index.html'), handle('/app.js')])
      expect(answers.map((response) => response.status)).toEqual([200, 200, 200])
      expect(fresh).toHaveBeenCalledTimes(1)
      expect(adopt).toHaveBeenCalledTimes(1)
    })

    it('waits for the question about a version that asks for more, and never serves it before the answer', async () => {
      let answer = (_kept: boolean): void => {}
      const adopt = vi.fn(async () => await new Promise<void>((resolve, reject) => { answer = (kept) => { if (kept) resolve(); else reject(new Error('kept the current version')) } }))
      const next = { manifest: manifestOf(), declaration: { bundleHash: `sha256:${'e'.repeat(64)}`, leaves: (await declared()).leaves }, content: NEXT }
      const used = verifier((url, seen) => seen.headers[CONTENT_ROOT_HEADER] === CID ? new Response('moved', { status: 409 }) : undefined)
      const { handle, badData } = await handlerOver({ fresh: async () => next, adopt }, used)
      let settled = false
      const pending = handle('/app.js').then((response) => { settled = true; return response })
      await vi.waitFor(() => { expect(adopt).toHaveBeenCalledTimes(1) })
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(settled).toBe(false)
      expect(used.seen.every((entry) => entry.headers[CONTENT_ROOT_HEADER] === CID)).toBe(true)
      answer(true)
      expect((await pending).status).toBe(200)
      expect(badData).not.toHaveBeenCalled()
    })

    it('is a failed load, not bad data, when the person keeps the current version, and the question is not asked again', async () => {
      const adopt = vi.fn(async () => { throw new Error('kept the current version') })
      const next = { manifest: manifestOf(), declaration: { bundleHash: `sha256:${'e'.repeat(64)}`, leaves: (await declared()).leaves }, content: NEXT }
      const used = verifier((url, seen) => seen.headers[CONTENT_ROOT_HEADER] === CID ? new Response('moved', { status: 409 }) : undefined)
      const { handle, badData } = await handlerOver({ fresh: async () => next, adopt }, used)
      expect((await handle('/app.js')).type).toBe('error')
      expect((await handle('/index.html')).type).toBe('error')
      expect(adopt).toHaveBeenCalledTimes(1)
      expect(badData).not.toHaveBeenCalled()
    })

    it('is a failed load, and nothing is forgotten, when the current version cannot be read: the next request asks again', async () => {
      const { handle, badData, fresh } = await movedTo({ fresh: vi.fn(async () => undefined) })
      expect((await handle('/app.js')).type).toBe('error')
      expect((await handle('/index.html')).type).toBe('error')
      expect(badData).not.toHaveBeenCalled()
      expect(fresh).toBeDefined()
    })

    it('does not mistake a mismatch the verifier reports for a name that moved: that is bad data', async () => {
      const { fetchVerified, seen } = verifier(() => new Response('x', { status: 502, headers: { [FAILURE_HEADER]: DDOC_MISMATCH } }))
      const fresh = vi.fn(async () => ({ manifest: manifestOf(), declaration: undefined, content: CID }))
      const { handle, badData } = await handlerOver({ fresh }, { fetchVerified, seen })
      expect((await handle('/app.js')).type).toBe('error')
      expect(badData).toHaveBeenCalledTimes(1)
      expect(fresh).not.toHaveBeenCalled()
    })
  })

  it('says the app is in use once, when its first file is delivered', async () => {
    const served = vi.fn()
    const { handle } = await handlerOver({ onServed: served })
    expect(served).not.toHaveBeenCalled()
    await handle('/')
    await handle('/app.js')
    expect(served).toHaveBeenCalledTimes(1)
  })

  it('sends a request for another origin to the reach gate, which refuses what the app was not granted', async () => {
    const used = verifier()
    const handler = createLiveRequestHandler({ origin: ORIGIN, manifest: manifestOf(), declaration: undefined, content: CID, fetchVerified: used.fetchVerified, onBadData: () => {} })
    expect((await handler(new Request('https://other.example/x.js'))).status).toBe(404)
    expect(used.seen).toEqual([])
  })

  it('redirects the root to an entry that lives in a directory, as a pinned app does', async () => {
    const { handle } = await handlerOver({ manifest: manifestOf({ entry: 'app/index.html', assets: ['app.js'] }), declaration: undefined })
    const response = await handle('/')
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/app/index.html')
  })

  it('gives that redirect the policy headers the entry itself carries, because Electron hands the page the redirect\'s headers with the entry\'s body', async () => {
    for (const crossOriginIsolated of [false, true]) {
      const { handle } = await handlerOver({ manifest: manifestOf({ entry: 'app/index.html', assets: ['app.js'], ...(crossOriginIsolated ? { crossOriginIsolated } : {}) }), declaration: undefined }, verifier((url) => url.endsWith('/app/index.html') ? new Response('<h1>app</h1>', { headers: { 'content-length': '12' } }) : undefined))
      const redirect = await handle('/')
      const entry = await handle('/app/index.html')
      expect(redirect.status).toBe(302)
      expect(entry.headers.get('content-security-policy')).toContain("default-src 'self'")
      for (const name of ['content-security-policy', 'x-content-type-options', 'content-type', 'cross-origin-opener-policy', 'cross-origin-embedder-policy', 'cross-origin-resource-policy']) {
        expect(redirect.headers.get(name), `${name} (isolated=${String(crossOriginIsolated)})`).toBe(entry.headers.get(name))
      }
    }
  })

  it('keeps the query of the root in the redirect, which answers as the entry does', async () => {
    for (const crossOriginIsolated of [false, true]) {
      const { handle } = await handlerOver({ manifest: manifestOf({ entry: 'app/index.html', assets: ['app.js'], ...(crossOriginIsolated ? { crossOriginIsolated } : {}) }), declaration: undefined }, verifier((url) => url.endsWith('/app/index.html') ? new Response('<h1>app</h1>', { headers: { 'content-length': '12' } }) : undefined))
      const redirect = await handle('/?ref=x')
      const entry = await handle('/app/index.html')
      expect(redirect.status).toBe(302)
      expect(redirect.headers.get('location')).toBe('/app/index.html?ref=x')
      expect(redirect.headers.get('content-type')).toBe('text/html; charset=utf-8')
      for (const name of ['content-security-policy', 'x-content-type-options', 'content-type', 'cross-origin-opener-policy', 'cross-origin-embedder-policy', 'cross-origin-resource-policy']) {
        expect(redirect.headers.get(name), `${name} (isolated=${String(crossOriginIsolated)})`).toBe(entry.headers.get(name))
      }
    }
  })

  it('answers a folder with the index.html the manifest lists in it, and sends its address without the slash there with the index\'s own headers', async () => {
    for (const crossOriginIsolated of [false, true]) {
      const used = verifier((url) => url.endsWith('/about/index.html') ? new Response('<h1>about</h1>', { headers: { 'content-length': '14' } }) : undefined)
      const { handle, seen } = await handlerOver({ manifest: manifestOf({ assets: ['app.js', 'about/index.html'], ...(crossOriginIsolated ? { crossOriginIsolated } : {}) }), declaration: undefined }, used)
      const folder = await handle('/about/')
      expect(folder.status).toBe(200)
      expect(await folder.text()).toBe('<h1>about</h1>')
      expect(seen.map((entry) => entry.url)).toEqual([`${ORIGIN}/about/index.html`])

      const bare = await handle('/about?tab=2')
      expect(bare.status).toBe(302)
      expect(bare.headers.get('location')).toBe('/about/?tab=2')
      expect(folder.headers.get('content-type')).toBe('text/html; charset=utf-8')
      for (const name of ['content-security-policy', 'x-content-type-options', 'content-type', 'cross-origin-opener-policy', 'cross-origin-embedder-policy', 'cross-origin-resource-policy']) {
        expect(bare.headers.get(name), `${name} (isolated=${String(crossOriginIsolated)})`).toBe(folder.headers.get(name))
      }
      expect(seen).toHaveLength(1)
    }
  })

  it('leaves a folder alone whose index.html the manifest does not list: the verifier is never asked for it, whatever the host holds', async () => {
    const { handle, seen } = await handlerOver({ declaration: undefined }, verifier((url) => url.endsWith('/about/index.html') ? new Response('<h1>about</h1>', { headers: { 'content-length': '14' } }) : undefined))
    for (const path of ['/about/', '/about']) expect((await handle(path)).status, path).toBe(404)
    expect(seen).toEqual([])
  })
})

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
