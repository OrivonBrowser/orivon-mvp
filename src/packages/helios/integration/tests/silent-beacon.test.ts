import { describe, expect, it } from 'vitest'
import type { startHeliosLightClient } from '../light-client/light-client.js'
import type { LightClientConfig, LightClientReport } from '../light-client/protocol.js'
import mainnetShipped from '../mainnet-checkpoint.json'
import { MAINNET_GENESIS_SECONDS, SECONDS_PER_SLOT } from '../checkpoint.js'
import { createChainSource } from '../chain-source.js'
import { SILENT_BEACON_MS, checkpointsOf, storedCheckpoints } from '../checkpoints.js'
import { ETHEREUM_ENDPOINTS } from '../endpoints.js'

const SHIPPED = mainnetShipped as { root: string, timestamp: number }
const CONSENSUS: string = ETHEREUM_ENDPOINTS.consensusRpc
const BACKUP: string = ETHEREUM_ENDPOINTS.consensusFallbackRpcs[0]
const ROOTS: string = ETHEREUM_ENDPOINTS.checkpointRootApis[0]
const ROOT = `0x${'c'.repeat(64)}`
/** Long past the release's checkpoint, so a start fetches one. */
const NOW = (SHIPPED.timestamp + 40 * 24 * 3600) * 1000

function memory (): Pick<Storage, 'getItem' | 'setItem'> {
  const values = new Map<string, string>()
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value) } }
}

/** Beacon servers that agree on `ROOT` at an epoch's first slot; one named `down` sends nothing. */
function beacons (down?: string): (url: string) => Promise<Response> {
  const slot = Math.floor((NOW / 1000 - 600 - MAINNET_GENESIS_SECONDS) / SECONDS_PER_SLOT)
  const first = slot - slot % 32
  const header = { execution_optimistic: false, finalized: true, data: { root: ROOT, canonical: true, header: { message: { slot: String(first) } } } }
  return async (url) => {
    if (down !== undefined && url.startsWith(down)) throw new TypeError('unreachable')
    const body = url.endsWith('/root')
      ? { data: { root: ROOT } }
      : url.includes('/bootstrap/') ? { data: { header: { beacon: { slot: String(first) } } } } : header
    return new Response(JSON.stringify(body), { status: 200 })
  }
}

describe('a beacon server found unreachable', () => {
  const A = 'https://a.beacon'

  it('is remembered for a while, and only for that server', () => {
    const kept = storedCheckpoints(memory())
    expect(kept.beaconSilent(A, 1_000)).toBe(false)
    kept.saveBeaconSilent(A, true, 1_000)
    expect(kept.beaconSilent(A, 1_000 + SILENT_BEACON_MS - 1)).toBe(true)
    expect(kept.beaconSilent('https://b.beacon', 1_000)).toBe(false)
    expect(kept.beaconSilent(A, 1_000 + SILENT_BEACON_MS)).toBe(false)
    expect(kept.beaconSilent(A, 999)).toBe(false)
  })

  it('is forgotten once it answers', () => {
    const kept = storedCheckpoints(memory())
    kept.saveBeaconSilent(A, true)
    kept.saveBeaconSilent('https://b.beacon', false)
    expect(kept.beaconSilent(A)).toBe(true)
    kept.saveBeaconSilent(A, false)
    expect(kept.beaconSilent(A)).toBe(false)
  })

  it('is remembered by a checkpoint fetch it gave nothing to while the others agreed, and forgotten once it agrees', async () => {
    const store = storedCheckpoints(memory())
    const down = beacons(CONSENSUS)
    await expect(checkpointsOf({ network: 'mainnet', fetch: down, store, now: () => NOW }).start()).resolves.toBe(ROOT)
    expect(store.beaconSilent(CONSENSUS)).toBe(true)
    const again = storedCheckpoints(memory())
    again.saveBeaconSilent(CONSENSUS, true)
    await checkpointsOf({ network: 'mainnet', fetch: beacons(), store: again, now: () => NOW }).start()
    expect(again.beaconSilent(CONSENSUS)).toBe(false)
    expect([BACKUP, ROOTS].some((server) => store.beaconSilent(server))).toBe(false)
  })

  it('is told to the client a start makes, and kept and forgotten as that client reports', async () => {
    const store = storedCheckpoints(memory())
    const started: Array<{ config: LightClientConfig, report: (message: LightClientReport) => void }> = []
    const start = ((config: LightClientConfig, _fetch: unknown, report: (message: LightClientReport) => void) => {
      started.push({ config, report })
      return { provider: { request: async () => '0x1' }, serverReads: { request: async () => '0x2' }, status: () => ({ state: 'off' as const }), stop: async () => {} }
    }) as unknown as typeof startHeliosLightClient
    const source = (): ReturnType<typeof createChainSource> => createChainSource({ network: 'mainnet', fetch: beacons(), store, now: () => (SHIPPED.timestamp + 3600) * 1000, start })
    const first = source()
    await first.provider.request({ method: 'eth_blockNumber' })
    expect(started[0]?.config.consensusSilent).toBeUndefined()
    started[0]?.report({ type: 'beacon-reach', silent: true })
    expect(store.beaconSilent(CONSENSUS)).toBe(true)
    const second = source()
    await second.provider.request({ method: 'eth_blockNumber' })
    expect(started[1]?.config.consensusSilent).toBe(true)
    started[1]?.report({ type: 'beacon-reach', silent: false })
    expect(store.beaconSilent(CONSENSUS)).toBe(false)
    first.release()
    second.release()
  })
})
