// A page's read of Gnosis Chain: answered by a light client of its own, started by the first read and by nothing else, and stopped again when
// no read has come for a while. With no client in the config the read is answered `unavailable` and nothing starts. The Ethereum client is never asked.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WebFetch } from '../egress.js'
import { GNOSIS_TUNNEL_REASON } from '../gnosis-source.js'
import { glueModuleUrl } from '../light-client/gnosis-build.js'
import { installHeliosClock, resetHeliosClock } from '../light-client/clock.js'
import type { CheckpointRenewal, ClientLane } from '../light-client/light-client.js'
import type { LightClientPace } from '../pace.js'
import { GNOSIS_IDLE_MS, GNOSIS_OFF_REASON } from '../protocol.js'
import type { EthRpcReply, FromHost, HostConfig, LightClientConfig, LightClientState, TunnelRoute } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, LightClient, RunningHost } from '../service.js'
import { ACCOUNT } from '../../../../test/support/eth-rpc-fixture.ts'

const MAINNET: LightClientConfig = { executionRpcs: ['https://rpc.example'], consensusRpc: 'https://beacon.example', checkpoint: `0x${'11'.repeat(32)}` }
const GNOSIS: LightClientConfig = { executionRpcs: ['https://gnosis-rpc.example'], consensusRpc: 'https://gnosis-beacon.example', checkpoint: `0x${'00'.repeat(32)}`, network: 'gnosis', build: { directory: '/build', files: [] } }
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, lightClient: MAINNET, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: [], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, ...overrides }
}

interface Started { readonly network: string, readonly route: ClientLane | undefined, readonly config: LightClientConfig, readonly fetch: WebFetch, readonly report: (message: FromHost) => void, readonly pace: LightClientPace | undefined, readonly renewal: CheckpointRenewal | undefined, stopped: number }

/** Each light client started answers a balance that names its network, so the answer says who gave it. */
function world (): { deps: HostDeps, started: Started[], asked: string[], posted: FromHost[] } {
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
      const entry: Started = { network, route, config: clientConfig, fetch, report, pace, renewal, stopped: 0 }
      started.push(entry)
      const status: LightClientState = { state: 'synced', block: 256, at: 1 }
      return {
        serverReads: { request: async () => { throw new Error('no old history is read in this test') } },
        provider: { request: async () => { asked.push(network); return network } },
        status: () => status,
        stop: async () => { entry.stopped += 1 }
      }
    },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') },
    routedFetch: () => async () => { throw new Error('no routed fetch in this test') }
  }
  return { deps, started, asked, posted }
}

const read = async (host: RunningHost, route?: TunnelRoute, method = 'eth_getBalance', params: readonly unknown[] = [ACCOUNT]): Promise<EthRpcReply> =>
  await host.answer({ kind: 'eth-rpc', method, params, network: 'gnosis', ...(route === undefined ? {} : { route }) }) as EthRpcReply

describe('a read of Gnosis Chain', () => {
  it('is unavailable, and starts nothing, when the host was given no client for it', async () => {
    const { deps, started, asked } = world()
    const host = await startHost(config(), deps)
    running.push(host)
    expect(await read(host)).toEqual({ ok: false, failure: 'unavailable', reason: GNOSIS_OFF_REASON })
    expect(started.map(({ network }) => network)).toEqual(['mainnet'])
    expect(asked).toEqual([])
  })

  it('says why the config holds no client, and is not a send that went out', async () => {
    const { deps, started } = world()
    const host = await startHost(config({ gnosis: { off: 'the light client is switched off, so Gnosis Chain cannot be read' } }), deps)
    running.push(host)
    expect(await read(host)).toEqual({ ok: false, failure: 'unavailable', reason: 'the light client is switched off, so Gnosis Chain cannot be read' })
    expect(await read(host, undefined, 'eth_sendRawTransaction', ['0x02ab'])).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(started.map(({ network }) => network)).toEqual(['mainnet'])
  })

  it('starts its light client at the first read and not with the host, with the servers and files of its config', async () => {
    const { deps, started, asked } = world()
    const host = await startHost(config({ gnosis: { client: GNOSIS } }), deps)
    running.push(host)
    expect(started.map(({ network }) => network), 'only the Ethereum client is up at the start').toEqual(['mainnet'])
    expect(await read(host)).toEqual({ ok: true, result: 'gnosis', answeredBy: { provider: 'helios', proven: true, network: 'gnosis' } })
    expect(await read(host)).toMatchObject({ ok: true })
    expect(started.map(({ network }) => network)).toEqual(['mainnet', 'gnosis'])
    expect(started[1]?.config).toBe(GNOSIS)
    expect(asked).toEqual(['gnosis', 'gnosis'])
  })

  it('never asks the Ethereum client, and a read of Ethereum never asks the Gnosis one', async () => {
    const { deps, started, asked } = world()
    const host = await startHost(config({ gnosis: { client: GNOSIS } }), deps)
    running.push(host)
    await host.answer({ kind: 'eth-rpc', method: 'eth_getBalance', params: [ACCOUNT] })
    expect(started.map(({ network }) => network)).toEqual(['mainnet'])
    await read(host)
    expect(asked).toEqual(['mainnet', 'gnosis'])
  })

  it('lets its client ask main for a checkpoint each time it starts, as Gnosis Chain', async () => {
    const root = `0x${'44'.repeat(32)}`
    const { deps, started, posted } = world()
    const host = await startHost(config({ gnosis: { client: GNOSIS } }), deps)
    running.push(host)
    await read(host)
    const asking = started[1]?.renewal?.()
    expect(posted).toEqual([{ type: 'checkpoint-wanted', id: 1, network: 'gnosis' }])
    host.checkpointGiven({ type: 'checkpoint-given', id: 1, root })
    expect(await asking).toBe(root)
  })

  it('is answered, from a website in a tunnel\'s profile, that Gnosis Chain is read outside a tunnel, and starts nothing', async () => {
    const { deps, started } = world()
    const host = await startHost(config({ gnosis: { client: GNOSIS } }), deps)
    running.push(host)
    expect(await read(host, 'nym')).toEqual({ ok: false, failure: 'unavailable', reason: GNOSIS_TUNNEL_REASON })
    expect(started.map(({ network }) => network)).toEqual(['mainnet'])
  })

  it('stops its client when no read has come for the idle time, and tells main it is off', async () => {
    const { deps, started, posted } = world()
    const host = await startHost(config({ gnosis: { client: GNOSIS } }), deps)
    running.push(host)
    vi.useFakeTimers()
    try {
      await read(host)
      await vi.advanceTimersByTimeAsync(GNOSIS_IDLE_MS)
      expect(started[1]?.stopped).toBe(1)
      expect(posted).toContainEqual({ type: 'gnosis-status', status: { state: 'off' } })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the clock a test build gives the Gnosis Chain client', () => {
  const PINNED = 1_700_000_000_000
  afterEach(() => { resetHeliosClock() })

  /** What a module of the Gnosis build reads as the time: its frames carry the name the build gives them. */
  async function glueTime (): Promise<number> {
    installHeliosClock()
    const glue = await import(/* @vite-ignore */ glueModuleUrl(Buffer.from('export const now = () => Date.now()'))) as { now: () => number }
    return glue.now()
  }

  it('is the instant the config names, when the host may use fixtures', async () => {
    const host = await startHost(config({ fixtureGnosisClockMs: PINNED }), world().deps)
    running.push(host)
    expect(await glueTime()).toBe(PINNED)
  })

  it('is the true time when the host may not use fixtures, whatever the config names', async () => {
    const { deps } = world()
    const host = await startHost(config({ fixtureGnosisClockMs: PINNED }), { ...deps, fixturesAllowed: false })
    running.push(host)
    expect(Math.abs(await glueTime() - Date.now())).toBeLessThan(1_000)
  })
})
