// The Swarm package's reader on a website of a tunnel's own, under the one rule for a reader that reaches a node (`tunnel-reads.ts`): its declaration connects to the node's loopback port, so
// main marks its row and its claim, and a website on a tunnel is read through it only while the nodes run through that tunnel. The refusal is made before the reader is asked, so the node page is
// never woken and no chunk is asked for.

import { request } from 'node:https'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { declaredRowsOf } from '../../../integrations/load-rows.js'
import { add } from '../../../integrations/registry-edit.js'
import type { NewInstalled } from '../../../integrations/registry-edit.js'
import { accepted, installed, seeded } from '../../../integrations/tests/fixtures.js'
import { reachesNode } from '../../../main/integrations/declared-sockets.js'
import { followSchemeClaims, rowSourcesOf } from '../../../main/verifier/scheme-claims.js'
import { SWARM_PROTOCOL_DECLARATION, SWARM_RECORD } from '../../../packages/swarm/integration/declaration.js'
import { swarmWorld } from '../../../packages/swarm/reader/tests/host-world.test-helpers.js'
import { ProtocolAddresses } from '../../address.js'
import { BUILTIN_PROTOCOLS } from '../../builtin.js'
import { parseReference, referenceCid } from '../../swarm/reference.js'
import type { FromHost, HostConfig, TunnelRoute } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'
import { NODE_NOT_TUNNELLED } from '../integration-source.js'
import { ETH_PATHS } from '../../tests/name-router.test-helpers.js'

const SALT = 'ab'.repeat(32)
const HEX = 'ab'.repeat(32)
const CID = referenceCid(parseReference(HEX) as NonNullable<ReturnType<typeof parseReference>>)
const TYPED = `${CID}.bzz.orivon`
const DOCUMENT = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
const ALL_TUNNELS = { nym: true, socks5: true, integration: true }
/** The words as an error page spells them: its quotes are escaped. */
const onPage = (words: string): string => words.replaceAll('"', '&#34;')
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

const sourceOf = (entries: ReturnType<typeof seeded>) => ({ entries: () => entries, revocationOf: () => undefined, onChange: () => () => {} })

describe('the Swarm package under the rule for a reader that reaches a node', () => {
  it('declares a reach to the node on this computer, which main marks on its row and on the scheme it claims', () => {
    expect(reachesNode(SWARM_PROTOCOL_DECLARATION)).toBe(true)
    const inputs: NewInstalled[] = [installed(SWARM_PROTOCOL_DECLARATION, 'bzz'), ...declaredRowsOf(SWARM_PROTOCOL_DECLARATION).map((facts) => installed(SWARM_PROTOCOL_DECLARATION, facts.record, { row: { record: facts.record, ...(facts.rowId === undefined ? {} : { id: facts.rowId }) } }))]
    const entries = inputs.reduce((all, input) => accepted(add(all, input)), seeded())
    const rows = rowSourcesOf(sourceOf(entries))
    expect(rows.map((row) => [row.record, row.reachesNode])).toEqual([[SWARM_RECORD, true]])
    const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)
    followSchemeClaims([sourceOf(entries)], addresses, () => {})
    expect(addresses.claimedSchemes().find((claim) => claim.scheme === 'bzz')).toMatchObject({ reachesNode: true })
  })
})

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, routePorts: { nym: 0, socks5: 0, integration: 0 }, namePaths: ETH_PATHS, lightClient: undefined, gateways: [], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, fixtures: { 'swarm.eth': `bzz://${HEX}` }, ...overrides }
}

/** A host whose every fetch says when it was used. Nothing it can reach exists. */
function deps (): HostDeps & { readonly direct: string[], readonly routed: string[] } {
  const direct: string[] = []
  const routed: string[] = []
  const none = async (): Promise<Response> => await Promise.reject(new Error('no network in this test'))
  return {
    direct,
    routed,
    fetch: async (url) => { direct.push(url); return await none() },
    routedFetch: () => async (url) => { routed.push(url); return await none() },
    resolveHost: async () => { throw new Error('no name is resolved in this test') },
    post: () => {},
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') }
  }
}

/** The package's reader in a host. `wake` stands for the node page: every start of the node goes through it, and `asked` for every request to the node. */
async function started (overrides: Partial<HostConfig> = {}) {
  const spied = deps()
  const wake = vi.fn(async () => { throw new Error('the node is not running in this test') })
  const asked: string[] = []
  const world = swarmWorld({ feedIndexes: { highest: () => undefined, record: () => {} }, wake, fetch: async (url) => { asked.push(url); return await Promise.reject(new Error('no node in this test')) } }, true)
  const host = await startHost(config({ ...world.config, protocolPartitionSalt: SALT, tunnelSitesReadIntegrations: ALL_TUNNELS, ...overrides }), { ...spied, post: world.post((_message: FromHost) => {}) })
  world.attach(host)
  running.push(host)
  return { host, world, wake, asked, spied }
}

async function get (host: RunningHost, tunnel: TunnelRoute, name: string): Promise<{ status: number, body: string }> {
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: host.routePorts[tunnel], path: '/', servername: name, rejectUnauthorized: false, headers: { host: name, 'x-orivon-partition': `https://${name}`, ...DOCUMENT } }, (res) => {
      let body = ''
      res.on('data', (chunk: Buffer) => { body += chunk.toString() })
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body }) })
    }).on('error', reject).end()
  })
}

describe.each([
  ['a name whose record names Swarm content', 'swarm.eth', 'bzz:mount'],
  ['the address bzz://<reference>', TYPED, 'typed:mount']
])('a tunnel\'s website, %s', (_what, name, call) => {
  it('is refused with the words of a node outside the tunnel, and the node page is never woken or asked, while the nodes do not run through that tunnel', async () => {
    const { host, world, wake, asked, spied } = await started({ tunnelSitesReadNodes: {} })
    const answer = await get(host, 'nym', name)
    expect(answer.status).toBe(502)
    expect(answer.body).toContain(onPage(NODE_NOT_TUNNELLED))
    expect(world.calls).toEqual([])
    expect(wake).not.toHaveBeenCalled()
    expect(asked).toEqual([])
    expect(spied.direct).toEqual([])
    expect(spied.routed).toEqual([])
  })

  it('is refused for a tunnel the nodes do not run through, though they run through another', async () => {
    const { host, world, wake, asked } = await started({ tunnelSitesReadNodes: { socks5: true } })
    const answer = await get(host, 'nym', name)
    expect(answer.status).toBe(502)
    expect(answer.body).toContain(onPage(NODE_NOT_TUNNELLED))
    expect(world.calls).toEqual([])
    expect(wake).not.toHaveBeenCalled()
    expect(asked).toEqual([])
  })

  it('asks the reader, which wakes the node, once the nodes run through that tunnel', async () => {
    const { host, world, wake } = await started({ tunnelSitesReadNodes: { nym: true } })
    await get(host, 'nym', name)
    expect(world.calls).toContain(call)
    expect(wake).toHaveBeenCalledTimes(1)
  })
})
