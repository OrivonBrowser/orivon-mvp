// The reader behind `orivon.fetch`, read from outside: what a read sends, in which session, and what the page is told of the head that came back (`page-fetch-world.test-helpers.ts` is the world).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOADED_UNDER_HEADER, VERIFIER_PAGE_HEADER, FETCH_PARTITION_HEADER, FETCH_SECRET } from '../../../loader/fetch/content-root.js'
import { IPFS_DECLARATION } from '../../../packages/ipfs/integration/declaration.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { errorPageHeaders } from '../../../protocols/verifier-host/serve/error-pages.js'
import { profilePartitionFor } from '../../route/site-partition.js'
import { setSiteRoutes } from '../../route/site-routes.js'
import { claimPackageSchemes } from '../../verifier/tests/package-claims.js'
import { CALLER, CID, page, PUBLIC, redirectTo, rejection, text, world } from './page-fetch-world.test-helpers.js'

vi.mock('../../dev/eth-resolver.js', () => ({ isDevEthName: () => false }))
vi.mock('../../route/outside-dns.js', () => ({ isNameOutsideDns: (host: string) => host.endsWith('.alt') }))

beforeEach(() => {
  setSiteRoutes({ profileFor: () => undefined })
  NAME_ROUTER.setGroups([{ key: '.eth', rows: [{ kind: 'integration', id: 'a', state: 'on' }] }])
})
let release: (() => void) | undefined
afterEach(() => {
  setSiteRoutes(undefined)
  NAME_ROUTER.setGroups([])
  release?.()
  release = undefined
  BUILTIN_ADDRESSES.claimSchemes([])
  vi.useRealTimers()
})

describe('what a read sends', () => {
  it('is one GET for the address a bare domain opens, in the session of its partition, with nothing of the person\'s and no redirect followed by the network', async () => {
    const web = world(() => page('hello', { headers: { 'content-type': 'text/plain', etag: '"a"' } }))
    const result = await web.pageFetch({ input: 'example.com/a?b=1#frag' })
    expect(web.sent).toHaveLength(1)
    const [sent] = web.sent
    expect(sent?.url).toBe('https://example.com/a?b=1')
    expect(sent?.init).toEqual({ method: 'GET', redirect: 'manual', credentials: 'omit', cache: 'no-store', headers: {}, signal: expect.any(AbortSignal) })
    expect(Object.keys(sent?.init ?? {})).not.toContain('bypassCustomProtocolHandlers')
    expect(result.head).toEqual({ status: 200, statusText: '', headers: [['content-type', 'text/plain'], ['etag', '"a"']], url: 'https://example.com/a?b=1', redirected: false, checked: false })
    expect(await text(result.body)).toBe('hello')
  })

  it('carries only the range the page named, and a HEAD read has no body', async () => {
    const web = world(() => page('part', { status: 206 }))
    const ranged = await web.pageFetch({ range: 'bytes=0-3' })
    expect(web.sent[0]?.init.headers).toEqual({ range: 'bytes=0-3' })
    expect(ranged.head.status).toBe(206)
    await text(ranged.body)
    const head = await web.pageFetch({ method: 'HEAD' })
    expect(web.sent[1]?.init.method).toBe('HEAD')
    expect(head.body).toBeNull()
  })

  it('has no body for the statuses that carry none, whatever the network handed over', async () => {
    for (const status of [204, 205, 304]) {
      const web = world(() => new Response(null, { status }))
      const result = await web.pageFetch()
      expect(result.head.status, String(status)).toBe(status)
      expect(result.body, String(status)).toBeNull()
    }
  })

  it('reads the session a tab with the same tunnel choice would run the address in, and in the shared one for a tab with none', async () => {
    const web = world(() => page())
    await web.pageFetch()
    web.choice = 'nym'
    await web.pageFetch()
    expect(web.sent.map((sent) => sent.partition)).toEqual([undefined, profilePartitionFor('nym', 'https://example.com')])
  })

  it('refuses a read for a routed app, which would leave outside its route, before anything is planned or sent', async () => {
    const web = world(() => page())
    web.routed = true
    expect(await rejection(web.pageFetch())).toEqual({ code: 'unavailable' })
    expect(web.sent).toEqual([])
  })

  it('tells the page the text is invalid or unavailable as the planner says, and sends nothing', async () => {
    const web = world(() => page())
    for (const input of ['two words', 'localhost:3000', 'https://user@example.com/', 'https://192.168.1.1/']) expect(await rejection(web.pageFetch({ input })), input).toEqual({ code: 'invalid' })
    expect(await rejection(web.pageFetch({ input: 'fixproto://hello/' })), 'an unclaimed scheme').toEqual({ code: 'unavailable' })
    expect(web.sent).toEqual([])
  })

  it('reads a port beside the scheme\'s own only where a test build allows it, on a name the engine decides', async () => {
    const web = world(() => page())
    expect(await rejection(web.pageFetch({ input: 'https://example.com:8443/' }))).toEqual({ code: 'invalid' })
    web.extraPorts = ['8443']
    web.names['example.com'] = [PUBLIC]
    expect((await web.pageFetch({ input: 'https://example.com:8443/' })).head.status).toBe(200)
  })
})

describe('a name the verifier answers', () => {
  it('is read with no public-read road, and its request names the partition of the caller\'s top page, once, under the run\'s secret', async () => {
    const web = world(() => page('v', { headers: { [LOADED_UNDER_HEADER]: 'checked' } }))
    const result = await web.pageFetch({ input: 'vitalik.eth/x' })
    expect(web.roads).toEqual([])
    expect(web.sent[0]).toMatchObject({ url: 'https://vitalik.eth/x', road: 'front' })
    expect(web.sent[0]?.init.headers).toEqual({ [FETCH_PARTITION_HEADER]: `${FETCH_SECRET} https://top.example` })
    expect(result.head).toMatchObject({ checked: true, url: 'https://vitalik.eth/x' })
  })

  it('files a read under the caller\'s own origin when its top frame is not known, and sends no mark on a name the engine decides or on plain http', async () => {
    const web = world(() => page())
    await web.pageFetch({ input: 'vitalik.eth', topUrl: undefined })
    expect(web.sent[0]?.init.headers).toEqual({ [FETCH_PARTITION_HEADER]: `${FETCH_SECRET} ${CALLER}` })
    await web.pageFetch({ input: 'example.com' })
    expect(web.sent[1]?.init.headers).toEqual({})
    await web.pageFetch({ input: 'http://vitalik.eth/' })
    expect(web.sent[2]?.init.headers).toEqual({})
  })

  it('is not read for a caller with no origin to file it under, a file on this computer, which a person may let hold the grant', async () => {
    const web = world(() => page())
    expect(await rejection(web.pageFetch({ origin: 'file:///home/person/page.html', topUrl: 'file:///home/person/page.html', input: 'vitalik.eth' }))).toEqual({ code: 'unavailable' })
    expect(web.sent).toEqual([])
    expect((await web.pageFetch({ origin: 'file:///home/person/page.html', topUrl: 'file:///home/person/page.html', input: 'example.com' })).head.status).toBe(200)
  })

  it('is checked only when the verifier says so and only under the decision content, and never for a web server', async () => {
    const checked = (): Response => page('x', { headers: { [LOADED_UNDER_HEADER]: 'checked' } })
    const web = world(checked)
    expect((await web.pageFetch({ input: 'vitalik.eth' })).head.checked).toBe(true)
    web.decision = 'address'
    expect((await web.pageFetch({ input: 'vitalik.eth' })).head.checked).toBe(false)
    web.decision = 'content'
    expect((await web.pageFetch({ input: 'example.com' })).head.checked).toBe(false)
  })

  it('answers an ipfs address checked, shown as the page wrote it, though the scheme endpoint redirected it to the name\'s canonical origin', async () => {
    // The IPFS package's rows claim `ipfs`, as in a running browser.
    release = claimPackageSchemes(IPFS_DECLARATION)
    const canonical = `${BUILTIN_ADDRESSES.originFor('ipfs', CID) ?? 'https://missing.ipfs.orivon'}/a`
    const web = world((url) => url.startsWith('https://ipfs.orivon/') ? redirectTo(canonical, 301) : page('bytes', { headers: { [LOADED_UNDER_HEADER]: 'checked' } }))
    const result = await web.pageFetch({ input: `ipfs://${CID}/a` })
    expect(web.sent.map((sent) => sent.url)).toEqual([`https://ipfs.orivon/${CID}/a`, canonical])
    expect(result.head).toMatchObject({ url: `ipfs://${CID}/a`, redirected: false, checked: true })
    expect(await text(result.body)).toBe('bytes')
  })

  it.each(['not-synced', 'unverifiable', 'unavailable', 'unsupported', 'held', 'no-integration', 'opens-only'] as const)('refuses the verifier\'s page of kind %s, and names the kind', async (kind) => {
    const web = world(() => new Response('page', { status: 503, headers: errorPageHeaders(kind) }))
    expect(await rejection(web.pageFetch({ input: 'vitalik.eth' }))).toEqual({ code: 'unavailable', platformCode: kind })
  })

  it('refuses a verifier\'s page sent with a redirect\'s status as the page, and follows nothing: the answer to the link that asks for a source is no hop', async () => {
    const web = world(() => new Response(null, { status: 303, headers: { location: 'https://example.com/', [VERIFIER_PAGE_HEADER]: 'consent' } }))
    expect(await rejection(web.pageFetch({ input: 'vitalik.eth' }))).toEqual({ code: 'unavailable', platformCode: 'consent' })
    expect(web.sent).toHaveLength(1)
  })

  it('answers a path the found content does not hold as a 404 that was checked, and a name with no content as unavailable', async () => {
    const held = world(() => new Response('gone', { status: 404, headers: errorPageHeaders('not-found', { servedRoot: CID, loadedUnder: 'checked' }) }))
    const result = await held.pageFetch({ input: 'vitalik.eth/missing' })
    expect(result.head).toMatchObject({ status: 404, checked: true })
    expect(result.body).toBeNull()
    const empty = world(() => new Response('gone', { status: 404, headers: errorPageHeaders('not-found') }))
    expect(await rejection(empty.pageFetch({ input: 'vitalik.eth/missing' }))).toEqual({ code: 'unavailable', platformCode: 'not-found' })
  })

  it('is invalid when the verifier calls the text not a name, and unavailable when that came after a redirect, which the page did not write', async () => {
    const direct = world(() => new Response('no', { status: 400, headers: errorPageHeaders('invalid-name') }))
    expect(await rejection(direct.pageFetch({ input: 'vitalik.eth' }))).toEqual({ code: 'invalid' })
    const hopped = world((url) => url === 'https://example.com/' ? redirectTo('https://bad.eth/') : new Response('no', { status: 400, headers: { [VERIFIER_PAGE_HEADER]: 'invalid-name' } }))
    expect(await rejection(hopped.pageFetch())).toEqual({ code: 'unavailable' })
  })
})
