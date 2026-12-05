// The host reading a .eth name through the Ethereum nodes the person ordered: a node main reaches is asked with `code-call` and answered with
// `code-reply`, the light client in this process; the order changes while the host runs, and a tunnel's websites keep to the light client.

import { request } from 'node:https'
import { afterEach, describe, expect, it } from 'vitest'
import { decodeFunctionData, encodeFunctionResult, hexToBytes, parseAbi, toHex } from 'viem'
import type { Hex } from 'viem'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import type { EthProviderEntry, FromHost, HostConfig, LightClientConfig, TunnelRoute } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, LightClient, RunningHost } from '../service.js'
import { ETH_PATHS, ETH_ROWS } from '../../tests/name-router.test-helpers.js'
import { EVERY_TUNNEL_PORT, portFor } from './route-ports.test-helpers.js'

const GATEWAY = 'https://a.gateway'
const dag = await buildDag({ 'index.html': '<h1>named</h1>' })
const IPFS_CONTENTHASH = toHex(new Uint8Array([0xe3, 0x01, ...dag.root.bytes]))
const CONFIG: LightClientConfig = { executionRpcs: ['https://rpc.example'], consensusRpc: 'https://beacon.example', checkpoint: `0x${'ab'.repeat(32)}` }
const NODE: EthProviderEntry = { kind: 'node', handle: 'n1', name: 'dRPC' }
const HELIOS: EthProviderEntry = { kind: 'helios' }

const universalResolverAbi = parseAbi(['function resolveWithGateways(bytes name, bytes data, string[] gateways) view returns (bytes result, address resolver)'])
const profileAbi = parseAbi([
  'function contenthash(bytes32 node) view returns (bytes)',
  'function text(bytes32 node, string key) view returns (string)',
  'function multicall(bytes[] data) view returns (bytes[] results)'
])
const RESOLVER_ADDRESS = '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63'

/** What the Universal Resolver answers a multicall of the records of a name whose contenthash is the site's. */
function universalAnswer (calldata: Hex): Hex {
  const { args } = decodeFunctionData({ abi: universalResolverAbi, data: calldata })
  const multicall = decodeFunctionData({ abi: profileAbi, data: (args as readonly [Hex, Hex, readonly string[]])[1] })
  if (multicall.functionName !== 'multicall') throw new Error('the records of a name are read in one multicall')
  const items = (multicall.args[0] as readonly Hex[]).map((inner) => decodeFunctionData({ abi: profileAbi, data: inner }).functionName === 'contenthash'
    ? encodeFunctionResult({ abi: profileAbi, functionName: 'contenthash', result: IPFS_CONTENTHASH })
    : encodeFunctionResult({ abi: profileAbi, functionName: 'text', result: '' }))
  return encodeFunctionResult({ abi: universalResolverAbi, functionName: 'resolveWithGateways', result: [encodeFunctionResult({ abi: profileAbi, functionName: 'multicall', result: items }), RESOLVER_ADDRESS] })
}

const lightClient = (): LightClient => ({
  serverReads: { request: async () => { throw new Error('no old history is read in this test') } },
  status: () => ({ state: 'off' }),
  provider: {
    request: async ({ method, params }) => {
      if (method === 'eth_getBlockByNumber') return { number: toHex(7) }
      if (method === 'eth_call') return universalAnswer(((params as [{ data: Hex }])[0]).data)
      throw new Error(`unexpected ${method}`)
    }
  }
})

const running: RunningHost[] = []
const pumps: Array<ReturnType<typeof setInterval>> = []
afterEach(() => {
  for (const host of running.splice(0)) host.server.close()
  for (const pump of pumps.splice(0)) clearInterval(pump)
})

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, routePorts: EVERY_TUNNEL_PORT, namePaths: ETH_PATHS, nameResolvers: ETH_ROWS, lightClient: CONFIG, gateways: [GATEWAY], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, ...overrides }
}

function deps (): HostDeps & { posted: FromHost[], lightClients: number } {
  const posted: FromHost[] = []
  const gw = fakeGateways(dag.blocks)
  const made = {
    posted,
    lightClients: 0,
    fetch: async (url: string, init?: RequestInit) => await gw.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal }),
    resolveHost: async () => ['93.184.216.34'],
    post: (message: FromHost) => { posted.push(message) },
    startLightClient: () => { made.lightClients++; return lightClient() },
    fixturesAllowed: false,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') },
    routedFetch: () => async (url: string, init?: RequestInit) => await gw.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal })
  } satisfies HostDeps & { posted: FromHost[], lightClients: number }
  return made
}

type CodeCall = Extract<FromHost, { type: 'code-call' }>
const codeCalls = (posted: readonly FromHost[]): CodeCall[] => posted.filter((message): message is CodeCall => message.type === 'code-call')

/** Main's side of the nodes: answers every `code-call` the host posts as a node that is not the light client would. `refuse`: answers unavailable instead. */
function answeringNodes (host: RunningHost, posted: readonly FromHost[], refuse = false): void {
  const answered = new Set<number>()
  pumps.push(setInterval(() => {
    for (const call of codeCalls(posted)) {
      if (answered.has(call.id)) continue
      answered.add(call.id)
      if (refuse) { host.codeReply({ type: 'code-reply', id: call.id, ok: false, code: 'unavailable' }); continue }
      if (call.fn === 'getBlock') host.codeReply({ type: 'code-reply', id: call.id, ok: true, value: { number: 100 } })
      else host.codeReply({ type: 'code-reply', id: call.id, ok: true, value: { data: hexToBytes(universalAnswer(toHex((call.args[0] as { data: Uint8Array }).data))) } })
    }
  }, 2))
}

async function get (running: Pick<RunningHost, 'port' | 'routePorts'>, host: string, route?: TunnelRoute): Promise<{ status: number, body: string }> {
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: portFor(running, route), path: '/', servername: host, rejectUnauthorized: false, headers: { host, 'x-orivon-partition': `https://${host}` } }, (res) => {
      let body = ''
      res.on('data', (c: Buffer) => { body += c.toString() })
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body }) })
    }).on('error', reject).end()
  })
}

const provenanceOf = async (host: RunningHost, name = 'named.eth'): Promise<unknown> => await host.answer({ kind: 'provenance', host: name, partition: `https://${name}` })
const answeredBy = (provenance: unknown): unknown => (provenance as { pointers: Array<{ provenance: { answeredBy: unknown } }> }).pointers[0]?.provenance.answeredBy

async function started (overrides: Partial<HostConfig> = {}): Promise<{ host: RunningHost, made: ReturnType<typeof deps> }> {
  const made = deps()
  const host = await startHost(config(overrides), made)
  running.push(host)
  return { host, made }
}

describe('the host reading a .eth name through the nodes the person ordered', () => {
  it('asks the node the person put first, as the handle main gave it, for the load of the name, and says the node answered, unproven', async () => {
    const { host, made } = await started({ ethProviders: [NODE, HELIOS] })
    answeringNodes(host, made.posted)
    expect(await get(host, 'named.eth')).toEqual({ status: 200, body: '<h1>named</h1>' })
    const calls = codeCalls(made.posted)
    expect(calls.length).toBeGreaterThan(1)
    expect(calls.every((call) => call.provider === 'n1' && call.code === 'ETH_NET_0_1_READONLY' && call.onBehalfOf === 'load of named.eth')).toBe(true)
    expect(calls.map((call) => call.fn)).toEqual(['getBlock', 'call'])
    expect(answeredBy(await provenanceOf(host))).toEqual({ id: 'n1', provider: 'dRPC', proven: false })
  })

  it('answers from the light client in this process, asking no node, when it is first', async () => {
    const { host, made } = await started({ ethProviders: [HELIOS, NODE] })
    answeringNodes(host, made.posted)
    expect((await get(host, 'named.eth')).status).toBe(200)
    expect(codeCalls(made.posted)).toEqual([])
    expect(answeredBy(await provenanceOf(host))).toEqual({ id: 'helios', provider: 'Helios', proven: true })
  })

  it('asks the light client when the node first in the order cannot answer', async () => {
    const { host, made } = await started({ ethProviders: [NODE, HELIOS] })
    answeringNodes(host, made.posted, true)
    expect((await get(host, 'named.eth')).status).toBe(200)
    expect(codeCalls(made.posted).length).toBeGreaterThan(0)
    expect(answeredBy(await provenanceOf(host))).toEqual({ id: 'helios', provider: 'Helios', proven: true })
  })

  it('drops what was mounted under the old order when main sends a new one, so the next load is read through the new first node', async () => {
    const { host, made } = await started({ ethProviders: [NODE, HELIOS] })
    answeringNodes(host, made.posted)
    expect((await get(host, 'named.eth')).status).toBe(200)
    expect(answeredBy(await provenanceOf(host))).toMatchObject({ id: 'n1', proven: false })
    host.ethProviders([HELIOS, NODE])
    expect(await provenanceOf(host)).toBeNull()
    expect((await get(host, 'named.eth')).status).toBe(200)
    expect(answeredBy(await provenanceOf(host))).toEqual({ id: 'helios', provider: 'Helios', proven: true })
    host.ethProviders([NODE, HELIOS])
    expect(await provenanceOf(host)).toBeNull()
    expect((await get(host, 'named.eth')).status).toBe(200)
    expect(answeredBy(await provenanceOf(host))).toMatchObject({ id: 'n1', proven: false })
  })

  it('reads through the light client alone before main has said anything, as a host started by an older shell would', async () => {
    const { host, made } = await started()
    expect((await get(host, 'named.eth')).status).toBe(200)
    expect(codeCalls(made.posted)).toEqual([])
    expect(answeredBy(await provenanceOf(host))).toMatchObject({ id: 'helios', proven: true })
  })

  it('reads through the nodes alone, and with no node says why, when the light client does not run', async () => {
    const { host, made } = await started({ lightClient: undefined, lightClientOff: 'the light client is switched off', ethProviders: [NODE] })
    answeringNodes(host, made.posted)
    expect((await get(host, 'named.eth')).status).toBe(200)
    expect(answeredBy(await provenanceOf(host))).toMatchObject({ id: 'n1', proven: false })
    host.ethProviders([])
    const off = await get(host, 'named.eth')
    expect(off.status).toBeGreaterThanOrEqual(500)
    expect(off.body).toContain('the light client is switched off')
  })

  it('reports no wait of its own on a name a node main reaches answers, which main records as the call it is', async () => {
    const { host, made } = await started({ ethProviders: [NODE, HELIOS] })
    answeringNodes(host, made.posted)
    await get(host, 'named.eth')
    expect(made.posted.filter((message) => message.type === 'code-wait')).toEqual([])
    host.ethProviders([HELIOS, NODE])
    await get(host, 'other.eth')
    expect(made.posted.filter((message) => message.type === 'code-wait').map((message) => message.type === 'code-wait' ? message.state : '')).toEqual(['start', 'end'])
  })

  describe('a website in a tunnel\'s profile', () => {
    it('is read by the tunnel\'s own light client alone, whatever nodes the person ordered', async () => {
      const { host, made } = await started({ ethProviders: [NODE, HELIOS] })
      answeringNodes(host, made.posted)
      const tunnelled = await get(host, 'named.eth', 'nym')
      expect(tunnelled.status).toBe(200)
      expect(codeCalls(made.posted)).toEqual([])
      expect(made.lightClients).toBe(2)
    })

    it('shares the order of the rest of the browser when the light client runs outside the tunnel', async () => {
      const { host, made } = await started({ ethProviders: [NODE, HELIOS], ethereumOutside: true })
      answeringNodes(host, made.posted)
      expect((await get(host, 'named.eth', 'nym')).status).toBe(200)
      expect(codeCalls(made.posted).length).toBeGreaterThan(0)
      expect(made.lightClients).toBe(1)
    })
  })

  it('drops a reply to a call that is not open, which a host that is not waiting cannot be confused by', async () => {
    const { host, made } = await started({ ethProviders: [NODE, HELIOS] })
    host.codeReply({ type: 'code-reply', id: 999, ok: true, value: { number: 1 } })
    answeringNodes(host, made.posted)
    expect((await get(host, 'named.eth')).status).toBe(200)
  })
})
