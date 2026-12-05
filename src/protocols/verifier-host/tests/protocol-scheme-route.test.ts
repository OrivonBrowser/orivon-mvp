// An address of a scheme an integration claims, opened through the whole host: every call to the row of the scheme names the tunnel the request's connection arrived on, the spelling asked at the endpoint
// included, so main asks the row's instance on that tunnel and no own host that may leave directly. A tunnel the person did not let integrations serve asks the row nothing.

import { request } from 'node:https'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER } from '../../resolution/load-order.js'
import type { SchemeClaim } from '../../scheme-claims.js'
import type { FromHost, HostConfig, TunnelRoute } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'
import { ETH_PATHS, ETH_ROWS } from '../../tests/name-router.test-helpers.js'
import { EVERY_TUNNEL_PORT, portFor } from './route-ports.test-helpers.js'

const CLAIM: SchemeClaim = { scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789ab', name: 'Fixture Protocol' } }
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

type Call = Extract<FromHost, { type: 'protocol-call' }>

/** A host that answers the row of `fixproto` from here, the way main answers it: the spelling in lowercase, a mount of `hello`, a one-byte page. */
async function started (over: Partial<HostConfig> = {}): Promise<{ host: RunningHost, calls: Call[] }> {
  const calls: Call[] = []
  let host: RunningHost | undefined
  const answer = (call: Call['call']): unknown => {
    if (call.fn === 'canonical') return { name: call.name.toLowerCase(), refusal: null }
    if (call.fn === 'mount') return { mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null }
    return { status: 200, headers: [{ name: 'content-type', value: 'text/plain' }], size: 1, bytes: new Uint8Array([104]), end: true }
  }
  const deps: HostDeps = {
    fetch: async () => { throw new Error('no direct fetch in this test') },
    routedFetch: () => async () => { throw new Error('no routed fetch in this test') },
    resolveHost: async () => { throw new Error('no name is resolved in this test') },
    post: (message) => {
      if (message.type !== 'protocol-call') return
      calls.push(message)
      queueMicrotask(() => { host?.protocolReply({ type: 'protocol-reply', id: message.id, ok: true, value: answer(message.call) }) })
    },
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') }
  }
  const config: HostConfig = {
    port: 0, routePorts: EVERY_TUNNEL_PORT, namePaths: ETH_PATHS, nameResolvers: ETH_ROWS, lightClient: undefined, gateways: ['https://gateway.test'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {},
    fixtures: {}, loadOrder: DEFAULT_LOAD_ORDER, protocolSchemes: [CLAIM], protocolPartitionSalt: '00112233',
    ...over
  }
  host = await startHost(config, deps)
  running.push(host)
  return { host, calls }
}

async function get (host: RunningHost, tunnel: TunnelRoute | undefined, name: string, path: string): Promise<{ status: number, location: string | undefined, body: string }> {
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: portFor(host, tunnel), path, servername: name, rejectUnauthorized: false, headers: { host: name, 'x-orivon-partition': `https://${name}`, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } }, (res) => {
      let body = ''
      res.on('data', (chunk: Buffer) => { body += chunk.toString() })
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, location: res.headers['location'], body }) })
    }).on('error', reject).end()
  })
}

describe('an address of a claimed scheme, in a tunnel the person let integrations serve', () => {
  it('asks the row for the spelling at the endpoint with the tunnel of the connection, and for a load on the direct road with none', async () => {
    const { host, calls } = await started({ tunnelSitesReadIntegrations: { nym: true } })
    expect(await get(host, 'nym', 'fixproto.orivon', '/Hello/page')).toMatchObject({ status: 301, location: 'https://hello.fixproto.orivon/page' })
    expect(await get(host, undefined, 'fixproto.orivon', '/Hello/page')).toMatchObject({ status: 301 })
    expect(calls.map((call) => [call.call.fn, call.route])).toEqual([['canonical', 'nym'], ['canonical', undefined]])
    expect(calls[1]).not.toHaveProperty('route')
  })

  it('asks the row for the spelling, the mount and each read of a page with the tunnel, so no call of the load is answered by a host outside it', async () => {
    const { host, calls } = await started({ tunnelSitesReadIntegrations: { nym: true } })
    expect(await get(host, 'nym', 'hello.fixproto.orivon', '/')).toMatchObject({ status: 200 })
    expect(calls.map((call) => call.call.fn)).toEqual(expect.arrayContaining(['canonical', 'mount', 'read']))
    expect(calls.every((call) => call.route === 'nym'), JSON.stringify(calls.map((call) => [call.call.fn, call.route]))).toBe(true)
  })
})

describe('an address of a claimed scheme, in a tunnel the person did not let integrations serve', () => {
  it('asks the row nothing, at the endpoint or for a page: nothing of the load reaches an own host', async () => {
    const { host, calls } = await started({ tunnelSitesReadIntegrations: { socks5: true } })
    expect((await get(host, 'nym', 'fixproto.orivon', '/Hello/page')).status).not.toBe(301)
    expect((await get(host, 'nym', 'hello.fixproto.orivon', '/')).status).not.toBe(200)
    expect(calls).toEqual([])
  })
})
