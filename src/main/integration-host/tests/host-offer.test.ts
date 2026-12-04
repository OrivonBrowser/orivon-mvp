import { afterEach, describe, expect, it } from 'vitest'
import { OFFER_DONE, OFFER_FILE, OFFER_INDEX } from '../../../integrations/host-offer-wire.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createHostHandler } from '../host-handler.js'
import { clearHostOffers, hostOfferOf, lendHostOffer } from '../host-offer-hook.js'
import { withOffer } from '../host-offer.js'
import type { HostOffer } from '../host-offer.js'
import { INDEX, pinned } from './pinned-bundle.js'
import { ORIGIN, grantFor, installed, seeded } from '../../integrations/tests/support.js'
import { installedHostSpec } from '../installed-host-spec.js'
import type { LoaderStorage } from '../../../loader/index.js'

const OWN = 'https://offer.example'

const bytes = (text: string): ReadableStream<Uint8Array> => new Response(text).body as ReadableStream<Uint8Array>

function offerOf (calls: string[] = []): HostOffer {
  return {
    offered: { files: [{ path: 'a/blocks.db', size: 5 }], values: { 'key-secret': 'c2VhbGVk' } },
    read: async (path) => { calls.push(`read ${path}`); return path === 'a/blocks.db' ? bytes('hello') : undefined },
    imported: async (said) => { calls.push(`imported ${JSON.stringify(said)}`) }
  }
}

const next = async (): Promise<Response> => new Response('the bundle', { status: 200 })
const asked = (handler: ReturnType<typeof withOffer>, path: string, init?: RequestInit): Promise<Response> => handler(new Request(`${OWN}${path}`, init))

afterEach(() => { clearHostOffers() })

describe('withOffer', () => {
  it('lists what is offered, serves an offered file, and takes the page\'s word once', async () => {
    const calls: string[] = []
    const handler = withOffer(next, OWN, offerOf(calls))
    expect(await (await asked(handler, OFFER_INDEX)).json()).toEqual({ files: [{ path: 'a/blocks.db', size: 5 }], values: { 'key-secret': 'c2VhbGVk' } })
    const file = await asked(handler, `${OFFER_FILE}?path=${encodeURIComponent('a/blocks.db')}`)
    expect(file.status).toBe(200)
    expect(await file.text()).toBe('hello')
    expect(file.headers.get('cache-control')).toBe('no-store')
    const done = await asked(handler, OFFER_DONE, { method: 'POST', body: JSON.stringify({ ok: true, files: [{ path: 'a/blocks.db', size: 5 }] }) })
    expect(done.status).toBe(204)
    expect(calls).toEqual(['read a/blocks.db', 'imported {"ok":true,"files":[{"path":"a/blocks.db","size":5}]}'])
  })

  it('is over after the page\'s word: the paths fall through to the bundle, which serves nothing there', async () => {
    const handler = withOffer(next, OWN, offerOf())
    await asked(handler, OFFER_DONE, { method: 'POST', body: JSON.stringify({ ok: false }) })
    expect(await (await asked(handler, OFFER_INDEX)).text()).toBe('the bundle')
  })

  it('answers a file only if it is in the list, and never a path that climbs', async () => {
    const calls: string[] = []
    const handler = withOffer(next, OWN, offerOf(calls))
    for (const path of ['../keys.db', 'a/../a/blocks.db', 'other', '']) expect((await asked(handler, `${OFFER_FILE}?path=${encodeURIComponent(path)}`)).status, path).toBe(404)
    expect((await asked(handler, OFFER_FILE)).status).toBe(404)
    expect(calls).toEqual([])
  })

  it('refuses a request that says it is not the page\'s own fetch: another site, a frame, another origin\'s script', async () => {
    const handler = withOffer(next, OWN, offerOf())
    for (const headers of [{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { 'sec-fetch-dest': 'iframe' }, { 'sec-fetch-dest': 'document' }, { origin: 'https://evil.example' }]) {
      expect((await asked(handler, OFFER_INDEX, { headers })).status, JSON.stringify(headers)).toBe(403)
    }
    expect((await asked(handler, OFFER_INDEX, { headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'empty' } })).status).toBe(200)
  })

  it('answers no other origin, and no other method or path under it', async () => {
    const handler = withOffer(next, OWN, offerOf())
    expect(await (await handler(new Request(`https://other.example${OFFER_INDEX}`))).text()).toBe('the bundle')
    expect((await asked(handler, OFFER_INDEX, { method: 'POST', body: '{}' })).status).toBe(404)
    expect((await asked(handler, OFFER_DONE)).status).toBe(404)
    expect((await asked(handler, '/.orivon-offer/else')).status).toBe(404)
    expect(await (await asked(handler, '/index.html')).text()).toBe('the bundle')
  })

  it('refuses a word that is not one, and tells the page when the package could not finish', async () => {
    const handler = withOffer(next, OWN, { ...offerOf(), imported: async () => { throw new Error('mismatch') } })
    expect((await asked(handler, OFFER_DONE, { method: 'POST', body: 'not json' })).status).toBe(400)
    expect((await asked(handler, OFFER_DONE, { method: 'POST', body: JSON.stringify({ ok: true, files: [{ path: 1 }] }) })).status).toBe(400)
    expect((await asked(handler, OFFER_DONE, { method: 'POST', body: JSON.stringify({ ok: true, files: [] }) })).status).toBe(500)
  })
})

describe('a host that is lent an offer', () => {
  it('serves it beside its bundle for that start, and serves the bundle as before without one', async () => {
    const { storage, bundleHash } = await pinned(OWN)
    const lent = await createHostHandler({ storage, bundleHash, offer: async () => offerOf() }, OWN)
    expect((await lent(new Request(`${OWN}${OFFER_INDEX}`))).status).toBe(200)
    expect(await (await lent(new Request(`${OWN}/`))).text()).toBe(INDEX)
    const none = await createHostHandler({ storage, bundleHash, offer: async () => undefined }, OWN)
    expect((await none(new Request(`${OWN}${OFFER_INDEX}`))).status).toBe(404)
  })

  it('starts without the offer when it cannot be made', async () => {
    const { storage, bundleHash } = await pinned(OWN)
    const handler = await createHostHandler({ storage, bundleHash, offer: async () => { throw new Error('nothing to lend') } }, OWN)
    expect(await (await handler(new Request(`${OWN}/`))).text()).toBe(INDEX)
  })
})

describe('the offer a package lends', () => {
  const node = { type: 'network-node', id: 'node', name: 'Node', codes: ['BTC_NET_0_1'], entry: 'node.html' } as const
  const principal = integrationPrincipal(ORIGIN, 'node')!
  const specOf = (): ReturnType<typeof installedHostSpec> => {
    const grant = grantFor(node, ORIGIN, { bundleHash: 'b'.repeat(64) })
    const grants = { get: (asked: string) => (asked === principal ? grant : undefined) }
    return installedHostSpec({ entries: () => seeded(installed(node, 'BTC_NET_0_1')), grants } as unknown as Parameters<typeof installedHostSpec>[0], {} as unknown as LoaderStorage, principal, () => [], true)
  }

  it('reaches the host of its principal and no other', () => {
    expect(specOf()?.source.offer).toBeUndefined()
    const make = async (): Promise<undefined> => undefined
    lendHostOffer(principal, make)
    expect(hostOfferOf(principal)).toBe(make)
    expect(specOf()?.source.offer).toBe(make)
    expect(hostOfferOf(integrationPrincipal(ORIGIN, 'other')!)).toBeUndefined()
  })
})
