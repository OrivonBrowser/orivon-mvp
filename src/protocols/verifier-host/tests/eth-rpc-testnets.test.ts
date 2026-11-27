// A page's read of a test network: answered by that network's own light client, started by its first read and by nothing else, only while
// the person has test networks on; with them off it is answered `unavailable` and nothing starts. Mainnet's client is never asked.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WebFetch } from '../egress.js'
import type { CheckpointRenewal, ClientLane } from '../light-client/light-client.js'
import type { LightClientPace } from '../pace.js'
import { TESTNETS_OFF_REASON } from '../protocol.js'
import type { EthNetwork, EthRpcReply, FromHost, HostConfig, LightClientConfig, TunnelRoute } from '../protocol.js'
import { startHost } from '../service.js'
import { testnetSources } from '../testnets.js'
import type { HostDeps, LightClient, RunningHost } from '../service.js'
import { ACCOUNT, BALANCE, ethRpcHandler } from '../../../../test/support/eth-rpc-fixture.ts'

const CHECKPOINT = `0x${'11'.repeat(32)}`
const MAINNET: LightClientConfig = { executionRpcs: ['https://rpc.example'], consensusRpc: 'https://beacon.example', checkpoint: CHECKPOINT }
const SEPOLIA: LightClientConfig = { executionRpcs: ['https://sepolia-rpc.example'], consensusRpc: 'https://sepolia-beacon.example', checkpoint: `0x${'22'.repeat(32)}`, network: 'sepolia' }
const HOODI: LightClientConfig = { executionRpcs: ['https://hoodi-rpc.example'], consensusRpc: 'https://hoodi-beacon.example', checkpoint: `0x${'33'.repeat(32)}`, network: 'hoodi' }
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, lightClient: MAINNET, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: [], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, ...overrides }
}

interface Started { readonly network: NonNullable<LightClientConfig['network']>, readonly route: ClientLane | undefined, readonly config: LightClientConfig, readonly fetch: WebFetch, readonly report: (message: FromHost) => void, readonly pace: LightClientPace | undefined, readonly renewal: CheckpointRenewal | undefined }

/** Each light client started answers a balance that names its network and route, so the answer says who gave it. */
function world (overrides: Partial<HostDeps> = {}): { deps: HostDeps, started: Started[], asked: string[], posted: FromHost[] } {
  const started: Started[] = []
  const asked: string[] = []
  const posted: FromHost[] = []
  const deps: HostDeps = {
    fetch: async () => { throw new Error('no fetch in this test') },
    resolveHost: async () => ['93.184.216.34'],
    // The host also says how many names it keeps findable when it starts: nothing these tests are about.
    post: (message) => { if (message.type !== 'names-kept') posted.push(message) },
    startLightClient: (clientConfig, fetch, report, route, pace, renewal): LightClient => {
      const network = clientConfig.network ?? 'mainnet'
      started.push({ network, route, config: clientConfig, fetch, report, pace, renewal })
      const name = `${network}/${route ?? 'direct'}`
      return {
        serverReads: { request: async () => { throw new Error('no old history is read in this test') } },
        provider: { request: async () => { asked.push(name); return name } },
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
  return { deps, started, asked, posted }
}

const read = async (host: RunningHost, network?: EthNetwork, route?: TunnelRoute): Promise<EthRpcReply> =>
  await host.answer({ kind: 'eth-rpc', method: 'eth_getBalance', params: [ACCOUNT], ...(network === undefined ? {} : { network }), ...(route === undefined ? {} : { route }) }) as EthRpcReply

const ON = { clients: { sepolia: SEPOLIA, hoodi: HOODI } } as const

describe('with test networks off', () => {
  it('answers a read of a test network unavailable, and starts no light client for it', async () => {
    const { deps, started, asked } = world()
    const host = await startHost(config(), deps)
    running.push(host)
    const expected = { ok: false, failure: 'unavailable', reason: TESTNETS_OFF_REASON }
    expect(await read(host, 'sepolia')).toEqual(expected)
    expect(await read(host, 'hoodi')).toEqual(expected)
    expect(await read(host, 'sepolia', 'nym')).toEqual(expected)
    expect(started.map(({ network }) => network), 'only the shared client is up').toEqual(['mainnet'])
    expect(asked).toEqual([])
  })

  it('answers it unavailable even where a test build has an endpoint for mainnet, which is not that network\'s', async () => {
    const fetch = vi.fn()
    const { deps, asked } = world({ fetch })
    const host = await startHost(config({ fixtureEthRpc: 'http://127.0.0.1:9' }), deps)
    running.push(host)
    expect(await read(host, 'sepolia')).toEqual({ ok: false, failure: 'unavailable', reason: TESTNETS_OFF_REASON })
    expect(fetch).not.toHaveBeenCalled()
    expect(asked).toEqual([])
  })

  it('does not sign a transaction for a test network either: nothing was sent', async () => {
    const { deps, started } = world()
    const host = await startHost(config(), deps)
    running.push(host)
    expect(await host.answer({ kind: 'eth-rpc', method: 'eth_sendRawTransaction', params: ['0x02ab'], network: 'sepolia' })).toEqual({ ok: false, failure: 'unavailable', reason: TESTNETS_OFF_REASON })
    expect(started.map(({ network }) => network)).toEqual(['mainnet'])
  })

  it('leaves mainnet as it was, named or not', async () => {
    const { deps, asked } = world()
    const host = await startHost(config(), deps)
    running.push(host)
    expect(await read(host)).toMatchObject({ ok: true, result: 'mainnet/direct', answeredBy: { provider: 'helios' } })
    expect(await read(host, 'mainnet')).toMatchObject({ ok: true, result: 'mainnet/direct' })
    expect(asked).toEqual(['mainnet/direct', 'mainnet/direct'])
  })
})

describe('with test networks on', () => {
  it('starts the light client of a network at its first read, with the servers and checkpoint of that network, and no other', async () => {
    const { deps, started, asked } = world()
    const host = await startHost(config({ ethTestnets: ON }), deps)
    running.push(host)
    expect(started.map(({ network }) => network), 'only the shared client is up at the start').toEqual(['mainnet'])
    expect(await read(host, 'sepolia')).toEqual({ ok: true, result: 'sepolia/direct', answeredBy: { provider: 'helios', proven: true, network: 'sepolia' } })
    expect(await read(host, 'sepolia')).toMatchObject({ ok: true })
    expect(started.map(({ network }) => network)).toEqual(['mainnet', 'sepolia'])
    expect(started[1]?.config).toBe(SEPOLIA)
    expect(await read(host, 'hoodi')).toMatchObject({ ok: true, result: 'hoodi/direct', answeredBy: { network: 'hoodi' } })
    expect(started.map(({ network }) => network)).toEqual(['mainnet', 'sepolia', 'hoodi'])
    expect(asked).toEqual(['sepolia/direct', 'sepolia/direct', 'hoodi/direct'])
  })

  it('lets a test network\'s client ask main for a checkpoint each time it starts, and gives the shared client no way to', async () => {
    const root = `0x${'44'.repeat(32)}`
    const { deps, started, posted } = world()
    const host = await startHost(config({ ethTestnets: ON }), deps)
    running.push(host)
    await read(host, 'sepolia')
    await read(host, 'hoodi')
    expect(started[0]?.renewal, 'the shared client keeps the checkpoint it was started with').toBeUndefined()

    const first = started[1]?.renewal?.()
    expect(posted).toEqual([{ type: 'checkpoint-wanted', id: 1, network: 'sepolia' }])
    host.checkpointGiven({ type: 'checkpoint-given', id: 1, root })
    expect(await first).toBe(root)

    const again = started[1]?.renewal?.()
    const other = started[2]?.renewal?.()
    expect(posted.slice(1)).toEqual([{ type: 'checkpoint-wanted', id: 2, network: 'sepolia' }, { type: 'checkpoint-wanted', id: 3, network: 'hoodi' }])
    host.checkpointGiven({ type: 'checkpoint-given', id: 3, root })
    host.checkpointGiven({ type: 'checkpoint-given', id: 2 })
    expect(await other, 'an answer is for the question it names').toBe(root)
    expect(await again, 'main had none to give').toBeUndefined()
  })

  it('tries a failed test network client again within half a minute, which the shared client does not', async () => {
    const { deps, started } = world()
    const host = await startHost(config({ ethTestnets: ON }), deps)
    running.push(host)
    await read(host, 'hoodi')
    expect(started[0]?.pace?.maxRetryMs).toBeUndefined()
    expect(started[1]?.pace?.maxRetryMs).toBe(30_000)
  })

  it('answers a mainnet read from the shared client, leaving the test networks asleep', async () => {
    const { deps, started } = world()
    const host = await startHost(config({ ethTestnets: ON }), deps)
    running.push(host)
    expect(await read(host)).toMatchObject({ ok: true, result: 'mainnet/direct' })
    expect(started.map(({ network }) => network)).toEqual(['mainnet'])
  })

  it('reports nothing of a test network\'s light client to the shell: its status and checkpoints are not mainnet\'s', async () => {
    const { deps, started, posted } = world()
    const host = await startHost(config({ ethTestnets: ON }), deps)
    running.push(host)
    await read(host, 'sepolia')
    started[1]?.report({ type: 'checkpoint', root: SEPOLIA.checkpoint, timestamp: 1 })
    started[1]?.report({ type: 'status', status: { state: 'synced', block: 1, at: 1 } })
    expect(posted).toEqual([])
  })

  it('gives the client the servers of its network alone: a request to mainnet\'s servers, or to any other, is refused', async () => {
    const reached = vi.fn(async () => new Response('{}'))
    const { deps, started } = world({ fetch: reached })
    const host = await startHost(config({ ethTestnets: ON }), deps)
    running.push(host)
    await read(host, 'sepolia')
    const { fetch } = started[1] as Started
    await fetch('https://sepolia-rpc.example/', { method: 'POST', body: '{}' })
    await fetch('https://sepolia-beacon.example/eth/v1/beacon/headers')
    expect(reached).toHaveBeenCalledTimes(2)
    await expect(fetch('https://rpc.example/', { method: 'POST', body: '{}' })).rejects.toThrow()
    await expect(fetch('https://hoodi-rpc.example/', { method: 'POST', body: '{}' })).rejects.toThrow()
    expect(reached).toHaveBeenCalledTimes(2)
  })

  it('reads a tunnel-profile website\'s test network through a client of that tunnel, on the tunnel\'s own fetch', async () => {
    const routed = vi.fn(async () => new Response('{}'))
    const { deps, started, asked } = world({ routedFetch: () => routed })
    const host = await startHost(config({ ethTestnets: ON }), deps)
    running.push(host)
    expect(await read(host, 'sepolia', 'nym')).toMatchObject({ ok: true, result: 'sepolia/nym', answeredBy: { network: 'sepolia' } })
    expect(await read(host, 'sepolia', 'socks5')).toMatchObject({ result: 'sepolia/socks5' })
    expect(await read(host, 'sepolia', 'nym')).toMatchObject({ result: 'sepolia/nym' })
    expect(started.map(({ network, route }) => `${network}/${route ?? 'direct'}`)).toEqual(['mainnet/direct', 'sepolia/nym', 'sepolia/socks5'])
    expect(started.map(({ renewal }) => renewal), 'a tunnel\'s client keeps its config\'s checkpoint: the ask carries no route').toEqual([undefined, undefined, undefined])
    await started[1]?.fetch('https://sepolia-rpc.example/', { method: 'POST', body: '{}' })
    expect(routed).toHaveBeenCalledTimes(1)
    expect(asked).toEqual(['sepolia/nym', 'sepolia/socks5', 'sepolia/nym'])
  })

  it('says why a network has no light client, and answers the others', async () => {
    const { deps, started } = world()
    const host = await startHost(config({ ethTestnets: { clients: { sepolia: SEPOLIA }, off: { hoodi: 'the hoodi checkpoint is too old' } } }), deps)
    running.push(host)
    expect(await read(host, 'hoodi')).toEqual({ ok: false, failure: 'unavailable', reason: 'the hoodi checkpoint is too old' })
    expect(await read(host, 'sepolia')).toMatchObject({ ok: true, result: 'sepolia/direct' })
    expect(started.map(({ network }) => network)).toEqual(['mainnet', 'sepolia'])
  })

  it('says why nothing answers when the light client is switched off, though test networks are on', async () => {
    const { deps } = world()
    const host = await startHost(config({ lightClient: undefined, lightClientOff: 'Helios, the Ethereum light client, is switched off', ethTestnets: { clients: {}, off: { sepolia: 'Helios, the Ethereum light client, is switched off', hoodi: 'Helios, the Ethereum light client, is switched off' } } }), deps)
    running.push(host)
    expect(await read(host, 'sepolia')).toEqual({ ok: false, failure: 'unavailable', reason: 'Helios, the Ethereum light client, is switched off' })
  })

  it('refuses a read the host never serves, and a network it does not know, without asking a client', async () => {
    const { deps, asked } = world()
    const host = await startHost(config({ ethTestnets: ON }), deps)
    running.push(host)
    expect(await host.answer({ kind: 'eth-rpc', method: 'eth_sendTransaction', params: [{ to: ACCOUNT }], network: 'sepolia' })).toMatchObject({ ok: false, failure: 'refused' })
    expect(await host.answer({ kind: 'eth-rpc', method: 'eth_getBalance', params: [ACCOUNT], network: 'goerli' as EthNetwork })).toMatchObject({ ok: false, failure: 'refused', reason: expect.stringContaining('goerli') })
    expect(asked).toEqual([])
  })

  it('sends a signed transaction of a test network through that network\'s client, once', async () => {
    const { deps, asked } = world()
    const host = await startHost(config({ ethTestnets: ON }), deps)
    running.push(host)
    expect(await host.answer({ kind: 'eth-rpc', method: 'eth_sendRawTransaction', params: ['0x02ab'], network: 'hoodi' })).toMatchObject({ ok: true, result: 'hoodi/direct', answeredBy: { network: 'hoodi' } })
    expect(asked).toEqual(['hoodi/direct'])
  })
})

describe('a call of a test network that needs an offchain lookup', () => {
  it('has the gateway it names judged by the lookup the name relay gives, never by the host\'s own, which a proxy would not have used', async () => {
    const own = vi.fn(async () => ['10.0.0.1'])
    const relayed = vi.fn(async () => ['93.184.216.34'])
    const fetch = vi.fn(async () => new Response(JSON.stringify({ data: '0x01' }), { headers: { 'content-type': 'application/json' } }))
    const { deps } = world({ fetch, resolveHost: own, resolveForCheck: relayed })
    const source = testnetSources(config({ ethTestnets: ON }), deps, { ask: async () => undefined, reply: () => {} })('sepolia', undefined)
    const answer = await source.ccipRequest({ sender: ACCOUNT as `0x${string}`, data: '0x', urls: ['https://gateway.example/{sender}/{data}'] }, new AbortController().signal)
    expect(answer).toBe('0x01')
    expect(relayed).toHaveBeenCalledWith('gateway.example')
    expect(own).not.toHaveBeenCalled()
  })
})

describe('the test endpoint of a network', () => {
  function endpoint (log: string[], label: string): HostDeps['fetch'] {
    return async (url, init) => {
      log.push(`${label} ${url}`)
      const body = JSON.parse(String(init?.body)) as { id: number, method: string, params: unknown[] }
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...ethRpcHandler(body) }))
    }
  }

  it('answers that network\'s reads in place of its light client, proving nothing, only while test networks are on', async () => {
    const log: string[] = []
    const { deps, started } = world({ fetch: endpoint(log, 'direct'), routedFetch: (route) => endpoint(log, route) })
    const on = await startHost(config({ ethTestnets: { ...ON, fixtureRpcs: { sepolia: 'http://127.0.0.1:9' } } }), deps)
    running.push(on)
    expect(await read(on, 'sepolia')).toEqual({ ok: true, result: BALANCE, answeredBy: { provider: 'fixture', proven: false, network: 'sepolia' } })
    expect(await read(on, 'sepolia', 'nym')).toMatchObject({ ok: true, answeredBy: { provider: 'fixture', network: 'sepolia' } })
    expect(log).toEqual(['direct http://127.0.0.1:9', 'nym http://127.0.0.1:9'])
    expect(await read(on, 'hoodi'), 'a network with no endpoint of its own goes to its light client').toMatchObject({ ok: true, result: 'hoodi/direct' })
    expect(started.map(({ network }) => network)).toEqual(['mainnet', 'hoodi'])

    const off = await startHost(config({ fixtureEthRpc: 'http://127.0.0.1:9' }), deps)
    running.push(off)
    expect(await read(off, 'sepolia')).toEqual({ ok: false, failure: 'unavailable', reason: TESTNETS_OFF_REASON })
  })

  it('is ignored in a build that does not allow fixtures', async () => {
    const fetch = vi.fn()
    const { deps, asked } = world({ fixturesAllowed: false, fetch })
    const host = await startHost(config({ ethTestnets: { ...ON, fixtureRpcs: { sepolia: 'http://127.0.0.1:9' } } }), deps)
    running.push(host)
    expect(await read(host, 'sepolia')).toMatchObject({ ok: true, result: 'sepolia/direct', answeredBy: { provider: 'helios' } })
    expect(fetch).not.toHaveBeenCalled()
    expect(asked).toEqual(['sepolia/direct'])
  })
})
