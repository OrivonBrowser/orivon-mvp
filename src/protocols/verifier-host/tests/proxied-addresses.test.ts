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

  it('do not wait for a resolver whose questions are dropped', async () => {
    const doh = answering('8.8.8.8')
    expect(await addressesBehindProxy(async () => await new Promise(() => {}), ENDPOINTS, doh.fetch, 10)('gateway.example')).toEqual(['8.8.8.8'])
  })

  it('are none when neither answers', async () => {
    const refusing: WebFetch = async () => { throw new Error('refused') }
    await expect(addressesBehindProxy(async () => await Promise.reject(new Error('no DNS here')), ENDPOINTS, refusing)('gateway.example')).rejects.toThrow()
  })
})
