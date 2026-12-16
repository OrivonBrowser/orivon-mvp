import { describe, expect, it, vi } from 'vitest'
import { createInternalHandler, createShellHandler, internalCsp, isDevServerRequest, withRootBase } from '../serve.js'

const ROOT = '/app/out/renderer'
const files = new Map<string, string>([
  [`${ROOT}/pages/settings/index.html`, '<!doctype html><html><head><title>s</title></head><body></body></html>'],
  [`${ROOT}/assets/settings-1.js`, 'console.log(1)'],
  [`${ROOT}/assets/settings-1.css`, 'body{}']
])
const readFile = vi.fn(async (path: string) => {
  const content = files.get(path)
  if (content === undefined) throw new Error(`ENOENT ${path}`)
  return new TextEncoder().encode(content)
})

function handler (devServerUrl?: string, fetchDev?: (url: string) => Promise<Response>) {
  return createInternalHandler({ rendererRoot: ROOT, devServerUrl, readFile, fetchDev })
}
const get = async (h: ReturnType<typeof handler>, url: string): Promise<Response> => await h(new Request(url))

describe('createInternalHandler', () => {
  it('serves a page, with the base pinned to the root and the strict policy on it', async () => {
    const response = await get(handler(), 'orivon://settings/privacy')
    const body = await response.text()

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(body).toContain('<head><base href="/">')
    expect(response.headers.get('content-security-policy')).toBe(internalCsp(undefined))
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('serves an asset with its own type', async () => {
    const js = await get(handler(), 'orivon://settings/assets/settings-1.js')
    const css = await get(handler(), 'orivon://settings/assets/settings-1.css')

    expect(await js.text()).toBe('console.log(1)')
    expect(js.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(css.headers.get('content-type')).toBe('text/css; charset=utf-8')
  })

  it('answers 404 for a missing file, a page that does not exist and a host that is not a page', async () => {
    expect((await get(handler(), 'orivon://settings/assets/missing.js')).status).toBe(404)
    expect((await get(handler(), 'orivon://history/')).status).toBe(404)
    expect((await get(handler(), 'orivon://elsewhere/')).status).toBe(404)
  })

  it('reads nothing outside the renderer directory whatever the path says', async () => {
    readFile.mockClear()
    for (const url of [
      'orivon://settings/assets/../../../etc/passwd',
      'orivon://settings/assets/%2e%2e/%2e%2e/secret.js',
      'orivon://settings/assets/..%2f..%2fsecret.js'
    ]) {
      await get(handler(), url)
    }

    for (const [path] of readFile.mock.calls) expect(path.startsWith(`${ROOT}/`)).toBe(true)
  })

  it('allows the dev server\'s socket and nothing else to connect, only in development', () => {
    expect(internalCsp(undefined)).toContain("connect-src 'none'")
    expect(internalCsp('http://localhost:5173/')).toContain('connect-src ws://localhost:5173')
  })

  it('takes a page and its modules from the dev server, pinning the base to the page\'s own folder there', async () => {
    const fetchDev = vi.fn(async (url: string) => new Response(url.endsWith('index.html') ? '<head></head>' : 'module', { headers: { 'content-type': 'text/javascript' } }))
    const dev = handler('http://localhost:5173', fetchDev)

    expect(await (await get(dev, 'orivon://settings/')).text()).toContain('<base href="/pages/settings/">')
    expect(fetchDev).toHaveBeenLastCalledWith('http://localhost:5173/pages/settings/index.html')
    expect(await (await get(dev, 'orivon://settings/@vite/client')).text()).toBe('module')
    expect(fetchDev).toHaveBeenLastCalledWith('http://localhost:5173/@vite/client', undefined)
    fetchDev.mockClear()
    expect((await get(dev, 'orivon://settings/@fs/etc/passwd')).status).toBe(404)
    expect(fetchDev).not.toHaveBeenCalled()
  })

  it('takes an image under assets/ from the dev server, whose files no build has renamed', async () => {
    const fetchDev = vi.fn(async () => new Response('png', { headers: { 'content-type': 'image/png' } }))
    const dev = handler('http://localhost:5173', fetchDev)
    const response = await get(dev, 'orivon://settings/assets/integrations/swarm.png')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(fetchDev).toHaveBeenLastCalledWith('http://localhost:5173/assets/integrations/swarm.png', undefined)
  })

  it('forwards a stylesheet link\'s Accept header, so the dev server answers with plain CSS, not the HMR-wrapping module it serves a script import', async () => {
    const fetchDev = vi.fn(async () => new Response('body{}', { headers: { 'content-type': 'text/css' } }))
    const dev = handler('http://localhost:5173', fetchDev)
    const styleRequest = new Request('orivon://settings/pages/settings/style.css', { headers: { accept: 'text/css,*/*;q=0.1' } })

    await dev(styleRequest)

    expect(fetchDev).toHaveBeenLastCalledWith('http://localhost:5173/pages/settings/style.css', 'text/css,*/*;q=0.1')
  })

  it('reaches an /@fs/ file inside src/ or node_modules/ only when given the roots it sits under', async () => {
    const fetchDev = vi.fn(async () => new Response('module', { headers: { 'content-type': 'text/javascript' } }))
    const projectRoot = '/home/user/orivon-mvp'
    const devFsRoots = [`${projectRoot}/src`, `${projectRoot}/node_modules`]
    const withRoot = createInternalHandler({ rendererRoot: ROOT, devServerUrl: 'http://localhost:5173', readFile, fetchDev, devFsRoots })
    const withoutRoot = handler('http://localhost:5173', fetchDev)

    expect((await get(withRoot, `orivon://settings/@fs${projectRoot}/src/protocols/address.ts`)).status).toBe(200)
    expect(fetchDev).toHaveBeenLastCalledWith(`http://localhost:5173/@fs${projectRoot}/src/protocols/address.ts`, undefined)
    expect((await get(withRoot, `orivon://settings/@fs${projectRoot}/package.json`)).status).toBe(404)
    expect((await get(withoutRoot, `orivon://settings/@fs${projectRoot}/src/protocols/address.ts`)).status).toBe(404)
  })
})

describe('withRootBase', () => {
  it('goes in the head, or in front when there is none, at the base given', () => {
    expect(withRootBase('<html><head lang="en"><meta></head></html>')).toBe('<html><head lang="en"><base href="/"><meta></head></html>')
    expect(withRootBase('<p>x</p>')).toBe('<base href="/"><p>x</p>')
    expect(withRootBase('<head></head>', '/pages/settings/')).toBe('<head><base href="/pages/settings/"></head>')
  })
})

describe('isDevServerRequest', () => {
  it('is the hot-reload socket to the dev server\'s own host, and no plain request to it', () => {
    expect(isDevServerRequest('ws://localhost:5173/?token=x', 'http://localhost:5173')).toBe(true)
    expect(isDevServerRequest('http://localhost:5173/@vite/client', 'http://localhost:5173')).toBe(false)
    expect(isDevServerRequest('http://localhost:5173/@fs/etc/passwd', 'http://localhost:5173')).toBe(false)
  })

  it('is never a different host or port, or anything at all without a dev server', () => {
    expect(isDevServerRequest('ws://localhost:5173/', 'http://localhost:5174')).toBe(false)
    expect(isDevServerRequest('ws://evil.example/', 'http://localhost:5173')).toBe(false)
    expect(isDevServerRequest('ws://localhost:5173/', undefined)).toBe(false)
    expect(isDevServerRequest('not a url', 'http://localhost:5173')).toBe(false)
  })
})

describe('createShellHandler', () => {
  const shellFiles = new Map<string, string>([
    [`${ROOT}/index.html`, '<!doctype html><title>chrome</title>'],
    [`${ROOT}/newtab/index.html`, '<!doctype html><title>newtab</title>'],
    [`${ROOT}/assets/app-1.js`, 'console.log(2)'],
    [`${ROOT}/assets/font-1.woff2`, 'font'],
    [`${ROOT}/.vite/manifest.json`, '{}']
  ])
  const read = vi.fn(async (path: string) => {
    const content = shellFiles.get(path)
    if (content === undefined) throw new Error(`ENOENT ${path}`)
    return new TextEncoder().encode(content)
  })
  const shell = createShellHandler({ rendererRoot: ROOT, session: 'shell', readFile: read })
  const dashboard = createShellHandler({ rendererRoot: ROOT, session: 'default', defaultFiles: new Set(['newtab/index.html', 'assets/app-1.js']), readFile: read })

  it('serves a page with the headers a page of the shell needs', async () => {
    const response = await shell(new Request('orivon-shell://renderer/index.html'))
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('chrome')
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin')
    expect(response.headers.get('content-security-policy')).toBe("frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
  })

  it('serves an asset with its own type and no page policy', async () => {
    const response = await shell(new Request('orivon-shell://renderer/assets/app-1.js?v=2'))
    expect(await response.text()).toBe('console.log(2)')
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin')
    expect(response.headers.get('content-security-policy')).toBeNull()
    expect((await shell(new Request('orivon-shell://renderer/assets/font-1.woff2'))).headers.get('content-type')).toBe('font/woff2')
  })

  it('answers 404, with the same headers, for what it will not serve or cannot find', async () => {
    for (const url of ['orivon-shell://renderer/.vite/manifest.json', 'orivon-shell://renderer/assets/missing.js', 'orivon-shell://renderer/newtab/index.html', 'orivon-shell://renderer/assets/../../x.js', 'https://renderer/index.html']) {
      const response = await shell(new Request(url))
      expect(response.status, url).toBe(404)
      expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin')
    }
  })

  it('reads nothing outside the renderer directory', async () => {
    read.mockClear()
    await shell(new Request('orivon-shell://renderer/assets/..%2f..%2fetc%2fpasswd.js'))
    await shell(new Request('orivon-shell://renderer/assets/%2e%2e/%2e%2e/x.js'))
    for (const [path] of read.mock.calls) expect(path.startsWith(`${ROOT}/`)).toBe(true)
  })

  it('serves the default session the new-tab page and its files, and nothing else of the build', async () => {
    expect((await dashboard(new Request('orivon-shell://renderer/newtab/index.html'))).status).toBe(200)
    expect((await dashboard(new Request('orivon-shell://renderer/assets/app-1.js'))).status).toBe(200)
    expect((await dashboard(new Request('orivon-shell://renderer/index.html'))).status).toBe(404)
    expect((await dashboard(new Request('orivon-shell://renderer/assets/font-1.woff2'))).status).toBe(404)
  })
})
