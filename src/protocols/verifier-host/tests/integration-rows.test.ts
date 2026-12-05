// A website whose record an installed source that runs as a page loads, through the whole host: the walk takes the row, the host asks main for each
// chunk (`gather-call`), and the answers come back as `gather-reply`. The tunnel sets refuse the row unless the whole browser is on their tunnel.

import { request } from 'node:https'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER } from '../../resolution/load-order.js'
import { partitionStoreKey } from '../partition-key.js'
import type { FromHost, GatherSource, HostConfig, TunnelRoute } from '../protocol.js'
import { INTEGRATION_NOT_TUNNELLED } from '../integration-source.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'
import { ETH_PATHS, ETH_ROWS } from '../../tests/name-router.test-helpers.js'
import { EVERY_TUNNEL_PORT, portFor } from './route-ports.test-helpers.js'

const ROW = 'https://arweave.example#arw-source'
const SOURCE: GatherSource = { row: ROW, record: 'arw', name: 'Arweave example' }
const TXID = 'A'.repeat(43)
const OTHER = 'B'.repeat(43)
const SALT = '00112233'
const SITE = 'arw.eth'

const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

type Message = Extract<FromHost, { type: 'gather-call' }>

interface Rig {
  readonly host: RunningHost
  readonly calls: Message[]
}

function config (over: Partial<HostConfig> = {}): HostConfig {
  return {
    port: 0, routePorts: EVERY_TUNNEL_PORT, namePaths: ETH_PATHS, nameResolvers: ETH_ROWS, lightClient: undefined, gateways: ['https://gateway.test'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {},     fixtures: { [SITE]: { 'content.arw': `ar://${TXID}` } },
    loadOrder: [...DEFAULT_LOAD_ORDER, { id: ROW, mode: 'on' }],
    gather: { sources: [SOURCE], partitionSalt: SALT },
    ...over
  }
}

/** A host whose sources are answered from `files`, the way main answers them; `identity` is what the source says it loaded. */
async function started (files: Record<string, string>, over: Partial<HostConfig> = {}, identity = `arw:${TXID}`): Promise<Rig> {
  const calls: Message[] = []
  let host: RunningHost | undefined
  const answer = (message: Message): unknown => {
    const { call } = message
    if (call.fn === 'mount') return { mountId: 'm1', identity, pointers: [], ddoc: { status: 'met', refusals: [] } }
    if (call.fn === 'report') return { status: 'met', refusals: [] }
    const wanted = call.path.endsWith('/') ? `${call.path}index.html` : call.path
    const text = files[wanted]
    if (text === undefined) return { found: false, bytes: new Uint8Array(0) }
    const bytes = new TextEncoder().encode(text)
    return { found: true, servedPath: wanted, size: bytes.length, bytes: bytes.subarray(call.offset, call.offset + call.length) }
  }
  const deps: HostDeps = {
    fetch: async () => { throw new Error('no direct fetch in this test') },
    routedFetch: () => async () => { throw new Error('no routed fetch in this test') },
    resolveHost: async () => { throw new Error('no name is resolved in this test') },
    post: (message) => {
      if (message.type !== 'gather-call') return
      calls.push(message)
      queueMicrotask(() => { host?.gatherReply({ type: 'gather-reply', id: message.id, ok: true, value: answer(message) }) })
    },
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') }
  }
  host = await startHost(config(over), deps)
  running.push(host)
  return { host, calls }
}

/** `document`: asked for as a page is, so a failure is the error page and not a bare status. */
async function get (running: Pick<RunningHost, 'port' | 'routePorts'>, tunnel: false | TunnelRoute = false, path = '/'): Promise<{ status: number, body: string }> {
  return await new Promise((resolve, reject) => {
    request({
      host: '127.0.0.1', port: portFor(running, tunnel === false ? undefined : tunnel), path, servername: SITE, rejectUnauthorized: false,
      headers: { host: SITE, 'x-orivon-partition': `https://${SITE}`, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
    }, (res) => {
      let body = ''
      res.on('data', (chunk: Buffer) => { body += chunk.toString() })
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body }) })
    }).on('error', reject).end()
  })
}

const FILES = { '/index.html': '<h1>from the source</h1>', '/other.txt': 'second file' }

describe('a website loaded through an installed source that runs as a page', () => {
  it('is read chunk by chunk through main, under the key of its profile space and the load it serves', async () => {
    const { host, calls } = await started(FILES)
    expect(await get(host)).toEqual({ status: 200, body: '<h1>from the source</h1>' })
    const [mount] = calls
    expect(mount).toMatchObject({ row: ROW, onBehalfOf: `load of ${SITE}`, call: { fn: 'mount', recordType: 'arw', value: TXID } })
    const key = partitionStoreKey(SALT, `https://${SITE}`)
    expect(mount?.partition).toBe(key)
    expect(calls.every((call) => call.partition === key && call.onBehalfOf === `load of ${SITE}`)).toBe(true)
    // The origin goes to main on the mount alone, beside the key (main makes the stamp the source is handed from it); the key and every call the source is asked name none.
    expect(calls.filter((call) => call.origin !== undefined)).toEqual([mount])
    expect(mount?.origin).toBe(`https://${SITE}`)
    expect(JSON.stringify(calls.map(({ origin: _origin, ...rest }) => rest))).not.toContain(`https://${SITE}`)
    expect(calls.some((call) => call.call.fn === 'read')).toBe(true)
  })

  it('mounts once for the files that follow', async () => {
    const { host, calls } = await started(FILES)
    expect(await get(host)).toMatchObject({ status: 200 })
    expect(await get(host, false, '/other.txt')).toEqual({ status: 200, body: 'second file' })
    expect(calls.filter((call) => call.call.fn === 'mount')).toHaveLength(1)
  })

  it('is refused, with the source named, when what it says it loaded is not what the record names', async () => {
    const { host } = await started(FILES, {}, `arw:${OTHER}`)
    const page = await get(host)
    expect(page.status).not.toBe(200)
    expect(page.body).toContain('its report of what it loaded was refused')
    expect(page.body).not.toContain('from the source')
  })

  it('is not asked for a row the person set Off', async () => {
    const { host, calls } = await started(FILES, { loadOrder: [...DEFAULT_LOAD_ORDER, { id: ROW, mode: 'off' }] })
    expect((await get(host)).status).not.toBe(200)
    expect(calls).toEqual([])
  })
})

describe('a website in a tunnel\'s profile', () => {
  it('is not read through the source: it runs outside the tunnel, nothing reaches it, and the person is told why', async () => {
    const { host, calls } = await started(FILES)
    const page = await get(host, 'nym')
    expect(page.status).not.toBe(200)
    expect(page.body).toContain('runs as a page outside the tunnel')
    expect(INTEGRATION_NOT_TUNNELLED).toContain('runs as a page outside the tunnel')
    expect(calls).toEqual([])
  })

  it('is not read through the source while only the other tunnel is the browser\'s', async () => {
    const { host, calls } = await started(FILES, { tunnelSitesReadIntegrations: { socks5: true } })
    expect((await get(host, 'nym')).status).not.toBe(200)
    expect(calls).toEqual([])
  })

  it('is read through the source when the whole browser is on that tunnel', async () => {
    const { host, calls } = await started(FILES, { tunnelSitesReadIntegrations: { nym: true } })
    expect(await get(host, 'nym')).toEqual({ status: 200, body: '<h1>from the source</h1>' })
    expect(calls.length).toBeGreaterThan(0)
  })

  it('on the tunnel the person made active is read through the source only when the whole browser is on that tunnel', async () => {
    const away = await started(FILES, { tunnelSitesReadIntegrations: { nym: true } })
    expect((await get(away.host, 'integration')).status).not.toBe(200)
    expect(away.calls).toEqual([])
    const on = await started(FILES, { tunnelSitesReadIntegrations: { integration: true } })
    expect(await get(on.host, 'integration')).toEqual({ status: 200, body: '<h1>from the source</h1>' })
  })

  it('does not change how a website outside any tunnel is read', async () => {
    const { host } = await started(FILES, { tunnelSitesReadIntegrations: { nym: false } })
    expect((await get(host)).status).toBe(200)
  })
})
