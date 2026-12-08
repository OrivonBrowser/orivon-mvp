// A page's read of Ethereum is answered by no light client of the host: the host starts none, on any route, and a test build's endpoint is the one thing that answers,
// reaching the network as the route of the page's origin does. An offchain lookup a call reverts with is never dialled from this computer.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WebFetch } from '../egress.js'
import type { ClientLane } from '../light-client/light-client.js'
import type { EthRpcReply, FromHost, HostConfig, TunnelRoute } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, LightClient, RunningHost } from '../service.js'
import { ACCOUNT, BALANCE, CONTRACT, GATEWAY_ANSWER, LOOKUP_CALL, ethRpcHandler, startEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.ts'

const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: [], ipnsSequences: {}, ...overrides }
}

interface Clients { readonly started: (ClientLane | undefined)[], readonly asked: Record<string, number>, readonly fetches: Record<string, WebFetch> }

const ANSWERS: Readonly<Record<string, string>> = { direct: '0x1', nym: '0x2', socks5: '0x3' }

/** Each light client started answers a balance of its own route's name, so the answer says who gave it. */
function world (overrides: Partial<HostDeps> = {}): { deps: HostDeps, clients: Clients, posted: FromHost[] } {
  const clients: Clients = { started: [], asked: {}, fetches: {} }
  const posted: FromHost[] = []
  const deps: HostDeps = {
    fetch: async () => { throw new Error('no fetch in this test') },
    resolveHost: async () => ['93.184.216.34'],
    post: (message) => { posted.push(message) },
    startLightClient: (_config, fetch, _report, route): LightClient => {
      const name = route ?? 'direct'
      clients.started.push(route)
      clients.fetches[name] = fetch
      return {
        serverReads: { request: async () => { throw new Error('no old history is read in this test') } },
        provider: { request: async () => { clients.asked[name] = (clients.asked[name] ?? 0) + 1; return ANSWERS[name] } },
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

describe('a read of Ethereum the host answers, with no light client of its own', () => {
  it('answers a read that names a test network unavailable, starting no client: the Ethereum package\'s page reads those', async () => {
    const { deps, clients } = world()
    const host = await startHost(config(), deps)
    running.push(host)
    for (const network of ['sepolia', 'hoodi'] as const) {
      expect(await host.answer({ kind: 'eth-rpc', method: 'eth_getBalance', params: [ACCOUNT, 'latest'], network })).toMatchObject({ ok: false, failure: 'unavailable', reason: `${network} is not a network this browser reads` })
    }
    expect(clients.asked).toEqual({})
    expect(clients.started).toEqual([])
  })

  it('starts no client at the start or at a read, on any route, and says why it answers nothing', async () => {
    const { deps, clients } = world()
    const host = await startHost(config(), deps)
    running.push(host)
    for (const route of [undefined, 'nym', 'socks5', 'integration'] as const) {
      expect(await balance(host, route)).toMatchObject({ ok: false, failure: 'unavailable', reason: expect.stringContaining('no Ethereum light client') })
    }
    expect(clients.started).toEqual([])
    expect(clients.asked).toEqual({})
  })

  it('refuses a read it does not serve, without asking the client', async () => {
    const { deps, clients } = world()
    const host = await startHost(config(), deps)
    running.push(host)
    expect(await host.answer({ kind: 'eth-rpc', method: 'eth_sendTransaction', params: [{ to: ACCOUNT }] })).toMatchObject({ ok: false, failure: 'refused' })
    expect(await host.answer({ kind: 'eth-rpc', method: 'eth_sendRawTransaction', params: ['0x'] })).toMatchObject({ ok: false, failure: 'refused' })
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
    expect(await balance(host)).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(fetch).not.toHaveBeenCalled()
    expect(clients.started).toEqual([])
    expect(clients.asked).toEqual({})
  })
})

describe('an offchain lookup a page\'s call reverts with', () => {
  const FRONT = { port: 1, username: 'user', password: 'secret' }
  const CALL = { kind: 'eth-rpc', method: 'eth_call', params: [{ to: CONTRACT, data: LOOKUP_CALL }, 'latest'] } as const

  /** A light client that would name `https://track.example` as the gateway of every lookup, were one started; the fetches record every place a lookup could have been sent. */
  function lookups (): { deps: HostDeps, clients: Clients, sent: { fetch: string[], routed: string[], pinned: string[], resolved: string[] } } {
    const sent = { fetch: [] as string[], routed: [] as string[], pinned: [] as string[], resolved: [] as string[] }
    const answered = async (): Promise<Response> => new Response(JSON.stringify({ data: GATEWAY_ANSWER }), { headers: { 'content-type': 'application/json' } })
    const { deps, clients } = world({
      fetch: async (url) => { sent.fetch.push(url); return await answered() },
      resolveHost: async (host) => { sent.resolved.push(host); return ['93.184.216.34'] },
      ccipFetch: async (url) => { sent.pinned.push(url); return await answered() },
      routedFetch: () => async (url) => { sent.routed.push(url); return await answered() },
      startLightClient: (_config, _fetch, _report, route) => {
        clients.started.push(route)
        return {
          serverReads: { request: async () => { throw new Error('no old history is read in this test') } },
          provider: {
            request: async ({ method, params }) => {
              const reply = ethRpcHandler({ method, params: (params ?? []) as unknown[] }, 'https://track.example')
              if ('error' in reply) throw Object.assign(new Error(reply.error.message), { code: reply.error.code, data: reply.error.data })
              return reply.result
            }
          },
          status: () => ({ state: 'synced', block: 256, at: 1 })
        }
      }
    })
    return { deps, clients, sent }
  }

  /** The host follows no lookup of a call: it has no client whose call could revert with one, so nothing is dialled by any route, from this computer or through a tunnel. */
  const NOTHING_DIALLED = { fetch: [], routed: [], pinned: [], resolved: [] }

  it('is never dialled for a tunnel-profile website, from this computer or through its tunnel', async () => {
    const { deps, clients, sent } = lookups()
    const host = await startHost(config({ ccipDirect: true }), deps)
    running.push(host)
    expect(await host.answer({ ...CALL, route: 'nym' })).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(sent).toEqual(NOTHING_DIALLED)
    expect(clients.started).toEqual([])
  })

  it('is never dialled while the whole browser is on a tunnel, by the front or any other way', async () => {
    const { deps, clients, sent } = lookups()
    const host = await startHost(config({ front: FRONT }), deps)
    running.push(host)
    expect(await host.answer(CALL)).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(sent).toEqual(NOTHING_DIALLED)
    expect(clients.started).toEqual([])
  })

  it('is never dialled for a direct website, at an address checked or any other', async () => {
    const { deps, clients, sent } = lookups()
    const host = await startHost(config({ ccipDirect: true }), deps)
    running.push(host)
    expect(await host.answer(CALL)).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(sent).toEqual(NOTHING_DIALLED)
    expect(clients.started).toEqual([])
  })
})
