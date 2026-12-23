import { describe, expect, it } from 'vitest'
import type { Datagram } from '../../../contracts/index.js'
import type { WebFetch } from '../../gateways/allowlisted-fetch.js'
import { MAX_QUESTIONS, dnsOverHttpsBind } from '../dns-datagrams.js'

const ENDPOINTS = ['https://one.test/dns-query', 'https://two.test/resolve']
const question = (id: number): Uint8Array => new Uint8Array([id, 7, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 97, 0, 0, 16, 0, 1])
const to = (data: Uint8Array, port = 53): Datagram => ({ data, address: '1.1.1.1', port, family: 'IPv4' })
const bound = async (fetch: WebFetch, timeoutMs = 1_000): Promise<Awaited<ReturnType<ReturnType<typeof dnsOverHttpsBind>>>> => await dnsOverHttpsBind(ENDPOINTS, fetch, timeoutMs)([], new AbortController().signal, 'network')

describe('a node\'s DNS questions behind a proxy', () => {
  it('go as DNS-over-HTTPS in the same bytes, and the answer comes back from the resolver the node asked, under the node\'s own id', async () => {
    const seen: Array<{ url: string, method: string | undefined, type: string | null, body: Uint8Array }> = []
    const socket = await bound(async (url, init) => {
      seen.push({ url, method: init?.method, type: new Headers(init?.headers).get('content-type'), body: init?.body as Uint8Array })
      return new Response(new Uint8Array([0, 0, 0x81, 0x80, 0, 1, 0, 0, 0, 0, 0, 0]))
    })
    expect(await socket.send(to(question(9)))).toEqual({ sent: true })
    const { value } = await socket.readable.getReader().read()
    expect(value).toEqual({ ...to(new Uint8Array([9, 7, 0x81, 0x80, 0, 1, 0, 0, 0, 0, 0, 0])) })
    expect(seen).toEqual([{ url: 'https://one.test/dns-query', method: 'POST', type: 'application/dns-message', body: question(9) }])
  })

  it('go to the next provider, at its own wire address, when one fails', async () => {
    const asked: string[] = []
    const socket = await bound(async (url) => {
      asked.push(url)
      if (url.startsWith('https://one.test')) return new Response('no', { status: 503 })
      return new Response(new Uint8Array(12))
    })
    await socket.send(to(question(1)))
    await socket.readable.getReader().read()
    expect(asked).toEqual(['https://one.test/dns-query', 'https://two.test/dns-query'])
  })

  it('are the only datagrams there are: another port, something that is no question and one too many are refused, and nothing is sent', async () => {
    let asked = 0
    const socket = await bound(async () => { asked += 1; return await new Promise<Response>(() => {}) })
    expect(await socket.send(to(question(1), 4001))).toEqual({ sent: false, code: 'denied' })
    expect(await socket.send(to(new Uint8Array(3)))).toEqual({ sent: false, code: 'invalid' })
    expect(await socket.send(to(new Uint8Array(2_000)))).toEqual({ sent: false, code: 'invalid' })
    expect(asked).toBe(0)
    for (let sent = 0; sent < MAX_QUESTIONS; sent += 1) expect(await socket.send(to(question(sent)))).toEqual({ sent: true })
    expect(await socket.send(to(question(1)))).toEqual({ sent: false, code: 'limit' })
  })

  it('end with the socket: what is still being asked is dropped, and the stream closes', async () => {
    let aborted = false
    const socket = await bound(async (_url, init) => await new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')) }) }))
    await socket.send(to(question(1)))
    await socket.destroy('closed')
    expect(aborted).toBe(true)
    expect(await socket.readable.getReader().read()).toEqual({ done: true, value: undefined })
  })
})
