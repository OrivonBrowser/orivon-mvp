import { describe, expect, it } from 'vitest'
import { guardedFetch } from '../guarded-fetch.js'
import type { Fetch } from '../guarded-fetch.js'
import { HostedRefused } from '../../../route/hosted-road.js'

const seen = (): { base: Fetch, calls: Array<{ url: string, init: RequestInit | undefined }> } => {
  const calls: Array<{ url: string, init: RequestInit | undefined }> = []
  return { calls, base: async (url, init) => { calls.push({ url, init }); return await Promise.resolve(new Response('{}', { status: 200 })) } }
}

describe('the fetch a model request leaves by', () => {
  it('holds a request to the origin of its connection, and refuses any other', async () => {
    const { base, calls } = seen()
    const guard = guardedFetch(base, 'https://api.example.test/v1')
    await guard.fetch('https://api.example.test/v1/models')
    await expect(guard.fetch('https://other.example.test/v1/models')).rejects.toThrow('only made to the address of its connection')
    await expect(guard.fetch('http://api.example.test/v1/models')).rejects.toThrow('only made to the address of its connection')
    expect(calls).toHaveLength(1)
    expect(guard.count()).toBe(1)
  })

  it('never follows a redirect', async () => {
    const guard = guardedFetch(async () => await Promise.resolve(new Response(null, { status: 302, headers: { location: 'https://evil.example.test/' } })), 'https://api.example.test/v1')
    await expect(guard.fetch('https://api.example.test/v1/models')).rejects.toThrow('does not follow a redirect')
    const { base, calls } = seen()
    await guardedFetch(base, 'https://api.example.test/v1').fetch('https://api.example.test/v1/models')
    expect(calls[0]?.init?.redirect).toBe('error')
  })

  it('takes the headers that say what computer and runtime a client library runs on out of the request, and keeps the others', async () => {
    const { base, calls } = seen()
    const guard = guardedFetch(base, 'https://api.example.test/v1')
    const sent = new Headers({ Authorization: 'Bearer k', 'User-Agent': 'Orivon', 'X-Stainless-OS': 'Linux', 'x-stainless-arch': 'x64', 'X-Stainless-Runtime-Version': 'v24.0.0', 'content-type': 'application/json' })
    await guard.fetch('https://api.example.test/v1/chat/completions', { method: 'POST', headers: sent, body: '{}' })
    await guard.fetch('https://api.example.test/v1/chat/completions', { method: 'POST', headers: { 'X-Stainless-Lang': 'js', Accept: 'text/event-stream' } })
    await guard.fetch('https://api.example.test/v1/models')
    expect(calls[0]?.init?.headers).toEqual({ authorization: 'Bearer k', 'user-agent': 'Orivon', 'content-type': 'application/json' })
    expect(calls[1]?.init?.headers).toEqual({ accept: 'text/event-stream' })
    expect(calls[2]?.init?.headers).toEqual({})
  })

  it('keeps what the wire showed of a request that failed, and nothing after one that worked', async () => {
    let status = 401
    const guard = guardedFetch(async () => await Promise.resolve(new Response('{"error":"bad key"}', { status })), 'https://api.example.test/v1')
    await guard.fetch('https://api.example.test/v1/models')
    expect(guard.evidence()).toEqual({ status: 401, body: '{"error":"bad key"}' })
    status = 200
    await guard.fetch('https://api.example.test/v1/models')
    expect(guard.evidence()).toBeUndefined()
  })

  it('refuses a request made as a Request object', async () => {
    const guard = guardedFetch(seen().base, 'https://api.example.test/v1')
    await expect(guard.fetch(new Request('https://api.example.test/v1/models'))).rejects.toThrow('an address and options')
  })

  it('marks the evidence of a request the road refused for where its server is, and throws what the road threw', async () => {
    for (const reason of ['inside', 'connected-inside', 'unobserved', 'proxy'] as const) {
      const refusal = new HostedRefused(reason)
      const guard = guardedFetch(async () => await Promise.reject(refusal), 'https://api.example.test/v1')
      await expect(guard.fetch('https://api.example.test/v1/models'), reason).rejects.toBe(refusal)
      expect(guard.evidence(), reason).toEqual({ network: refusal.message, local: true })
    }
  })

  it('does not call a name that could not be looked up a server that is local', async () => {
    const refusal = new HostedRefused('unresolved')
    const guard = guardedFetch(async () => await Promise.reject(refusal), 'https://api.example.test/v1')
    await expect(guard.fetch('https://api.example.test/v1/models')).rejects.toBe(refusal)
    expect(guard.evidence()).toEqual({ network: refusal.message })
  })
})
