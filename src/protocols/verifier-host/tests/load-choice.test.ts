// The person's choice for a site reaches the host in the two ways the shell has to tell it: the headers it stamps on a page's
// requests, and the fields of the requests it makes itself. Either way the mount is the site's under that choice alone.

import { request } from 'node:https'
import { afterEach, describe, expect, it } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import type { FromHost, HostConfig } from '../protocol.js'
import { GATEWAYS_ROW_ID, NODE_ROW_ID, startHostOverIpfs } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import type { HostDeps, RunningHost } from '../service.js'
import { ETH_PATHS } from '../../tests/name-router.test-helpers.js'

const GATEWAY = 'https://a.gateway'
const dag = await buildDag({ 'index.html': '<h1>fixture</h1>' })
const PAGE = 'https://pick.eth'
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

function config (): HostConfig {
  return { port: 0, namePaths: ETH_PATHS, lightClient: undefined, gateways: [GATEWAY], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, fixtures: { 'pick.eth': `ipfs://${dag.root.toString()}` } }
}

function deps (): HostDeps {
  const gw = fakeGateways(dag.blocks)
  const serve = async (url: string, init?: RequestInit): Promise<Response> => await gw.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal })
  return {
    fetch: async (url, init) => await serve(url, init),
    routedFetch: () => async (url, init) => await serve(url, init),
    resolveHost: async () => { throw new Error('no name is resolved in this test') },
    post: (_message: FromHost) => {},
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') }
  }
}

async function get (port: number, headers: Record<string, string>): Promise<number> {
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: '/', servername: 'pick.eth', rejectUnauthorized: false, headers: { host: 'pick.eth', 'x-orivon-partition': PAGE, ...headers } }, (res) => {
      res.resume()
      res.on('end', () => { resolve(res.statusCode ?? 0) })
    }).on('error', reject).end()
  })
}

describe("a site's own choice of where it loads from", () => {
  it('names the mount a page loaded under the headers the shell stamped, and no other', async () => {
    const host = await startHostOverIpfs(config(), deps())
    running.push(host)
    expect(await get(host.port, { 'x-orivon-load-from': GATEWAYS_ROW_ID })).toBe(200)
    const here = { kind: 'provenance', host: 'pick.eth', partition: PAGE } as const
    expect(await host.answer(here)).toBeNull()
    expect(await host.answer({ ...here, loadFrom: NODE_ROW_ID })).toBeNull()
    expect(await host.answer({ ...here, loadFrom: GATEWAYS_ROW_ID, crossCheck: true })).toBeNull()
    expect(await host.answer({ ...here, loadFrom: GATEWAYS_ROW_ID })).toMatchObject({ host: 'pick.eth', servedFrom: { source: GATEWAYS_ROW_ID } })
  })

  it('names the mount a request of the shell made under the same fields, and answers the page that loads it under no choice from the site\'s own', async () => {
    const host = await startHostOverIpfs(config(), deps())
    running.push(host)
    expect(await host.answer({ kind: 'mount', host: 'pick.eth', partition: PAGE, loadFrom: GATEWAYS_ROW_ID, crossCheck: true })).toMatchObject({ host: 'pick.eth' })
    expect(await host.answer({ kind: 'provenance', host: 'pick.eth', partition: PAGE, loadFrom: GATEWAYS_ROW_ID, crossCheck: true })).not.toBeNull()
    expect(await host.answer({ kind: 'provenance', host: 'pick.eth', partition: PAGE })).toBeNull()
    expect(await get(host.port, {})).toBe(200)
    expect(await host.answer({ kind: 'provenance', host: 'pick.eth', partition: PAGE })).not.toBeNull()
  })

  it('honours a choice in the site\'s own partition only: a request of another site\'s page, or a shell request that names one, is mounted under none', async () => {
    const OTHER = 'https://other.example'
    const host = await startHostOverIpfs(config(), deps())
    running.push(host)
    expect(await get(host.port, { 'x-orivon-partition': OTHER, 'x-orivon-load-from': GATEWAYS_ROW_ID, 'x-orivon-cross-check': '1' })).toBe(200)
    expect(await host.answer({ kind: 'provenance', host: 'pick.eth', partition: PAGE })).toBeNull()
    expect(await host.answer({ kind: 'provenance', host: 'pick.eth', partition: OTHER }), 'the mount of the other page is kept under no choice').not.toBeNull()
    expect(await host.answer({ kind: 'provenance', host: 'pick.eth', partition: OTHER, loadFrom: GATEWAYS_ROW_ID, crossCheck: true }), 'and asked for with one it is the same mount').not.toBeNull()
    expect(await host.answer({ kind: 'mount', host: 'pick.eth', partition: 'https://third.example', loadFrom: GATEWAYS_ROW_ID, crossCheck: true })).toMatchObject({ host: 'pick.eth' })
    expect(await host.answer({ kind: 'provenance', host: 'pick.eth', partition: 'https://third.example' })).not.toBeNull()
    expect(await host.answer({ kind: 'mount', host: 'pick.eth', partition: 'https://fourth.example', only: 'ipfs' } as never), 'a record restriction is a choice too').toMatchObject({ host: 'pick.eth' })
    expect(await host.answer({ kind: 'provenance', host: 'pick.eth', partition: 'https://fourth.example' })).not.toBeNull()
  })

  it('takes a value that is not a row of the table for no choice', async () => {
    const host = await startHostOverIpfs(config(), deps())
    running.push(host)
    expect(await get(host.port, { 'x-orivon-load-from': 'my-own-server', 'x-orivon-cross-check': 'yes' })).toBe(200)
    expect(await host.answer({ kind: 'provenance', host: 'pick.eth', partition: PAGE })).not.toBeNull()
  })
})
