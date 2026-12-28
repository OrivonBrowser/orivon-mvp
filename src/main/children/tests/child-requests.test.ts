// What answers a child's request, by the way of the page that started it: never the default session for a page in a tunnel.

import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'

const SITE = 'https://site.example'

const { made, partitionFetch, defaultFetch, served, reach, own } = vi.hoisted(() => ({
  made: [] as Array<{ options: Record<string, unknown>, headers: Record<string, string>, body: Buffer[] }>,
  partitionFetch: vi.fn(async (_request: Request) => new Response('from the partition')),
  defaultFetch: vi.fn(async (_request: Request) => new Response('from the default session')),
  served: new Set<string>(),
  reach: vi.fn(async (_request: Request) => new Response('a granted third party')),
  own: vi.fn(async (_request: Request) => new Response('the site\'s own file'))
}))
const { defaultSession } = vi.hoisted(() => ({ defaultSession: { name: 'default', fetch: async (request: Request) => await defaultFetch(request) } }))

vi.mock('electron', () => ({
  session: { defaultSession, fromPartition: () => ({ fetch: partitionFetch }) },
  net: {
    request: (options: Record<string, unknown>) => {
      const one = { options, headers: {} as Record<string, string>, body: [] as Buffer[] }
      made.push(one)
      return Object.assign(new EventEmitter(), {
        setHeader: (name: string, value: string) => { one.headers[name.toLowerCase()] = value },
        write: (chunk: Buffer) => { one.body.push(chunk) },
        abort: () => {},
        end () { (this as unknown as EventEmitter).emit('response', Object.assign(Readable.from([Buffer.from('through the front')]), { statusCode: 200, headers: {} })) }
      })
    }
  }
}))
vi.mock('../../../loader/electron/serve.js', () => ({
  isOriginServedFromCacheSync: (origin: string) => served.has(origin),
  reachOnlyHandlerFor: vi.fn(() => reach)
}))
vi.mock('../../../loader/electron/app-partitions.js', () => ({ servingHandlerFor: (origin: string) => served.has(origin) ? own : undefined }))

const { childRequestsFor } = await import('../child-requests.js')
const { reachOnlyHandlerFor } = await import('../../../loader/electron/serve.js')

const granted: Array<{ capability: string, patterns: string[] }> = []
const broker = { app: { grants: async () => granted } } as unknown as Broker
const profile = { name: 'profile' }
const routes = (): Parameters<typeof childRequestsFor>[3] => ({ profileSession: vi.fn(() => profile) as never })

beforeEach(() => {
  made.length = 0
  granted.length = 0
  served.clear()
  for (const mock of [partitionFetch, defaultFetch, reach, own]) mock.mockClear()
})

describe('childRequestsFor', () => {
  it('has a page with no tunnel answered by the default session, as the page itself is, with its cookies', async () => {
    const answer = childRequestsFor(SITE, 'own', broker, routes())
    expect(await (await answer(new Request(`${SITE}/child.js`))).text()).toBe('through the front')
    expect(made[0]?.options).toMatchObject({ session: defaultSession, credentials: 'include' })
  })

  it('hands a redirect back to the child instead of following it, so where it points is asked for on its own', async () => {
    const answer = childRequestsFor(SITE, 'own', broker, routes())
    await answer(new Request(`${SITE}/moved`))
    expect(made[0]?.options).toMatchObject({ redirect: 'manual' })
  })

  it.each(['own', 'nym'] as const)('sends a request for another origin of an unserved site (%s) to the grant check, never to the session with the person\'s cookies', async (way) => {
    const answer = childRequestsFor(SITE, way, broker, routes())
    expect(await (await answer(new Request('https://other.example/api'))).text()).toBe('a granted third party')
    expect(made).toEqual([])
    expect(defaultFetch).not.toHaveBeenCalled()
  })

  it('reaches a host a grant names by the page\'s own way, with no cookies and no redirect followed', async () => {
    granted.push({ capability: 'tcp.connect', patterns: ['api.example:80', 'api.example:443'] }, { capability: 'https.connect', patterns: ['cdn.example:443'] })
    const answer = childRequestsFor(SITE, 'own', broker, routes())
    for (const url of ['http://api.example/a', 'https://api.example/a', 'https://cdn.example/a']) {
      expect(await (await answer(new Request(url))).text()).toBe('through the front')
    }
    expect(made.map((one) => one.options.credentials)).toEqual(['omit', 'omit', 'omit'])
    expect(made[0]?.options).toMatchObject({ session: defaultSession, redirect: 'manual' })
    expect(reach).not.toHaveBeenCalled()
  })

  it('takes a host no grant names, another port, or plain http under an https grant to the grant check', async () => {
    granted.push({ capability: 'tcp.connect', patterns: ['api.example:80'] }, { capability: 'https.connect', patterns: ['cdn.example:443', '*:443'] })
    const answer = childRequestsFor(SITE, 'own', broker, routes())
    for (const url of ['http://api.example:81/', 'http://cdn.example/', 'https://anything.example/']) await answer(new Request(url))
    expect(reach).toHaveBeenCalledTimes(3)
    expect(made).toEqual([])
  })

  it('keeps a request that asks for no cookies without them', async () => {
    const answer = childRequestsFor(SITE, 'own', broker, routes())
    await answer(new Request(`${SITE}/child.js`, { credentials: 'omit' }))
    expect(made[0]?.options).toMatchObject({ credentials: 'omit' })
  })

  it.each(['nym', 'socks5'] as const)('has a page in the %s profile answered in that profile\'s session, signing in to its front, never by the default one', async (way) => {
    const known = routes()
    const answer = childRequestsFor(SITE, way, broker, known)
    const response = await answer(new Request(`${SITE}/send`, { method: 'POST', body: 'abc', headers: { 'x-mine': '1' } }))

    expect(await response.text()).toBe('through the front')
    expect(known.profileSession).toHaveBeenCalledWith(way, SITE)
    expect(made).toHaveLength(1)
    expect(made[0]?.options).toMatchObject({ session: profile, method: 'POST', credentials: 'include' })
    expect(made[0]?.headers['x-mine']).toBe('1')
    expect(Buffer.concat(made[0]?.body ?? []).toString()).toBe('abc')
    expect(defaultFetch).not.toHaveBeenCalled()
  })

  it('signs in to the browser\'s own tunnel for a page that follows the browser onto it', async () => {
    const answer = childRequestsFor(SITE, 'own', broker, routes())
    await answer(new Request(`${SITE}/child.js`))
    expect(made[0]?.options).toMatchObject({ session: defaultSession })
    expect(defaultFetch).not.toHaveBeenCalled()
  })

  it('has a served app answered by its own partition, whose handler gates a third party, never by the default session', async () => {
    served.add(SITE)
    const answer = childRequestsFor(SITE, 'own', broker, routes())
    expect(await (await answer(new Request('https://ungranted.example/steal.js'))).text()).toBe('from the partition')
    expect(defaultFetch).not.toHaveBeenCalled()
  })

  it('has a served website in a tunnel\'s profile answered with its own files, and a third party reached by the page\'s tunnel under its grants', async () => {
    served.add(SITE)
    const answer = childRequestsFor(SITE, 'nym', broker, routes())
    expect(await (await answer(new Request(`${SITE}/child.js`))).text()).toBe('the site\'s own file')
    expect(await (await answer(new Request('https://granted.example/data'))).text()).toBe('a granted third party')
    expect(reachOnlyHandlerFor).toHaveBeenCalledWith(broker, SITE, 'nym')
    expect(partitionFetch).not.toHaveBeenCalled()
  })

  it('answers nothing for a page whose way cannot be told', () => {
    expect(() => childRequestsFor(SITE, 'unknown', broker, routes())).toThrow()
  })
})
