import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LightClientConfig } from '../../protocol.js'
import { resetHeliosClock } from '../clock.js'
import { laneNames } from '../lane-names.js'
import { startHeliosLightClient } from '../light-client.js'

// Two light clients in one host, which share the one clock Helios reads: the direct route follows the second beacon server's old
// update, and a tunnel's client starts beside it with a first server that answers.

vi.mock('@a16z/helios', () => ({ createHeliosProvider: vi.fn() }))
const { createHeliosProvider } = await import('@a16z/helios')

const CHECKPOINT = `0x${'ab'.repeat(32)}`
const CONFIG: LightClientConfig = { executionRpcs: ['https://rpc.example', 'https://rpc.other.example'], consensusRpc: 'https://first.example', consensusFallbackRpcs: ['https://second.example'], checkpoint: CHECKPOINT }
const START = '/eth/v1/beacon/light_client/updates?start_period=1&count=128'
const FINALITY = '/eth/v1/beacon/light_client/finality_update'
const originalFetch = globalThis.fetch
const originalWebSocket = globalThis.WebSocket

/** What a caller in Helios's own chunk reads: the clock tells it apart by the frame in the stack. */
const heliosNow = (): number => new Function('return Date.now()\n//# sourceURL=/x/@a16z/helios/index.js')() as number

beforeEach(() => { vi.useFakeTimers({ now: Date.UTC(2026, 11, 24) }) })
afterEach(() => {
  resetHeliosClock()
  vi.useRealTimers()
  vi.mocked(createHeliosProvider).mockReset()
  globalThis.fetch = originalFetch
  Object.defineProperty(globalThis, 'WebSocket', { value: originalWebSocket, configurable: true, writable: true })
})

const update = (ageSeconds: number): Response => {
  const slot = Math.floor((Date.now() / 1000 - ageSeconds - 1_606_824_023) / 12)
  return new Response(JSON.stringify({ data: { signature_slot: String(slot), attested_header: { beacon: { slot: String(slot - 1) } }, finality_branch: [] } }))
}

/** A Helios that asks what a start asks, and says what time it is told right after each answer. */
function startingHelios (told: Array<[string, number]>): (servers: { consensusRpc: string }) => Promise<never> {
  return async ({ consensusRpc }) => ({
    waitSynced: async () => {
      for (const path of [START, FINALITY]) {
        await (await globalThis.fetch(`${consensusRpc}${path}`)).text()
        told.push([`${consensusRpc}${path}`, heliosNow() - Date.now()])
      }
    },
    request: async () => ({ number: '0x1', timestamp: `0x${Math.floor(heliosNow() / 1000).toString(16)}` }),
    destroy: async () => {}
  }) as never
}

it('judges the updates of a client that starts by the true time, while another route\'s holds the clock', async () => {
  const told: Array<[string, number]> = []
  vi.mocked(createHeliosProvider).mockImplementation(startingHelios(told) as never)
  const servers = (firstAnswers: boolean) => (async (url: string, init?: RequestInit) => {
    if (init?.method === 'OPTIONS') return new Response(null, { headers: { date: new Date().toUTCString() } })
    if (url.startsWith('https://first.example') && !firstAnswers) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
    if (!url.endsWith(FINALITY)) return new Response('[]')
    return update(firstAnswers ? 6 : 300)
  }) as never
  const direct = startHeliosLightClient(CONFIG, servers(false), () => {})
  await vi.advanceTimersByTimeAsync(5_000)
  expect(direct.status()).toMatchObject({ state: 'synced' })
  expect(told.at(-1)?.[1]).toBeLessThan(-200_000)
  startHeliosLightClient(CONFIG, servers(true), () => {}, 'socks5')
  await vi.advanceTimersByTimeAsync(5_000)
  const tunnel = told.filter(([url]) => url.startsWith(laneNames('socks5').consensus))
  expect(tunnel).toEqual([[`${laneNames('socks5').consensus}${START}`, 0], [`${laneNames('socks5').consensus}${FINALITY}`, 0]])
})
