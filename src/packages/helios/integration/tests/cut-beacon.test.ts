import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isConditionWords } from '../../../../integrations/condition-report.js'
import type { startHeliosLightClient } from '../light-client/light-client.js'
import { CUT_SHORT_REASON } from '../light-client/helios-errors.js'
import type { LightClientConfig, LightClientReport } from '../light-client/protocol.js'
import mainnetShipped from '../mainnet-checkpoint.json'
import { MAINNET_GENESIS_SECONDS, SECONDS_PER_SLOT } from '../checkpoint.js'
import { CutShort } from '../checkpoint-fetch.js'
import { createChainSource } from '../chain-source.js'
import { SILENT_BEACON_MS, checkpointsOf, readCapped, storedCheckpoints } from '../checkpoints.js'
import { createClientCondition } from '../client-condition.js'
import { ETHEREUM_ENDPOINTS } from '../endpoints.js'
import type { ServerOutcome } from '../light-client/server-tally.js'

const SHIPPED = mainnetShipped as { root: string, timestamp: number }
const CONSENSUS: string = ETHEREUM_ENDPOINTS.consensusRpc
const BACKUP: string = ETHEREUM_ENDPOINTS.consensusFallbackRpcs[0]
const ROOT = `0x${'c'.repeat(64)}`
/** Long past the release's checkpoint, so a start fetches one. */
const NOW = (SHIPPED.timestamp + 40 * 24 * 3600) * 1000

function memory (): Pick<Storage, 'getItem' | 'setItem'> {
  const values = new Map<string, string>()
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value) } }
}

/** A body that sends `pieces`, `everyMs` apart, and then ends, or sends nothing more. */
function body (pieces: readonly string[], everyMs: number, ends: boolean): Response {
  let at = 0
  return new Response(new ReadableStream<Uint8Array>({
    pull: async (controller) => {
      const next = pieces[at]
      if (next === undefined) return ends ? controller.close() : await new Promise(() => {})
      if (at++ > 0) await new Promise((resolve) => setTimeout(resolve, everyMs))
      controller.enqueue(new TextEncoder().encode(next))
    }
  }))
}

/** Beacon servers that agree on `ROOT` at an epoch's first slot; the bootstrap of each in `cut` stops part way. */
function beacons (cut: readonly string[]): (url: string) => Promise<Response> {
  const slot = Math.floor((NOW / 1000 - 600 - MAINNET_GENESIS_SECONDS) / SECONDS_PER_SLOT)
  const first = slot - slot % 32
  const header = { execution_optimistic: false, finalized: true, data: { root: ROOT, canonical: true, header: { message: { slot: String(first) } } } }
  return async (url) => {
    const long = url.includes('/bootstrap/')
    if (long && cut.some((server) => url.startsWith(server))) return body(['{"da'], 0, false)
    return new Response(JSON.stringify(url.endsWith('/root') ? { data: { root: ROOT } } : long ? { data: { header: { beacon: { slot: String(first) } } } } : header), { status: 200 })
  }
}

describe('an answer that stops part way', () => {
  it('is given up on after the silence, and is no server that cannot be reached', async () => {
    await expect(readCapped(body(['{"da'], 0, false), 100, undefined, 'a server', 50)).rejects.toThrow(CutShort)
  })

  it('is read to its end while it moves, and heard arriving', async () => {
    let heard = 0
    expect(await readCapped(body(['a', 'b', 'c', 'd'], 60, true), 100, () => { heard += 1 }, 'a server', 150)).toBe('abcd')
    expect(heard).toBe(4)
  })

  it('is refused past its limit, and a character split between two pieces is kept whole', async () => {
    await expect(readCapped(body(['aaa', 'bbb'], 0, true), 5)).rejects.toThrow('larger than a header can be')
    const bytes = new TextEncoder().encode('é')
    const split = new Response(new ReadableStream<Uint8Array>({ start: (controller) => { controller.enqueue(bytes.slice(0, 1)); controller.enqueue(bytes.slice(1)); controller.close() } }))
    expect(await readCapped(split, 5)).toBe('é')
  })
})

describe('a beacon server that cut an answer short', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('is remembered for the same hour as an unreachable one, whatever is said of its reach, and only that server', () => {
    const A = 'https://a.beacon'
    const kept = storedCheckpoints(memory())
    expect(kept.beaconCut(A, 1_000)).toBe(false)
    kept.saveBeaconCut(A, 1_000)
    kept.saveBeaconSilent(A, false, 1_000)
    expect([kept.beaconCut(A, 1_000 + SILENT_BEACON_MS - 1), kept.beaconCut('https://b.beacon', 1_000), kept.beaconSilent(A, 1_000)]).toEqual([true, false, false])
    expect(kept.beaconCut(A, 1_000 + SILENT_BEACON_MS)).toBe(false)
    expect(kept.beaconCut(A, 999)).toBe(false)
  })

  it('is remembered by a checkpoint fetch whose bootstrap the next server gave, and counted as cut', async () => {
    const store = storedCheckpoints(memory())
    const heard: Array<[number, ServerOutcome]> = []
    const started = checkpointsOf({ network: 'mainnet', fetch: beacons([CONSENSUS]), store, now: () => NOW, heard: (place, outcome) => { heard.push([place, outcome]) } }).start()
    await vi.advanceTimersByTimeAsync(6_000)
    await expect(started).resolves.toBe(ROOT)
    expect([store.beaconCut(CONSENSUS), store.beaconSilent(CONSENSUS), store.beaconCut(BACKUP)]).toEqual([true, false, false])
    expect(heard).toContainEqual([1, 'cut'])
  })

  it('makes a start say that the network cuts connections short when every server did it', async () => {
    const checkpoints = checkpointsOf({ network: 'mainnet', fetch: beacons([CONSENSUS, BACKUP]), store: storedCheckpoints(memory()), now: () => NOW })
    const said = checkpoints.start().catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await said).toMatchObject({ failure: 'unavailable', message: CUT_SHORT_REASON })
    expect(checkpoints.reading()).toMatchObject({ ok: false, fetchProblem: 'cut-short' })
  })

  it('is told to the client a start makes and kept as that client reports, with a fetch that has a connection of its own for each request', async () => {
    const store = storedCheckpoints(memory())
    const started: Array<{ config: LightClientConfig, report: (message: LightClientReport) => void, alone: (url: string, init?: RequestInit) => Promise<Response> }> = []
    const start = ((config: LightClientConfig, _fetch: unknown, report: (message: LightClientReport) => void, ...rest: unknown[]) => {
      started.push({ config, report, alone: rest[4] as (url: string, init?: RequestInit) => Promise<Response> })
      return { provider: { request: async () => '0x1' }, serverReads: { request: async () => '0x2' }, status: () => ({ state: 'off' as const }), stop: async () => {} }
    }) as unknown as typeof startHeliosLightClient
    const sent: Array<RequestInit | undefined> = []
    const source = (): ReturnType<typeof createChainSource> => createChainSource({ network: 'mainnet', fetch: async (_url, init) => { sent.push(init); return new Response('{}') }, store, now: () => (SHIPPED.timestamp + 3600) * 1000, start })
    const first = source()
    await first.provider.request({ method: 'eth_blockNumber' })
    expect(started[0]?.config.consensusCut).toBeUndefined()
    await started[0]?.alone(started[0].config.consensusRpc, { method: 'GET', headers: { accept: 'application/json' } })
    expect(sent).toEqual([{ method: 'GET', headers: { accept: 'application/json', connection: 'close' }, redirect: 'manual' }])
    started[0]?.report({ type: 'beacon-reach', silent: false, cut: true })
    const second = source()
    await second.provider.request({ method: 'eth_blockNumber' })
    expect(started[1]?.config).toMatchObject({ consensusCut: true })
    expect(started[1]?.config.consensusSilent).toBeUndefined()
    first.release()
    second.release()
  })

  it('has a reason the package\'s row shows whole', () => {
    const said: Array<string | undefined> = []
    createClientCondition((words) => { said.push(words) })('mainnet')({ state: 'failed', reason: CUT_SHORT_REASON, retryAt: undefined })
    expect(said[0]).toContain(CUT_SHORT_REASON)
    expect(isConditionWords(said[0])).toBe(true)
  })
})
