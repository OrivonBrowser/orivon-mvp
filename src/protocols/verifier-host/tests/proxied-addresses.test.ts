import { describe, expect, it } from 'vitest'
import type { WebFetch } from '../../gateways/allowlisted-fetch.js'
import { addressesBehindProxy } from '../proxied-addresses.js'

const ENDPOINTS = ['https://doh.test/dns-query']
const answering = (...addresses: string[]): { fetch: WebFetch, asked: string[] } => {
  const asked: string[] = []
  return { asked, fetch: async (url) => { asked.push(url); return new Response(JSON.stringify({ Status: 0, Answer: url.includes('type=AAAA') ? [] : addresses.map((data) => ({ type: 1, data, TTL: 60 })) })) } }
}

describe('the addresses a CCIP-Read host is judged by behind a proxy', () => {
  it('are this computer\'s own when its resolver has some, and nobody else is asked', async () => {
    const doh = answering('8.8.8.8')
    expect(await addressesBehindProxy(async () => ['10.1.2.3'], ENDPOINTS, doh.fetch)('gateway.corp')).toEqual(['10.1.2.3'])
    expect(doh.asked).toEqual([])
  })

  it('are what DNS-over-HTTPS says when this computer\'s resolver fails or knows none, a private one included', async () => {
    const doh = answering('8.8.8.8', '192.168.0.1')
    expect(await addressesBehindProxy(async () => await Promise.reject(new Error('no DNS here')), ENDPOINTS, doh.fetch)('gateway.example')).toEqual(['8.8.8.8', '192.168.0.1'])
    expect(await addressesBehindProxy(async () => [], ENDPOINTS, doh.fetch)('gateway.example')).toEqual(['8.8.8.8', '192.168.0.1'])
  })

  it('do not wait long for a resolver whose questions are dropped', async () => {
    const doh = answering('8.8.8.8')
    expect(await addressesBehindProxy(async () => await new Promise(() => {}), ENDPOINTS, doh.fetch, { alone: 5, limit: 20 })('gateway.example')).toEqual(['8.8.8.8'])
  })

  it('are this computer\'s own when it answers late, whatever DNS-over-HTTPS said before it: a private one still refuses the host', async () => {
    const doh = answering('8.8.8.8')
    const slow = async (): Promise<string[]> => await new Promise((resolve) => { setTimeout(() => { resolve(['10.1.2.3']) }, 60) })
    expect(await addressesBehindProxy(slow, ENDPOINTS, doh.fetch, { alone: 5, limit: 5_000 })('gateway.corp')).toEqual(['10.1.2.3'])
    expect(doh.asked.length).toBeGreaterThan(0)
  })

  it('are none when one family was not answered for', async () => {
    const half: WebFetch = async (url) => url.includes('type=AAAA') ? new Response('no', { status: 503 }) : new Response(JSON.stringify({ Status: 0, Answer: [{ type: 1, data: '8.8.8.8', TTL: 60 }] }))
    await expect(addressesBehindProxy(async () => [], ENDPOINTS, half)('gateway.example')).rejects.toThrow('half')
  })

  it('are none when neither answers', async () => {
    const refusing: WebFetch = async () => { throw new Error('refused') }
    await expect(addressesBehindProxy(async () => await Promise.reject(new Error('no DNS here')), ENDPOINTS, refusing)('gateway.example')).rejects.toThrow()
  })
})
