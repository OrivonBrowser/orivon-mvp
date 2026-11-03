import { describe, expect, it } from 'vitest'
import { manifestJson, memoryStorage, utf8 } from '../../../loader/tests/test-helpers.js'
import { createHostHandler, HOST_SANDBOX, sealVerdict } from '../host-handler.js'
import { INDEX, pinInto, pinned, SCRIPT } from './pinned-bundle.js'

const ORIGIN = 'https://offer.example'
const HTTP_ORIGIN = 'http://127.0.0.1:41234'

describe('createHostHandler', () => {
  it('serves the integration\'s own pinned bundle', async () => {
    const { storage, bundleHash } = await pinned(ORIGIN)
    const handler = await createHostHandler({ storage, bundleHash }, ORIGIN)
    const entry = await handler(new Request(`${ORIGIN}/`))
    expect(entry.status).toBe(200)
    expect(await entry.text()).toBe(INDEX)
    expect(await (await handler(new Request(`${ORIGIN}/page.js`))).text()).toBe(SCRIPT)
  })

  it('refuses every other origin, a granted host of the site included, and names no host in the page\'s policy', async () => {
    const { storage, bundleHash } = await pinned(ORIGIN)
    const handler = await createHostHandler({ storage, bundleHash }, ORIGIN)
    for (const url of ['https://granted.example/api', 'http://granted.example/', 'https://granted.example:8443/', 'https://offer.example.evil.example/']) {
      const response = await handler(new Request(url))
      expect(response.status, url).toBe(404)
    }
    const policy = (await handler(new Request(`${ORIGIN}/`))).headers.get('content-security-policy') ?? ''
    expect(policy).toContain("connect-src 'self' data: blob:")
    expect(policy).not.toMatch(/granted\.example|https:\/\/\S|\*/)
  })

  it('refuses a service worker\'s script, which could answer the entry from its own cache', async () => {
    const { storage, bundleHash } = await pinned(ORIGIN, { '/sw.js': 'self.onfetch = () => {}' })
    const handler = await createHostHandler({ storage, bundleHash }, ORIGIN)
    expect((await handler(new Request(`${ORIGIN}/sw.js`))).status).toBe(200)
    const worker = await handler(new Request(`${ORIGIN}/sw.js`, { headers: { 'Service-Worker': 'script' } }))
    expect(worker.status).toBe(404)
  })

  it('denies every request when the pin is not the bundle that was accepted', async () => {
    const { storage } = await pinned(ORIGIN)
    const handler = await createHostHandler({ storage, bundleHash: `sha256:${'0'.repeat(64)}` }, ORIGIN)
    expect((await handler(new Request(`${ORIGIN}/`))).status).toBe(404)
    expect((await handler(new Request(`${ORIGIN}/page.js`))).status).toBe(404)
  })

  it('denies every request when the pinned files no longer hash to the pin, or there is no pin', async () => {
    const { storage, bundleHash } = await pinned(ORIGIN)
    await storage.writeAsset(ORIGIN, '/page.js', utf8('tampered'))
    expect((await (await createHostHandler({ storage, bundleHash }, ORIGIN))(new Request(`${ORIGIN}/page.js`))).status).toBe(404)
    expect((await (await createHostHandler({ storage: memoryStorage(), bundleHash }, ORIGIN))(new Request(`${ORIGIN}/`))).status).toBe(404)
  })

  it('is built from the pin as it is now: a handler asked for the hash that was accepted before a change denies everything, one asked for the new hash serves the change', async () => {
    const { storage, bundleHash } = await pinned(ORIGIN)
    const changed = await pinInto(storage, ORIGIN, { '/page.js': 'window.integration = 2' })
    const stale = await createHostHandler({ storage, bundleHash }, ORIGIN)
    expect((await stale(new Request(`${ORIGIN}/page.js`))).status, 'the accepted hash no longer matches').toBe(404)
    const fresh = await createHostHandler({ storage, bundleHash: changed }, ORIGIN)
    expect(await (await fresh(new Request(`${ORIGIN}/page.js`))).text()).toBe('window.integration = 2')
  })

  it('answers a plain-http origin\'s own files over http, and refuses another http host', async () => {
    const { storage, bundleHash } = await pinned(HTTP_ORIGIN)
    const handler = await createHostHandler({ storage, bundleHash }, HTTP_ORIGIN)
    expect(await (await handler(new Request(`${HTTP_ORIGIN}/`))).text()).toBe(INDEX)
    expect((await handler(new Request('http://127.0.0.1:41235/'))).status).toBe(404)
    expect((await handler(new Request('https://granted.example/'))).status).toBe(404)
  })
})

describe('the sandbox of a host document', () => {
  const allows = (policy: string): string[] => (/(?:^|;\s*)sandbox\s+([^;]*)/.exec(policy)?.[1] ?? '').split(/\s+/).filter((token) => token !== '')

  it('lets a page run its scripts and keep its storage, and gives it no modal: window.print() is ignored, as alert() is', async () => {
    const { storage, bundleHash } = await pinned(ORIGIN)
    const handler = await createHostHandler({ storage, bundleHash }, ORIGIN)
    const policy = (await handler(new Request(`${ORIGIN}/`))).headers.get('content-security-policy') ?? ''
    expect(allows(policy)).toEqual(['allow-scripts', 'allow-same-origin', 'allow-forms'])
    expect(policy).toContain("connect-src 'self' data: blob:")
    expect(HOST_SANDBOX).toBe('sandbox allow-scripts allow-same-origin allow-forms')
    expect(allows(policy)).not.toContain('allow-modals')
  })

  it('is on every answer of the handler, a script, a refusal and a document of another kind included', async () => {
    const { storage, bundleHash } = await pinned(ORIGIN, { '/page.svg': '<svg xmlns="http://www.w3.org/2000/svg"><script>print()</script></svg>' })
    const handler = await createHostHandler({ storage, bundleHash }, ORIGIN)
    for (const path of ['/', '/page.js', '/page.svg', '/missing', '/sw.js']) {
      const policy = (await handler(new Request(`${ORIGIN}${path}`))).headers.get('content-security-policy') ?? ''
      expect(allows(policy), path).toEqual(['allow-scripts', 'allow-same-origin', 'allow-forms'])
    }
    const refused = await handler(new Request('https://granted.example/'))
    expect(refused.status).toBe(404)
    expect(allows(refused.headers.get('content-security-policy') ?? '')).toEqual(['allow-scripts', 'allow-same-origin', 'allow-forms'])
    const denied = await createHostHandler({ storage, bundleHash: `sha256:${'0'.repeat(64)}` }, ORIGIN)
    expect(allows((await denied(new Request(`${ORIGIN}/`))).headers.get('content-security-policy') ?? '')).toEqual(['allow-scripts', 'allow-same-origin', 'allow-forms'])
  })

  it('is on the answers of a component host too, and the answer is otherwise unchanged', async () => {
    const wasm = 'the component'
    const { storage, bundleHash } = await pinned(ORIGIN, { '/c/c.wasm': wasm, '/c/c.p2/c.js': 'export async function instantiate () {}' })
    const hash = (await import('node:crypto')).createHash('sha256').update(wasm).digest('hex')
    const handler = await createHostHandler({ storage, bundleHash, component: { module: 'c/c.wasm', hash } }, ORIGIN)
    const document = await handler(new Request(`${ORIGIN}/.orivon-integration/component.html`))
    expect(document.status).toBe(200)
    expect(document.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(allows(document.headers.get('content-security-policy') ?? '')).toEqual(['allow-scripts', 'allow-same-origin', 'allow-forms'])
    expect(await document.text()).toContain('<title>integration</title>')
  })
})

describe('sealVerdict', () => {
  it.each([
    [`${ORIGIN}/page.js`, ORIGIN, 'allow'],
    [`${ORIGIN}/`, ORIGIN, 'allow'],
    ['data:text/plain,hello', ORIGIN, 'allow'],
    [`blob:${ORIGIN}/6f1c`, ORIGIN, 'allow'],
    [`${HTTP_ORIGIN}/page.js`, HTTP_ORIGIN, 'allow'],
    ['https://granted.example/', ORIGIN, 'cancel'],
    ['http://offer.example/', ORIGIN, 'cancel'],
    ['http://127.0.0.1:41234/', ORIGIN, 'cancel'],
    ['https://offer.example:8443/', ORIGIN, 'cancel'],
    ['wss://offer.example/socket', ORIGIN, 'cancel'],
    ['ws://offer.example/socket', ORIGIN, 'cancel'],
    ['wss://127.0.0.1:41234/socket', HTTP_ORIGIN, 'cancel'],
    ['ftp://offer.example/', ORIGIN, 'cancel'],
    ['file:///etc/passwd', ORIGIN, 'cancel'],
    ['filesystem:https://offer.example/temporary/x', ORIGIN, 'cancel'],
    ['https://127.0.0.1:41234/', HTTP_ORIGIN, 'cancel'],
    ['not a url', ORIGIN, 'cancel'],
    ['', ORIGIN, 'cancel']
  ])('%s as seen by %s: %s', (url, own, verdict) => {
    expect(sealVerdict(url, own)).toBe(verdict)
  })
})

describe('a host of a site that asks for cross-origin isolation', () => {
  it('is served no opener policy beside its sandbox, which the engine would turn into a network error', async () => {
    const storage = memoryStorage()
    const bundleHash = await pinInto(storage, ORIGIN, { '/.well-known/orivon.json': manifestJson({ crossOriginIsolated: true }) })
    const handler = await createHostHandler({ storage, bundleHash }, ORIGIN)
    for (const path of ['/', '/page.js', '/missing']) {
      const response = await handler(new Request(`${ORIGIN}${path}`))
      expect(response.headers.get('content-security-policy'), path).toContain(HOST_SANDBOX)
      expect(response.headers.get('cross-origin-opener-policy'), path).toBeNull()
    }
  })
})
