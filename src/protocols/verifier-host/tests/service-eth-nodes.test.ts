// The host reading a .eth name through the row of its group that main listed: the row is asked with `code-call` and answered with `code-reply`, the proof is the reply's own, the
// order main sends while the host runs drops what was mounted under the old one, and a website in a tunnel's profile has its name asked on its tunnel's route. Which Ethereum node answers the row is main's and the package's: `ens/integration/tests/resolver-node.test.ts` and `use-nodes.test.ts` hold the order
// of the person's nodes, the first node's answer unproven and the next node's when the first cannot answer; `main/verifier/tests/ethereum-nodes.test.ts` holds the list main sends.

import { request } from 'node:https'
import { afterEach, describe, expect, it } from 'vitest'
import { toHex } from 'viem'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import type { EthProviderEntry, FromHost, HostConfig, NameResolverEntry, TunnelRoute } from '../protocol.js'
import { ETH_READONLY_CODE, NAMES_RESOLVE_FN } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, LightClient, RunningHost } from '../service.js'
import { ETH_PATHS, ETH_ROWS } from '../../tests/name-router.test-helpers.js'
import { ipfsOrder, ipfsWorld } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import type { IpfsWorld } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import { EVERY_TUNNEL_PORT, portFor } from './route-ports.test-helpers.js'

const GATEWAY = 'https://a.gateway'
const dag = await buildDag({ 'index.html': '<h1>named</h1>' })
const IPFS_CONTENTHASH = toHex(new Uint8Array([0xe3, 0x01, ...dag.root.bytes]))
const NODE: EthProviderEntry = { kind: 'node', handle: 'n1', name: 'dRPC' }
const HELIOS: EthProviderEntry = { kind: 'helios' }
/** The row `.eth` has once the ENS package is installed: it opens no connection of its own. */
const ENS_ROW: NameResolverEntry = { ...ETH_ROWS[0] }

const running: RunningHost[] = []
const pumps: Array<ReturnType<typeof setInterval>> = []
afterEach(() => {
  for (const host of running.splice(0)) host.server.close()
  for (const pump of pumps.splice(0)) clearInterval(pump)
})

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, routePorts: EVERY_TUNNEL_PORT, namePaths: ETH_PATHS, nameResolvers: [ENS_ROW], lightClient: undefined, gateways: [GATEWAY], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, tunnelSitesReadIntegrations: { nym: true, socks5: true, integration: true }, ...overrides }
}

function deps (reader: IpfsWorld): HostDeps & { posted: FromHost[], lightClients: number } {
  const posted: FromHost[] = []
  const gw = fakeGateways(dag.blocks)
  const made = {
    posted,
    lightClients: 0,
    fetch: async (url: string, init?: RequestInit) => await gw.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal }),
    resolveHost: async () => ['93.184.216.34'],
    post: reader.post((message: FromHost) => { posted.push(message) }),
    startLightClient: (): LightClient => { made.lightClients++; throw new Error('the host runs no light client of its own for a name') },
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

/** What the row answers for a name whose contenthash is the site's: `proof` is the provenance it states of its own answer. */
const answerOf = (proof?: { proven: boolean, block?: number }): unknown => ({ ownerDefault: null, records: [{ type: 'contentHash', value: IPFS_CONTENTHASH }], ...(proof === undefined ? {} : { provenance: proof }) })

/** Main's side of the row: answers every `code-call` the host posts with `reply`, or with a failure code when `reply` is a string. */
function answering (host: RunningHost, posted: readonly FromHost[], reply: unknown = answerOf()): void {
  const answered = new Set<number>()
  pumps.push(setInterval(() => {
    for (const call of codeCalls(posted)) {
      if (answered.has(call.id)) continue
      answered.add(call.id)
      if (typeof reply === 'string') host.codeReply({ type: 'code-reply', id: call.id, ok: false, code: reply as 'unavailable' })
      else host.codeReply({ type: 'code-reply', id: call.id, ok: true, value: reply })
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
const proofOfPointer = (provenance: unknown): unknown => (provenance as { pointers: Array<{ provenance: unknown }> }).pointers[0]?.provenance

async function started (overrides: Partial<HostConfig> = {}, reply?: unknown): Promise<{ host: RunningHost, made: ReturnType<typeof deps> }> {
  const reader = ipfsWorld({ fetch: fakeGateways(dag.blocks).fetch, gateways: [GATEWAY], nameServices: [] }, ipfsOrder('off', 'on'))
  const made = deps(reader)
  const host = await startHost({ ...config(overrides), ...reader.config }, made)
  reader.attach(host)
  running.push(host)
  answering(host, made.posted, reply)
  return { host, made }
}

describe('the host reading a .eth name through its row', () => {
  it('asks the row main listed, once, for the load of the name, and loads the site from the record it answered, with no Ethereum node of its own asked', async () => {
    const { host, made } = await started({ ethProviders: [NODE, HELIOS] })
    expect(await get(host, 'named.eth')).toEqual({ status: 200, body: '<h1>named</h1>' })
    const calls = codeCalls(made.posted)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ provider: 'ens', code: 'NAMES_0_1', fn: NAMES_RESOLVE_FN, args: ['named.eth'], onBehalfOf: 'load of named.eth' })
    expect(calls[0]?.route).toBeUndefined()
    expect(calls.some((call) => call.code === ETH_READONLY_CODE)).toBe(false)
    expect(made.lightClients).toBe(0)
  })

  it('says of the proof only what the row\'s reply says: unproven when it says nothing, proven at its block when it says so', async () => {
    const unproven = await started({}, answerOf())
    await get(unproven.host, 'named.eth')
    expect(proofOfPointer(await provenanceOf(unproven.host))).toMatchObject({ via: 'integration', provider: 'ENS (installed resolver)', proven: false })
    const proven = await started({}, answerOf({ proven: true, block: 7 }))
    await get(proven.host, 'named.eth')
    expect(proofOfPointer(await provenanceOf(proven.host))).toMatchObject({ via: 'integration', provider: 'ENS (installed resolver)', proven: true, block: 7 })
  })

  it('drops what was mounted under the old order when main sends a new one, so the next load asks the row again under the order as it is', async () => {
    const { host, made } = await started({ ethProviders: [NODE, HELIOS] })
    expect((await get(host, 'named.eth')).status).toBe(200)
    expect(await provenanceOf(host)).not.toBeNull()
    expect(codeCalls(made.posted)).toHaveLength(1)
    host.ethProviders([HELIOS, NODE])
    expect(await provenanceOf(host)).toBeNull()
    expect((await get(host, 'named.eth')).status).toBe(200)
    expect(codeCalls(made.posted)).toHaveLength(2)
    host.ethProviders([NODE, HELIOS])
    expect(await provenanceOf(host)).toBeNull()
    expect((await get(host, 'named.eth')).status).toBe(200)
    expect(codeCalls(made.posted)).toHaveLength(3)
  })

  it('drops a reply to a call that is not open, which a host that is not waiting cannot be confused by', async () => {
    const { host } = await started()
    host.codeReply({ type: 'code-reply', id: 999, ok: true, value: { number: 1 } })
    expect((await get(host, 'named.eth')).status).toBe(200)
  })

  it('fails the name closed when the row cannot answer, and says the row could not, never the page\'s own content', async () => {
    const { host } = await started({}, 'unavailable')
    const reply = await get(host, 'named.eth')
    expect(reply.status).toBeGreaterThanOrEqual(500)
    expect(reply.body).toContain('your name resolver, ENS (installed resolver), could not answer')
    expect(reply.body).not.toContain('<h1>named</h1>')
  })

  describe('a website in a tunnel\'s profile', () => {
    it('has its name asked on its tunnel\'s route, and the host starts no client for it', async () => {
      const { host, made } = await started({ ethProviders: [NODE, HELIOS] })
      expect((await get(host, 'named.eth', 'nym')).status).toBe(200)
      expect(codeCalls(made.posted).map((call) => call.route)).toEqual(['nym'])
      expect(made.lightClients).toBe(0)
    })

    // A tunnelled website's name is asked on its tunnel's route, never by this computer's own (`tunnel-route.test.ts` holds the same claim with the light client in the host).
    it('keeps its name on its tunnel\'s route for every tunnel, with the whole browser on a tunnel or not, asking no row on the direct route', async () => {
      for (const tunnel of ['nym', 'socks5', 'integration'] as const) {
        for (const front of [undefined, { port: 1 }]) {
          const { host, made } = await started({ ethProviders: [NODE, HELIOS], ...(front === undefined ? {} : { front }) })
          expect((await get(host, 'named.eth', tunnel)).status, `${tunnel} ${String(front !== undefined)}`).toBe(200)
          expect(codeCalls(made.posted).map((call) => call.route), `${tunnel} ${String(front !== undefined)}`).toEqual([tunnel])
          expect(made.lightClients).toBe(0)
        }
      }
    })

    it('keeps its name on its tunnel\'s route for a row a message of an older main marked as reading Ethereum nodes: no row member takes a name off the tunnel', async () => {
      const marked = { ...ENS_ROW, ethereum: true } as NameResolverEntry
      const { host, made } = await started({ nameResolvers: [marked] })
      expect((await get(host, 'named.eth', 'nym')).status).toBe(200)
      expect(codeCalls(made.posted).map((call) => call.route)).toEqual(['nym'])
    })

    it('never takes a row that opens a connection of its own off its tunnel: it is not asked there at all', async () => {
      const { host, made } = await started({ nameResolvers: [{ ...ENS_ROW, reaches: true }] })
      expect((await get(host, 'named.eth', 'nym')).status).toBeGreaterThanOrEqual(500)
      expect(codeCalls(made.posted)).toEqual([])
    })
  })
})
