import { describe, expect, it } from 'vitest'
import { memoryStorage, utf8 } from '../../../loader/tests/test-helpers.js'
import { createHostHandler, sealVerdict } from '../host-handler.js'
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
