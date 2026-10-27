// A page's read of Ethereum leaves by the light client of the route its origin travels: a tunnel-profile website's through
// that tunnel's own client, and every other website's through the shared one.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EthRpcReply, FromHost, HostConfig, LightClientConfig, TunnelRoute } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, LightClient, RunningHost } from '../service.js'
import { ACCOUNT, BALANCE, CONTRACT, GATEWAY_ANSWER, LOOKUP_CALL, ethRpcHandler, startEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.ts'

const LIGHT: LightClientConfig = { executionRpcs: ['https://rpc.example'], consensusRpc: 'https://beacon.example', checkpoint: `0x${'11'.repeat(32)}` }
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, lightClient: LIGHT, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: [], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, ...overrides }
}

interface Clients { readonly started: (TunnelRoute | undefined)[], readonly asked: Record<string, number> }

/** Each light client started answers a balance of its own route's name, so the answer says who gave it. */
function world (overrides: Partial<HostDeps> = {}): { deps: HostDeps, clients: Clients, posted: FromHost[] } {
  const clients: Clients = { started: [], asked: {} }
  const posted: FromHost[] = []
  const deps: HostDeps = {
    fetch: async () => { throw new Error('no fetch in this test') },
    resolveHost: async () => ['93.184.216.34'],
    post: (message) => { posted.push(message) },
    startLightClient: (_config, _fetch, _report, route): LightClient => {
      const name = route ?? 'direct'
      clients.started.push(route)
      return {
        provider: { request: async () => { clients.asked[name] = (clients.asked[name] ?? 0) + 1; return `0x${name === 'nym' ? '2' : name === 'socks5' ? '3' : '1'}` } },
        status: () => ({ state: 'synced', block: 256, at: 1 })
      }
    },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') },
    routedFetch: () => async () => { throw new Error('no routed fetch in this test') },
    ...overrides
  }
  return { deps, clients, posted }
}

const balance = async (host: RunningHost, route?: TunnelRoute): Promise<unknown> => {
  const reply = await host.answer({ kind: 'eth-rpc', method: 'eth_getBalance', params: [ACCOUNT], ...(route === undefined ? {} : { route }) }) as EthRpcReply
  return reply.ok ? reply.result : reply
}

describe('the light client a read goes through', () => {
  it('is the shared one for a direct website, and starts no tunnel client', async () => {
    const { deps, clients } = world()
    const host = await startHost(config(), deps)
    running.push(host)
    expect(await balance(host)).toBe('0x1')
    expect(clients.started).toEqual([undefined])
    expect(clients.asked).toEqual({ direct: 1 })
  })

  it('is the tunnel own client for a tunnel-profile website, started by its first read and the other tunnel\'s left alone', async () => {
    const { deps, clients } = world()
    const host = await startHost(config(), deps)
    running.push(host)
    expect(await balance(host, 'nym')).toBe('0x2')
    expect(await balance(host, 'nym')).toBe('0x2')
    expect(await balance(host, 'socks5')).toBe('0x3')
    expect(clients.asked).toEqual({ nym: 2, socks5: 1 })
    expect(clients.started.filter((route) => route === 'nym')).toHaveLength(1)
  })

  it('is the shared one for a tunnel-profile website while the light client runs outside the tunnel', async () => {
    const { deps, clients } = world()
    const host = await startHost(config({ ethereumOutside: true }), deps)
    running.push(host)
    expect(await balance(host, 'nym')).toBe('0x1')
    expect(clients.asked).toEqual({ direct: 1 })
  })

  it('says why nothing answers when the light client is off, on every route', async () => {
    const { deps } = world()
    const host = await startHost(config({ lightClient: undefined, lightClientOff: 'the Ethereum light client is switched off' }), deps)
    running.push(host)
    const expected = { ok: false, failure: 'unavailable', reason: 'the Ethereum light client is switched off' }
    expect(await balance(host)).toEqual(expected)
    expect(await balance(host, 'socks5')).toEqual(expected)
  })

  it('refuses a read it does not serve, without asking the client', async () => {
    const { deps, clients } = world()
    const host = await startHost(config(), deps)
    running.push(host)
    expect(await host.answer({ kind: 'eth-rpc', method: 'eth_sendRawTransaction', params: ['0x00'] })).toMatchObject({ ok: false, failure: 'refused' })
    expect(clients.asked).toEqual({})
  })
})

describe('the test endpoint', () => {
  function endpoint (log: string[], label: string): HostDeps['fetch'] {
    return async (url, init) => {
      log.push(`${label} ${url}`)
      const body = JSON.parse(String(init?.body)) as { id: number, method: string, params: unknown[] }
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...ethRpcHandler(body) }))
    }
  }

  it('answers in place of the light client, proving nothing, and reaches the network as the route does', async () => {
    const log: string[] = []
    const { deps, clients } = world({ fetch: endpoint(log, 'direct'), routedFetch: (route) => endpoint(log, route) })
    const host = await startHost(config({ fixtureEthRpc: 'http://127.0.0.1:9' }), deps)
    running.push(host)
    expect(await host.answer({ kind: 'eth-rpc', method: 'eth_getBalance', params: [ACCOUNT] })).toEqual({ ok: true, result: BALANCE, answeredBy: { provider: 'fixture', proven: false } })
    expect(await host.answer({ kind: 'eth-rpc', method: 'eth_getBalance', params: [ACCOUNT], route: 'nym' })).toMatchObject({ ok: true, answeredBy: { provider: 'fixture' } })
    expect(log).toEqual(['direct http://127.0.0.1:9', 'nym http://127.0.0.1:9'])
    expect(clients.asked).toEqual({})
  })

  it('follows an offchain lookup to the loopback gateway of its own endpoint', async () => {
    const fixture = await startEthRpcFixture()
    try {
      const { deps } = world({ fetch: globalThis.fetch })
      const host = await startHost(config({ fixtureEthRpc: fixture.url }), deps)
      running.push(host)
      expect(await host.answer({ kind: 'eth-rpc', method: 'eth_call', params: [{ to: CONTRACT, data: LOOKUP_CALL }, 'latest'] })).toMatchObject({ ok: true, result: GATEWAY_ANSWER, answeredBy: { provider: 'fixture' } })
      expect(fixture.gatewayRequests).toHaveLength(1)
    } finally {
      await fixture.close()
    }
  })

  it('refuses an offchain lookup that names an address that is not loopback', async () => {
    const elsewhere = vi.fn(async () => new Response('{}'))
    const { deps } = world({
      fetch: async (url, init) => {
        if (url !== 'http://127.0.0.1:9') return await elsewhere()
        const body = JSON.parse(String(init?.body)) as { id: number, method: string, params: unknown[] }
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...ethRpcHandler(body, 'https://gateway.example') }))
      }
    })
    const host = await startHost(config({ fixtureEthRpc: 'http://127.0.0.1:9' }), deps)
    running.push(host)
    expect(await host.answer({ kind: 'eth-rpc', method: 'eth_call', params: [{ to: CONTRACT, data: LOOKUP_CALL }, 'latest'] })).toMatchObject({ ok: false, failure: 'refused', reason: expect.stringContaining('loopback gateway') })
    expect(elsewhere).not.toHaveBeenCalled()
  })

  it('is ignored in a build that does not allow fixtures', async () => {
    const fetch = vi.fn()
    const { deps, clients } = world({ fixturesAllowed: false, fetch })
    const host = await startHost(config({ fixtureEthRpc: 'http://127.0.0.1:9' }), deps)
    running.push(host)
    expect(await balance(host)).toBe('0x1')
    expect(fetch).not.toHaveBeenCalled()
    expect(clients.asked).toEqual({ direct: 1 })
  })
})
