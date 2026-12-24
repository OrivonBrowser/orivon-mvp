import { afterEach, describe, expect, it } from 'vitest'
import { OFFER_DONE, OFFER_FAILED_STATUS, OFFER_FILE, OFFER_INDEX, OFFER_NOT_READY, OFFER_VALUES, failedOf } from '../../../integrations/host-offer-wire.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createHostHandler } from '../host-handler.js'
import { clearHostOffers, hostOfferOf, hostValuesOf, lendHostOffer, lendHostValues } from '../host-offer-hook.js'
import { offerFailed, withOffer, withValues } from '../host-offer.js'
import type { HostOffer, OfferMaker } from '../host-offer.js'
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

  it('has the page\'s storage written to disk before the package takes a yes, and not for a no', async () => {
    for (const ok of [true, false]) {
      const calls: string[] = []
      const handler = withOffer(next, OWN, offerOf(calls), undefined, () => { calls.push('flush') })
      await asked(handler, OFFER_DONE, { method: 'POST', body: JSON.stringify(ok ? { ok, files: [] } : { ok }) })
      expect([calls[0] === 'flush', calls.length], String(ok)).toEqual(ok ? [true, 2] : [false, 1])
    }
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

describe('an offer that is not ready yet', () => {
  /** A maker that answers `answers` in turn, and the last one for ever; `asked` counts its asks. */
  function makerOf (...answers: Array<Awaited<ReturnType<OfferMaker>> | Error>): { make: OfferMaker, asked: () => number } {
    let asked = 0
    return {
      asked: () => asked,
      make: async () => {
        const answer = answers[Math.min(asked, answers.length - 1)]
        asked += 1
        if (answer instanceof Error) throw answer
        return answer
      }
    }
  }

  it('answers the list three ways: the offer (200), not ready (503, a closed word), and none (the bundle, a 404)', async () => {
    const ready = withOffer(next, OWN, offerOf())
    expect(await (await asked(ready, OFFER_INDEX)).json()).toEqual(offerOf().offered)
    const waiting = withOffer(next, OWN, OFFER_NOT_READY, makerOf(OFFER_NOT_READY).make)
    const answer = await asked(waiting, OFFER_INDEX)
    expect(answer.status).toBe(503)
    expect(await answer.json()).toEqual({ state: 'not-ready' })
    expect(answer.headers.get('cache-control')).toBe('no-store')
    const none = withOffer(next, OWN, OFFER_NOT_READY, makerOf(undefined).make)
    expect(await (await asked(none, OFFER_INDEX)).text()).toBe('the bundle')
    const bare = await createHostHandler({ ...(await pinned(OWN)), offer: async () => undefined }, OWN)
    expect((await bare(new Request(`${OWN}${OFFER_INDEX}`))).status).toBe(404)
  })

  it('asks the maker again at each ask of the list, and serves the offer the first time it is ready, with no restart', async () => {
    const calls: string[] = []
    const { make, asked: count } = makerOf(OFFER_NOT_READY, OFFER_NOT_READY, offerOf(calls))
    const handler = withOffer(next, OWN, OFFER_NOT_READY, make)
    expect((await asked(handler, OFFER_INDEX)).status).toBe(503)
    expect((await asked(handler, OFFER_INDEX)).status).toBe(503)
    const ready = await asked(handler, OFFER_INDEX)
    expect(ready.status).toBe(200)
    expect(await ready.json()).toEqual(offerOf().offered)
    expect(count()).toBe(3)
    // Once it is made it is the same offer: the file and the word go to it, and the maker is not asked again.
    expect(await (await asked(handler, `${OFFER_FILE}?path=${encodeURIComponent('a/blocks.db')}`)).text()).toBe('hello')
    expect((await asked(handler, OFFER_INDEX)).status).toBe(200)
    expect(count()).toBe(3)
    expect((await asked(handler, OFFER_DONE, { method: 'POST', body: JSON.stringify({ ok: true, files: [{ path: 'a/blocks.db', size: 5 }] }) })).status).toBe(204)
    expect(calls).toEqual(['read a/blocks.db', 'imported {"ok":true,"files":[{"path":"a/blocks.db","size":5}]}'])
  })

  it('asks the maker once at a time, and answers "failed" for a maker that throws, never "none"', async () => {
    let release: (() => void) | undefined
    let calls = 0
    const slow: OfferMaker = async () => {
      calls += 1
      await new Promise<void>((resolve) => { release = resolve })
      return offerOf()
    }
    const handler = withOffer(next, OWN, OFFER_NOT_READY, slow)
    const together = [asked(handler, OFFER_INDEX), asked(handler, OFFER_INDEX), asked(handler, OFFER_INDEX)]
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    release?.()
    expect((await Promise.all(together)).map((answer) => answer.status)).toEqual([200, 200, 200])
    expect(calls).toBe(1)
    const broken = withOffer(next, OWN, OFFER_NOT_READY, makerOf(new Error('nothing to lend at /home/person/secret')).make)
    const answer = await asked(broken, OFFER_INDEX)
    expect(answer.status).toBe(OFFER_FAILED_STATUS)
    expect(await answer.json()).toEqual({ state: 'failed', why: 'offer-error' })
  })

  it('serves no file and takes no word while it is not ready, and refuses a request that is not the page\'s own fetch', async () => {
    const handler = withOffer(next, OWN, OFFER_NOT_READY, makerOf(OFFER_NOT_READY).make)
    expect((await asked(handler, `${OFFER_FILE}?path=a`)).status).toBe(404)
    expect((await asked(handler, OFFER_DONE, { method: 'POST', body: JSON.stringify({ ok: false }) })).status).toBe(404)
    expect((await asked(handler, OFFER_INDEX, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
    expect((await asked(handler, OFFER_INDEX, { headers: { 'sec-fetch-dest': 'iframe' } })).status).toBe(403)
    expect(await (await asked(handler, '/index.html')).text()).toBe('the bundle')
    expect(await (await handler(new Request(`https://other.example${OFFER_INDEX}`))).text()).toBe('the bundle')
  })

  it('reaches a host that is made while the package is not ready, and the host serves its bundle as before', async () => {
    const { storage, bundleHash } = await pinned(OWN)
    const { make } = makerOf(OFFER_NOT_READY, OFFER_NOT_READY, offerOf())
    const host = await createHostHandler({ storage, bundleHash, offer: make }, OWN)
    expect((await host(new Request(`${OWN}${OFFER_INDEX}`))).status).toBe(503)
    expect(await (await host(new Request(`${OWN}/`))).text()).toBe(INDEX)
    expect((await host(new Request(`${OWN}${OFFER_INDEX}`))).status).toBe(200)
  })
})

describe('an earlier node the package could not carry', () => {
  it('answers the list "failed" (409) with the closed code, never "none" (404) and never an offer', async () => {
    const handler = withOffer(next, OWN, offerFailed('key-not-opened'))
    const answer = await asked(handler, OFFER_INDEX)
    expect(answer.status).toBe(409)
    expect(answer.headers.get('cache-control')).toBe('no-store')
    expect(await answer.json()).toEqual({ state: 'failed', why: 'key-not-opened' })
    expect(failedOf({ state: 'failed', why: 'key-not-opened' })).toBe('key-not-opened')
    // The same answer at every ask of the list: it is not a one-time word.
    expect((await asked(handler, OFFER_INDEX)).status).toBe(409)
  })

  it('serves no file and takes no word, so nothing leaves the earlier node and nothing ends the offer', async () => {
    const handler = withOffer(next, OWN, offerFailed('key-not-opened'))
    expect((await asked(handler, `${OFFER_FILE}?path=a%2Fblocks.db`)).status).toBe(404)
    expect((await asked(handler, OFFER_DONE, { method: 'POST', body: JSON.stringify({ ok: true, files: [] }) })).status).toBe(404)
    expect((await asked(handler, OFFER_INDEX)).status).toBe(409)
    expect((await asked(handler, OFFER_INDEX, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
    expect(await (await asked(handler, '/index.html')).text()).toBe('the bundle')
  })

  it('carries a code only: a word that could hold a path or a secret is made "refused", on the way out and on the way in', async () => {
    expect(offerFailed('/home/person/.config')).toEqual({ failed: 'refused' })
    expect(offerFailed('Key Not Opened')).toEqual({ failed: 'refused' })
    expect(offerFailed('a'.repeat(41))).toEqual({ failed: 'refused' })
    expect(offerFailed('seal-denied')).toEqual({ failed: 'seal-denied' })
    expect(failedOf({ state: 'failed', why: '/etc/passwd' })).toBe('refused')
    expect(failedOf({ state: 'failed' })).toBe('refused')
    expect(failedOf({ state: 'not-ready' })).toBeUndefined()
    expect(failedOf(null)).toBeUndefined()
  })

  it('is answered for a failure a maker gives later, after "not ready", with no restart', async () => {
    const answers = [OFFER_NOT_READY, offerFailed('seal-denied')] as const
    let asks = 0
    const handler = withOffer(next, OWN, OFFER_NOT_READY, async () => answers[Math.min(asks++, 1)])
    expect((await asked(handler, OFFER_INDEX)).status).toBe(503)
    const failed = await asked(handler, OFFER_INDEX)
    expect(failed.status).toBe(409)
    expect(await failed.json()).toEqual({ state: 'failed', why: 'seal-denied' })
  })

  it('reaches a host that is made with one: the host serves its bundle, and its door says "failed"', async () => {
    const { storage, bundleHash } = await pinned(OWN)
    const host = await createHostHandler({ storage, bundleHash, offer: async () => offerFailed('no-key-found') }, OWN)
    expect((await host(new Request(`${OWN}${OFFER_INDEX}`))).status).toBe(409)
    expect(await (await host(new Request(`${OWN}/`))).text()).toBe(INDEX)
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

  it('starts with its bundle when the offer cannot be made, and its door says "failed", never "none"', async () => {
    const { storage, bundleHash } = await pinned(OWN)
    const handler = await createHostHandler({ storage, bundleHash, offer: async () => { throw new Error('nothing to lend') } }, OWN)
    expect(await (await handler(new Request(`${OWN}/`))).text()).toBe(INDEX)
    const door = await handler(new Request(`${OWN}${OFFER_INDEX}`))
    expect(door.status).toBe(409)
    expect(await door.json()).toEqual({ state: 'failed', why: 'offer-error' })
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

describe('the values a package keeps current for its host', () => {
  /** The texts as the package holds them now: the test turns them between asks. */
  function held (initial: Record<string, string>): { read: () => Record<string, string>, set: (next: Record<string, string>) => void } {
    let current = initial
    return { read: () => current, set: (next) => { current = next } }
  }

  it('answers the texts as they stand at each ask, so a text the package changed is read the next time', async () => {
    const values = held({ 'lookup-service': 'on' })
    const handler = withValues(next, OWN, values.read)
    const first = await asked(handler, OFFER_VALUES)
    expect(first.status).toBe(200)
    expect(first.headers.get('cache-control')).toBe('no-store')
    expect(await first.json()).toEqual({ values: { 'lookup-service': 'on' } })
    values.set({ 'lookup-service': 'off' })
    expect(await (await asked(handler, OFFER_VALUES)).json()).toEqual({ values: { 'lookup-service': 'off' } })
  })

  it('is not ended by the page\'s word: the offer is over and the values are still answered', async () => {
    const values = held({ 'lookup-service': 'on' })
    const handler = withValues(withOffer(next, OWN, offerOf()), OWN, values.read)
    expect((await asked(handler, OFFER_DONE, { method: 'POST', body: JSON.stringify({ ok: true, files: [{ path: 'a/blocks.db', size: 5 }] }) })).status).toBe(204)
    // The offer's own paths now fall through to the bundle, which serves nothing there.
    expect(await (await asked(handler, OFFER_INDEX)).text()).toBe('the bundle')
    values.set({ 'lookup-service': 'off' })
    expect(await (await asked(handler, OFFER_VALUES)).json()).toEqual({ values: { 'lookup-service': 'off' } })
  })

  it('is no part of the offer: the list names none of them, and the offer answers nothing at the values\' path', async () => {
    const handler = withOffer(next, OWN, offerOf())
    expect((await asked(handler, OFFER_VALUES)).status).toBe(404)
    expect((await (await asked(withValues(handler, OWN, () => ({ a: 'b' })), OFFER_INDEX)).json())).toEqual(offerOf().offered)
  })

  it('answers the page\'s own fetch alone: another site, a frame and another origin\'s script are refused, and no method but GET is answered', async () => {
    const handler = withValues(next, OWN, () => ({ 'lookup-service': 'on' }))
    for (const headers of [{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { 'sec-fetch-dest': 'iframe' }, { 'sec-fetch-dest': 'document' }, { origin: 'https://evil.example' }]) {
      expect((await asked(handler, OFFER_VALUES, { headers })).status, JSON.stringify(headers)).toBe(403)
    }
    expect((await asked(handler, OFFER_VALUES, { headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'empty' } })).status).toBe(200)
    for (const method of ['POST', 'PUT', 'DELETE']) expect((await asked(handler, OFFER_VALUES, { method, body: '{}' })).status, method).toBe(404)
  })

  it('answers no other origin and no other path, and every request but its own goes to the host as before', async () => {
    const handler = withValues(next, OWN, () => ({ 'lookup-service': 'on' }))
    expect(await (await handler(new Request(`https://other.example${OFFER_VALUES}`))).text()).toBe('the bundle')
    expect(await (await asked(handler, '/index.html')).text()).toBe('the bundle')
    expect(await (await asked(handler, `${OFFER_VALUES}/more`)).text()).toBe('the bundle')
    expect(await (await asked(handler, OFFER_INDEX)).text()).toBe('the bundle')
  })

  it('answers 500 and nothing the reader said when it throws', async () => {
    const handler = withValues(next, OWN, () => { throw new Error('the file at /home/person/settings.json could not be read') })
    const answer = await asked(handler, OFFER_VALUES)
    expect(answer.status).toBe(500)
    expect(await answer.text()).toBe('')
  })

  it('reaches a host that is made with them, whatever became of its offer, and the host serves its bundle as before', async () => {
    const { storage, bundleHash } = await pinned(OWN)
    const values = held({ 'lookup-service': 'on' })
    const only = await createHostHandler({ storage, bundleHash, values: values.read }, OWN)
    expect(await (await only(new Request(`${OWN}${OFFER_VALUES}`))).json()).toEqual({ values: { 'lookup-service': 'on' } })
    expect((await only(new Request(`${OWN}${OFFER_INDEX}`))).status, 'a host with no offer answers its bundle there').toBe(404)
    expect(await (await only(new Request(`${OWN}/`))).text()).toBe(INDEX)
    const both = await createHostHandler({ storage, bundleHash, offer: async () => offerOf(), values: values.read }, OWN)
    expect((await both(new Request(`${OWN}${OFFER_INDEX}`))).status).toBe(200)
    expect((await both(new Request(`${OWN}${OFFER_DONE}`, { method: 'POST', body: JSON.stringify({ ok: false }) }))).status).toBe(204)
    values.set({ 'lookup-service': 'off' })
    expect(await (await both(new Request(`${OWN}${OFFER_VALUES}`))).json()).toEqual({ values: { 'lookup-service': 'off' } })
    const none = await createHostHandler({ storage, bundleHash }, OWN)
    expect((await none(new Request(`${OWN}${OFFER_VALUES}`))).status).toBe(404)
  })

  it('reaches the host of its principal and no other', () => {
    const node = { type: 'network-node', id: 'node', name: 'Node', codes: ['BTC_NET_0_1'], entry: 'node.html' } as const
    const grant = grantFor(node, ORIGIN, { bundleHash: 'b'.repeat(64) })
    const principal = integrationPrincipal(ORIGIN, 'node')!
    const grants = { get: (name: string) => (name === principal ? grant : undefined) }
    const specOf = (): ReturnType<typeof installedHostSpec> => installedHostSpec({ entries: () => seeded(installed(node, 'BTC_NET_0_1')), grants } as unknown as Parameters<typeof installedHostSpec>[0], {} as unknown as LoaderStorage, principal, () => [], true)
    expect(specOf()?.source.values).toBeUndefined()
    const read = (): Record<string, string> => ({})
    lendHostValues(principal, read)
    expect(hostValuesOf(principal)).toBe(read)
    expect(specOf()?.source.values).toBe(read)
    expect(hostValuesOf(integrationPrincipal(ORIGIN, 'other')!)).toBeUndefined()
    clearHostOffers()
    expect(hostValuesOf(principal)).toBeUndefined()
  })
})
