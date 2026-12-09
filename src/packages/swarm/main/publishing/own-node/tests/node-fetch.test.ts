import { describe, expect, it } from 'vitest'
import { parseNodeAddress } from '../address.js'
import { AnswerTooLarge } from '../../../../publisher/own-node/bounded.js'
import { createConnectLedger } from '../../../../../../main/route/public-read/connection-watch.js'
import { createNodeFetch, NodeRefused } from '../node-fetch.js'
import type { NodeFetch, Roads } from '../node-fetch.js'

const TOKEN = 'tok-9f2c7a1e5b3d'
/** These tests are about the road and the lookup; the judging of an answer by where it connected has its own file. */
const UNJUDGED: Roads['connections'] = { ledger: createConnectLedger(), road: async () => 'unjudged' }

function addressOf (text: string): Parameters<typeof createNodeFetch>[0]['address'] {
  const parsed = parseNodeAddress(text)
  if (!parsed.ok) throw new Error(parsed.words)
  return parsed
}

interface Sent { readonly road: 'local' | 'route', readonly url: string, readonly init: RequestInit }

function roads (answer: () => Response | Promise<Response> = () => new Response('{}'), resolves: string[] = ['93.184.216.34']): { roads: Roads, sent: Sent[], lookups: string[] } {
  const sent: Sent[] = []
  const lookups: string[] = []
  const via = (road: Sent['road']): NodeFetch => async (url, init = {}) => { sent.push({ road, url, init }); return await answer() }
  return {
    sent,
    lookups,
    roads: { local: via('local'), route: via('route'), fence: () => ({ resolveHost: async (name) => { lookups.push(name); return resolves } }), connections: UNJUDGED }
  }
}

const headerOf = (sent: Sent | undefined, name: string): string | null => new Headers(sent?.init.headers).get(name)

describe('the road is chosen by the address', () => {
  it('asks a node on a home network directly, and never by the route', async () => {
    const fake = roads()
    const fetch = createNodeFetch({ address: addressOf('http://192.168.1.20:1633'), roads: fake.roads, token: async () => undefined, deadlineMs: 1000, cancelled: () => {} })
    await fetch('http://192.168.1.20:1633/health')
    expect(fake.sent.map((each) => each.road)).toEqual(['local'])
    expect(fake.lookups).toEqual([])
  })

  it('asks a name by the route, after looking it up, and never directly', async () => {
    const fake = roads()
    const fetch = createNodeFetch({ address: addressOf('https://bee.example.com'), roads: fake.roads, token: async () => undefined, deadlineMs: 1000, cancelled: () => {} })
    await fetch('https://bee.example.com/health')
    expect(fake.sent.map((each) => each.road)).toEqual(['route'])
    expect(fake.lookups).toEqual(['bee.example.com'])
  })

  it('sends nothing to a name that resolves inside', async () => {
    const fake = roads(undefined, ['93.184.216.34', '192.168.1.20'])
    const fetch = createNodeFetch({ address: addressOf('https://bee.example.com'), roads: fake.roads, token: async () => TOKEN, deadlineMs: 1000, cancelled: () => {} })
    await expect(fetch('https://bee.example.com/stamps')).rejects.toMatchObject({ name: 'NodeRefused', kind: 'inside' })
    expect(fake.sent).toEqual([])
  })

  it('looks the name up again once its memory is out, and stops sending when the answer has changed', async () => {
    let clock = 1_000
    let leads = ['93.184.216.34']
    const fake = roads()
    fake.roads = { ...fake.roads, fence: () => ({ resolveHost: async () => leads }) }
    const fetch = createNodeFetch({ address: addressOf('https://bee.example.com'), roads: fake.roads, token: async () => undefined, deadlineMs: 1000, cancelled: () => {}, now: () => clock })
    await fetch('https://bee.example.com/health')
    leads = ['127.0.0.1']
    clock += 10_000
    await fetch('https://bee.example.com/health')
    clock += 25_000
    await expect(fetch('https://bee.example.com/health')).rejects.toBeInstanceOf(NodeRefused)
    expect(fake.sent).toHaveLength(2)
  })
})

describe('the token', () => {
  it('is the Authorization header of a request to the node, and is in no address', async () => {
    const fake = roads()
    const fetch = createNodeFetch({ address: addressOf('http://127.0.0.1:1633'), roads: fake.roads, token: async () => TOKEN, deadlineMs: 1000, cancelled: () => {} })
    await fetch('http://127.0.0.1:1633/stamps')
    expect(headerOf(fake.sent[0], 'authorization')).toBe(`Bearer ${TOKEN}`)
    expect(fake.sent[0]?.url).toBe('http://127.0.0.1:1633/stamps')
    expect(fake.sent.map((each) => each.url).join(' ')).not.toContain(TOKEN)
  })

  it('is not sent when the node has none', async () => {
    const fake = roads()
    const fetch = createNodeFetch({ address: addressOf('http://127.0.0.1:1633'), roads: fake.roads, token: async () => undefined, deadlineMs: 1000, cancelled: () => {} })
    await fetch('http://127.0.0.1:1633/stamps')
    expect(headerOf(fake.sent[0], 'authorization')).toBeNull()
  })

  it('replaces an Authorization header the caller set, so a caller cannot send another credential to the node', async () => {
    const fake = roads()
    const fetch = createNodeFetch({ address: addressOf('http://127.0.0.1:1633'), roads: fake.roads, token: async () => undefined, deadlineMs: 1000, cancelled: () => {} })
    await fetch('http://127.0.0.1:1633/stamps', { headers: { Authorization: 'Bearer another' } })
    expect(headerOf(fake.sent[0], 'authorization')).toBeNull()
  })

  it('goes to no other address: a request for another origin, port, host or scheme is not made, and carries no token', async () => {
    const fake = roads()
    const fetch = createNodeFetch({ address: addressOf('http://127.0.0.1:1633'), roads: fake.roads, token: async () => TOKEN, deadlineMs: 1000, cancelled: () => {} })
    for (const url of ['http://127.0.0.1:1634/stamps', 'http://127.0.0.2:1633/stamps', 'https://127.0.0.1:1633/stamps', 'http://localhost:1633/stamps', 'http://example.com/stamps']) {
      await expect(fetch(url)).rejects.toMatchObject({ kind: 'elsewhere' })
    }
    expect(fake.sent).toEqual([])
    await fetch('http://127.0.0.1:1633/stamps')
    expect(fake.sent).toHaveLength(1)
  })

  it('is taken out of the words of a failure', async () => {
    const fake = roads(() => { throw new Error(`connect refused for Bearer ${TOKEN}`) })
    const fetch = createNodeFetch({ address: addressOf('http://127.0.0.1:1633'), roads: fake.roads, token: async () => TOKEN, deadlineMs: 1000, cancelled: () => {} })
    const failure = await fetch('http://127.0.0.1:1633/stamps').catch((error: unknown) => error as Error)
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).not.toContain(TOKEN)
    expect((failure as Error).message).toContain('••••')
  })
})

describe('what a node answers is bounded', () => {
  it('follows no redirect', async () => {
    const fake = roads()
    const fetch = createNodeFetch({ address: addressOf('http://127.0.0.1:1633'), roads: fake.roads, token: async () => TOKEN, deadlineMs: 1000, cancelled: () => {} })
    await fetch('http://127.0.0.1:1633/stamps')
    expect(fake.sent[0]?.init.redirect).toBe('manual')
  })

  it('refuses an answer that says it is larger than it may be', async () => {
    const fake = roads(() => new Response('x', { headers: { 'content-length': '999999999' } }))
    const fetch = createNodeFetch({ address: addressOf('http://127.0.0.1:1633'), roads: fake.roads, token: async () => undefined, deadlineMs: 1000, cancelled: () => {}, maxAnswerBytes: 1000 })
    await expect(fetch('http://127.0.0.1:1633/stamps')).rejects.toBeInstanceOf(AnswerTooLarge)
  })

  it('ends an answer that goes on past the size while it is read', async () => {
    let pulled = 0
    const long = new ReadableStream<Uint8Array>({ pull (controller) { pulled += 1; if (pulled > 50) controller.close(); else controller.enqueue(new Uint8Array(400)) } })
    const fake = roads(() => new Response(long))
    const fetch = createNodeFetch({ address: addressOf('http://127.0.0.1:1633'), roads: fake.roads, token: async () => undefined, deadlineMs: 1000, cancelled: () => {}, maxAnswerBytes: 1000 })
    const response = await fetch('http://127.0.0.1:1633/stamps')
    await expect(response.text()).rejects.toBeInstanceOf(AnswerTooLarge)
    expect(pulled).toBeLessThan(50)
  })

  it('ends a request that takes longer than its time, whatever the caller said', async () => {
    const fake = roads()
    const fetch = createNodeFetch({ address: addressOf('http://127.0.0.1:1633'), roads: fake.roads, token: async () => undefined, deadlineMs: 15, cancelled: () => {} })
    await fetch('http://127.0.0.1:1633/stamps')
    const signal = fake.sent[0]?.init.signal as AbortSignal
    expect(signal.aborted).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(signal.aborted).toBe(true)
  })

  it('ends a request with the caller\'s signal when that comes sooner', async () => {
    const fake = roads()
    const fetch = createNodeFetch({ address: addressOf('http://127.0.0.1:1633'), roads: fake.roads, token: async () => undefined, deadlineMs: 60_000, cancelled: () => {} })
    const caller = new AbortController()
    await fetch('http://127.0.0.1:1633/stamps', { signal: caller.signal })
    caller.abort()
    expect((fake.sent[0]?.init.signal as AbortSignal).aborted).toBe(true)
  })
})
