import { describe, expect, it } from 'vitest'
import { bundleTree } from '../../../broker/policy/bundle-hash.js'
import { fromBundleTree } from '../../../broker/policy/pin.js'
import type { PinRecord } from '../../../broker/policy/pin.js'
import { isNavigationRequest, resolveRequestPath } from '../path.js'
import { createAppRequestHandler } from '../serve.js'
import { manifestJson, memoryStorage, ORIGIN, utf8 } from '../../tests/test-helpers.js'

/** The headers Chromium sends on a document navigation, as measured through protocol.handle. */
const NAVIGATION_HEADERS = {
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
  'upgrade-insecure-requests': '1'
}

async function pinOf (paths: readonly string[]): Promise<PinRecord> {
  const tree = await bundleTree([
    { path: '/.well-known/orivon.json', content: utf8(manifestJson()) },
    ...paths.map((path) => ({ path, content: utf8(path) }))
  ])
  return fromBundleTree(ORIGIN, tree.root, tree.assets, '1.0.0', 0)
}

describe('isNavigationRequest', () => {
  it('recognises Chromium\'s navigation headers, and not a subresource\'s', () => {
    expect(isNavigationRequest(new Request(`${ORIGIN}/x`, { headers: NAVIGATION_HEADERS }))).toBe(true)
    expect(isNavigationRequest(new Request(`${ORIGIN}/x`, { headers: { accept: '*/*' } }))).toBe(false)
    expect(isNavigationRequest(new Request(`${ORIGIN}/x`))).toBe(false)
  })

  it('lets Sec-Fetch-Mode decide whenever it is present', () => {
    expect(isNavigationRequest(new Request(`${ORIGIN}/x`, { headers: { ...NAVIGATION_HEADERS, 'sec-fetch-mode': 'cors' } }))).toBe(false)
  })
})

describe('resolveRequestPath: history fallback and a subdirectory entry', () => {
  it('a navigation to an unpinned route serves the entry; a subresource request for it is still denied', async () => {
    const pin = await pinOf(['/index.html', '/assets/app.js'])
    expect(resolveRequestPath('/index.html', pin, `${ORIGIN}/settings/profile`, true)).toEqual({ ok: true, canonicalPath: '/index.html' })
    expect(resolveRequestPath('/index.html', pin, `${ORIGIN}/settings/profile`, false).ok).toBe(false)
  })

  it('a navigation to an unpinned FILE (it has an extension) is still denied -- a missing chunk is a 404, not the entry', async () => {
    const pin = await pinOf(['/index.html'])
    expect(resolveRequestPath('/index.html', pin, `${ORIGIN}/assets/missing.js`, true).ok).toBe(false)
  })

  it('a pinned path is served as itself even on a navigation', async () => {
    const pin = await pinOf(['/index.html', '/about.html'])
    expect(resolveRequestPath('/index.html', pin, `${ORIGIN}/about.html`, true)).toEqual({ ok: true, canonicalPath: '/about.html' })
  })

  it('/ redirects to an entry in a subdirectory, so the entry\'s relative URLs resolve against its own directory', async () => {
    const pin = await pinOf(['/app/index.html'])
    expect(resolveRequestPath('/app/index.html', pin, `${ORIGIN}/`)).toEqual({ ok: true, redirectTo: '/app/index.html' })
  })

  it('/ keeps its query in the redirect, and the redirect still answers with the entry\'s own file', async () => {
    const pin = await pinOf(['/app/index.html', '/index.html'])
    expect(resolveRequestPath('/app/index.html', pin, `${ORIGIN}/?ref=x&b=%20`)).toEqual({ ok: true, redirectTo: '/app/index.html?ref=x&b=%20', destinationFile: '/app/index.html' })
    expect(resolveRequestPath('/app/index.html', pin, `${ORIGIN}/?next=//evil.example`)).toEqual({ ok: true, redirectTo: '/app/index.html?next=//evil.example', destinationFile: '/app/index.html' })
    expect(resolveRequestPath('/app/index.html', pin, `${ORIGIN}/?`)).toEqual({ ok: true, redirectTo: '/app/index.html' })
    expect(resolveRequestPath('/index.html', pin, `${ORIGIN}/?ref=x`)).toEqual({ ok: true, canonicalPath: '/index.html' })
  })
})

describe('resolveRequestPath: a folder answers with its own index.html, from pinned files only', () => {
  const SITE = ['/index.html', '/about/index.html', '/docs/guide/index.html', '/docs/readme.txt', '/caf%C3%A9/index.html', '/v1.2/index.html']
  const both = [true, false] as const

  it.each([
    ['/about/', '/about/index.html'],
    ['/docs/guide/', '/docs/guide/index.html'],
    ['/caf%C3%A9/', '/caf%C3%A9/index.html'],
    ['/v1.2/', '/v1.2/index.html'],
    ['/about/?tab=2', '/about/index.html']
  ])('%s answers with %s, for a navigation and for a subresource request alike', async (path, file) => {
    const pin = await pinOf(SITE)
    for (const navigation of both) expect(resolveRequestPath('/index.html', pin, `${ORIGIN}${path}`, navigation)).toEqual({ ok: true, canonicalPath: file })
  })

  it.each([
    ['/about', '/about/', '/about/index.html'],
    ['/about?tab=2&x=%20', '/about/?tab=2&x=%20', '/about/index.html'],
    ['/docs/guide', '/docs/guide/', '/docs/guide/index.html'],
    ['/caf%C3%A9', '/caf%C3%A9/', '/caf%C3%A9/index.html'],
    ['/v1.2', '/v1.2/', '/v1.2/index.html']
  ])('%s is sent to %s, the address its relative URLs resolve against, and the redirect names the file it will answer with', async (path, location, file) => {
    const pin = await pinOf(SITE)
    for (const navigation of both) expect(resolveRequestPath('/index.html', pin, `${ORIGIN}${path}`, navigation)).toEqual({ ok: true, redirectTo: location, destinationFile: file })
  })

  it('answers a path in this order: the exact pinned file, a retained file, the folder index, the entry for a navigation', async () => {
    const pin = await pinOf(['/index.html', '/about', '/about/index.html', '/docs/index.html'])
    expect(resolveRequestPath('/index.html', pin, `${ORIGIN}/about`, true)).toEqual({ ok: true, canonicalPath: '/about' })
    expect(resolveRequestPath('/index.html', pin, `${ORIGIN}/about/`, true)).toEqual({ ok: true, canonicalPath: '/about/index.html' })
    const retained = new Map([['/docs', 'leaf-of-a-file-the-last-version-held']])
    expect(resolveRequestPath('/index.html', pin, `${ORIGIN}/docs`, true, retained)).toEqual({ ok: true, canonicalPath: '/docs', retainedLeaf: 'leaf-of-a-file-the-last-version-held' })
    expect(resolveRequestPath('/index.html', pin, `${ORIGIN}/docs/`, true, retained)).toEqual({ ok: true, canonicalPath: '/docs/index.html' })
  })

  it('a single-page app with no folder index behaves as before: the entry for a navigation to a route, a denial for anything else', async () => {
    const pin = await pinOf(['/index.html', '/assets/app.js'])
    for (const path of ['/about', '/about/', '/user/42/']) {
      expect(resolveRequestPath('/index.html', pin, `${ORIGIN}${path}`, true)).toEqual({ ok: true, canonicalPath: '/index.html' })
      expect(resolveRequestPath('/index.html', pin, `${ORIGIN}${path}`, false).ok).toBe(false)
    }
  })

  it('a folder that pins files but no index.html is no folder to answer for', async () => {
    const pin = await pinOf(SITE)
    for (const path of ['/docs', '/docs/']) {
      expect(resolveRequestPath('/index.html', pin, `${ORIGIN}${path}`, false).ok).toBe(false)
      expect(resolveRequestPath('/index.html', pin, `${ORIGIN}${path}`, true)).toEqual({ ok: true, canonicalPath: '/index.html' })
    }
  })

  it('answers only a pinned index.html of the folder asked for: not one of another folder, another spelling or the retained set', async () => {
    const pin = await pinOf(['/index.html', '/about/index.html', '/team/Index.html', '/team/index.htm'])
    const retained = new Map([['/press/index.html', 'leaf-of-a-file-the-last-version-held']])
    for (const path of ['/about/team/', '/about/team', '/team/', '/team', '/press/', '/press', '/about/index.html/', '/ABOUT/']) {
      expect(resolveRequestPath('/index.html', pin, `${ORIGIN}${path}`, false, retained).ok, path).toBe(false)
    }
  })

  it('a folder whose index document has another name is no folder to answer for: only index.html is known', async () => {
    const pin = await pinOf(['/index.html', '/about/home.html'])
    for (const path of ['/about/', '/about']) {
      expect(resolveRequestPath('/index.html', pin, `${ORIGIN}${path}`, false).ok, path).toBe(false)
      expect(resolveRequestPath('/index.html', pin, `${ORIGIN}${path}`, true), path).toEqual({ ok: true, canonicalPath: '/index.html' })
    }
    expect(resolveRequestPath('/index.html', pin, `${ORIGIN}/about/home.html`, false)).toEqual({ ok: true, canonicalPath: '/about/home.html' })
  })

  it('an address as written with a dot segment, encoded or not, is never read as a folder: it is refused before the URL parser collapses it', async () => {
    const pin = await pinOf(SITE)
    for (const path of ['/x/../about/', '/x/%2e%2e/about/', '/%2E%2E/about/', '/about/./', '/about/%2e/', '/x/..%2Fabout/', '/about%2F/', '//about/', '/about//']) {
      for (const navigation of both) {
        const resolved = resolveRequestPath('/index.html', pin, `${ORIGIN}${path}`, navigation)
        expect(JSON.stringify(resolved), path).not.toContain('about/index.html')
        expect('redirectTo' in resolved, path).toBe(false)
      }
    }
  })

  it('the address a handler is given is already serialized, so the dot segment is gone from it and the folder it names is answered', async () => {
    const pin = await pinOf(SITE)
    for (const written of ['/x/../about/', '/x/%2e%2e/about/', '/%2E%2E/about/', '/about/./', '/about/%2e/']) {
      const serialized = new Request(`${ORIGIN}${written}`).url
      expect(serialized, written).toBe(`${ORIGIN}/about/`)
      expect(resolveRequestPath('/index.html', pin, serialized, true), written).toEqual({ ok: true, canonicalPath: '/about/index.html' })
    }
  })

  const NOT_AN_ASSET = { ok: false, reason: 'not a valid canonical asset path' } as const
  const THE_ENTRY = { ok: true, canonicalPath: '/index.html' } as const

  it.each([
    ['//evil.example', NOT_AN_ASSET],
    ['/%2F%2Fevil.example', NOT_AN_ASSET],
    ['/%5Cevil.example', NOT_AN_ASSET],
    ['/\\evil.example', NOT_AN_ASSET],
    ['//evil', THE_ENTRY],
    ['/%2F%2Fevil', THE_ENTRY],
    ['/%5Cevil', THE_ENTRY],
    ['/\\evil', THE_ENTRY],
    ['/about?next=//evil.example', { ok: true, redirectTo: '/about/?next=//evil.example', destinationFile: '/about/index.html' }],
    ['/about?', { ok: true, redirectTo: '/about/', destinationFile: '/about/index.html' }]
  ])('%s never makes a redirect that leaves the origin: it is refused, answered with the entry as a route, or sent to the folder\'s own slash form', async (path, expected) => {
    const pin = await pinOf(['/index.html', '/about/index.html'])
    expect(resolveRequestPath('/index.html', pin, `${ORIGIN}${path}`, true)).toEqual(expected)
  })

  it('the root is still the manifest\'s entry and nothing else: a folder index is not looked for at /', async () => {
    const pin = await pinOf(['/index.html', '/app/index.html'])
    expect(resolveRequestPath('/app/index.html', pin, `${ORIGIN}/`)).toEqual({ ok: true, redirectTo: '/app/index.html' })
    expect(resolveRequestPath(null, pin, `${ORIGIN}/`).ok).toBe(false)
    expect(resolveRequestPath('/missing.html', pin, `${ORIGIN}/`).ok).toBe(false)
  })
})

describe('createAppRequestHandler: the same rules end to end', () => {
  async function servedStorage (entry: string, files: Record<string, string>): Promise<ReturnType<typeof memoryStorage>> {
    const entries = [
      { path: '/.well-known/orivon.json', content: utf8(manifestJson({ entry })) },
      ...Object.entries(files).map(([path, text]) => ({ path, content: utf8(text) }))
    ]
    const tree = await bundleTree(entries)
    const storage = memoryStorage()
    for (const item of entries) await storage.writeAsset(ORIGIN, item.path, item.content)
    await storage.writePin(ORIGIN, fromBundleTree(ORIGIN, tree.root, tree.assets, '1.0.0', 0))
    return storage
  }

  it('a reload of a client-side route gets the entry document, as HTML', async () => {
    const handler = await createAppRequestHandler(await servedStorage('index.html', { '/index.html': '<h1>app</h1>' }), ORIGIN)
    const response = await handler(new Request(`${ORIGIN}/inbox/42`, { headers: NAVIGATION_HEADERS }))

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(await response.text()).toBe('<h1>app</h1>')
  })

  it('/ answers 302 to a subdirectory entry', async () => {
    const handler = await createAppRequestHandler(await servedStorage('app/index.html', { '/app/index.html': '<h1>app</h1>' }), ORIGIN)
    const response = await handler(new Request(`${ORIGIN}/`, { headers: NAVIGATION_HEADERS }))

    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/app/index.html')
  })

  it('/ answers 302 to a subdirectory entry with the query it was asked with, typed and policed as the entry is', async () => {
    const handler = await createAppRequestHandler(await servedStorage('app/index.html', { '/app/index.html': '<h1>app</h1>' }), ORIGIN)
    const redirect = await handler(new Request(`${ORIGIN}/?ref=x`, { headers: NAVIGATION_HEADERS }))
    const entry = await handler(new Request(`${ORIGIN}/app/index.html?ref=x`, { headers: NAVIGATION_HEADERS }))

    expect(redirect.status).toBe(302)
    expect(redirect.headers.get('location')).toBe('/app/index.html?ref=x')
    expect(redirect.headers.get('content-type')).toBe('text/html; charset=utf-8')
    for (const name of ['content-security-policy', 'x-content-type-options', 'content-type']) expect(redirect.headers.get(name), name).toBe(entry.headers.get(name))
  })

  it('the redirect to a subdirectory entry carries the policy headers the entry itself carries, because Electron hands the page the redirect\'s headers with the entry\'s body', async () => {
    for (const isolated of [false, true]) {
      const entries = [
        { path: '/.well-known/orivon.json', content: utf8(manifestJson({ entry: 'app/index.html', ...(isolated ? { crossOriginIsolated: true } : {}) })) },
        { path: '/app/index.html', content: utf8('<h1>app</h1>') }
      ]
      const tree = await bundleTree(entries)
      const storage = memoryStorage()
      for (const item of entries) await storage.writeAsset(ORIGIN, item.path, item.content)
      await storage.writePin(ORIGIN, fromBundleTree(ORIGIN, tree.root, tree.assets, '1.0.0', 0))
      const handler = await createAppRequestHandler(storage, ORIGIN, async () => ['api.example.com:443'])

      const redirect = await handler(new Request(`${ORIGIN}/`, { headers: NAVIGATION_HEADERS }))
      const entry = await handler(new Request(`${ORIGIN}/app/index.html`, { headers: NAVIGATION_HEADERS }))

      expect(redirect.status).toBe(302)
      expect(entry.headers.get('content-security-policy')).toContain('api.example.com:443')
      for (const name of ['content-security-policy', 'x-content-type-options', 'content-type', 'cross-origin-opener-policy', 'cross-origin-embedder-policy', 'cross-origin-resource-policy']) {
        expect(redirect.headers.get(name), `${name} (isolated=${String(isolated)})`).toBe(entry.headers.get(name))
      }
      expect(redirect.headers.has('cross-origin-opener-policy')).toBe(isolated)
    }
  })

  it('/about/ answers with the folder\'s index.html as HTML, and /about is sent there with the query kept', async () => {
    const handler = await createAppRequestHandler(await servedStorage('index.html', { '/index.html': '<h1>home</h1>', '/about/index.html': '<h1>about</h1>' }), ORIGIN)
    const folder = await handler(new Request(`${ORIGIN}/about/`, { headers: NAVIGATION_HEADERS }))
    expect(folder.status).toBe(200)
    expect(folder.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(await folder.text()).toBe('<h1>about</h1>')

    const bare = await handler(new Request(`${ORIGIN}/about?tab=2`, { headers: NAVIGATION_HEADERS }))
    expect(bare.status).toBe(302)
    expect(bare.headers.get('location')).toBe('/about/?tab=2')
  })

  it('a folder\'s redirect carries the policy headers and the type its index.html carries, because Electron hands the page the redirect\'s headers with the final body', async () => {
    for (const isolated of [false, true]) {
      const entries = [
        { path: '/.well-known/orivon.json', content: utf8(manifestJson({ entry: 'index.html', ...(isolated ? { crossOriginIsolated: true } : {}) })) },
        { path: '/index.html', content: utf8('<h1>home</h1>') },
        { path: '/about/index.html', content: utf8('<h1>about</h1>') }
      ]
      const tree = await bundleTree(entries)
      const storage = memoryStorage()
      for (const item of entries) await storage.writeAsset(ORIGIN, item.path, item.content)
      await storage.writePin(ORIGIN, fromBundleTree(ORIGIN, tree.root, tree.assets, '1.0.0', 0))
      const handler = await createAppRequestHandler(storage, ORIGIN, async () => ['api.example.com:443'])

      const redirect = await handler(new Request(`${ORIGIN}/about`, { headers: NAVIGATION_HEADERS }))
      const folder = await handler(new Request(`${ORIGIN}/about/`, { headers: NAVIGATION_HEADERS }))

      expect(redirect.status).toBe(302)
      expect(folder.headers.get('content-type')).toBe('text/html; charset=utf-8')
      for (const name of ['content-security-policy', 'x-content-type-options', 'content-type', 'cross-origin-opener-policy', 'cross-origin-embedder-policy', 'cross-origin-resource-policy']) {
        expect(redirect.headers.get(name), `${name} (isolated=${String(isolated)})`).toBe(folder.headers.get(name))
      }
      expect(redirect.headers.has('cross-origin-opener-policy')).toBe(isolated)
    }
  })

  it('a folder with no pinned index.html is denied to a subresource request, and a file on disk that is not pinned is never answered', async () => {
    const storage = await servedStorage('index.html', { '/index.html': '<h1>home</h1>', '/about/index.html': '<h1>about</h1>' })
    await storage.writeAsset(ORIGIN, '/draft/index.html', utf8('<h1>unpinned</h1>'))
    const handler = await createAppRequestHandler(storage, ORIGIN)
    for (const path of ['/draft/', '/draft', '/about/team/', '/missing/']) {
      const response = await handler(new Request(`${ORIGIN}${path}`))
      expect(response.status, path).toBe(404)
    }
    const navigated = await handler(new Request(`${ORIGIN}/draft/`, { headers: NAVIGATION_HEADERS }))
    expect(await navigated.text()).toBe('<h1>home</h1>')
  })
})
