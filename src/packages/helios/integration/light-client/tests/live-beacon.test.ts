import { describe, expect, it } from 'vitest'
import { ETHEREUM_ENDPOINTS } from '../../endpoints.js'
import { allowlisted } from '../../../../../protocols/verifier-host/egress.js'
import { startHeliosLightClient } from '../light-client.js'
import type { LightClient } from '../protocol.js'

// Opt-in, live: ORIVON_LIVE_ETH=1 npx vitest run src/packages/helios/integration/light-client/tests/live-beacon.test.ts
// The real Helios against the real beacon servers, with the first one made to fail in two ways: every body over 16 KB stops
// there, and its finality updates fail for a while, so the second's older ones are what Helios is given.

const LIVE = process.env['ORIVON_LIVE_ETH'] === '1'
const nodeFetch = globalThis.fetch
const FIRST = ETHEREUM_ENDPOINTS.consensusRpc
const SECOND = ETHEREUM_ENDPOINTS.consensusFallbackRpcs[0]
const CUT_AT = 16 * 1024
const wait = async (ms: number): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)) }

async function until (client: LightClient, state: string, ms: number): Promise<void> {
  const deadline = Date.now() + ms
  while (client.status().state !== state) {
    if (Date.now() > deadline) throw new Error(`light client did not reach ${state}: ${JSON.stringify(client.status())}`)
    await wait(500)
  }
}

const head = async (client: LightClient): Promise<number> => Number((await client.provider.request({ method: 'eth_blockNumber' })) as string)

/** The first `CUT_AT` bytes of `body` and then nothing, until `signal` ends the read. */
function stopped (body: Uint8Array, signal: AbortSignal | null | undefined): Response {
  return new Response(new ReadableStream<Uint8Array>({
    start: (controller) => {
      controller.enqueue(body.slice(0, CUT_AT))
      signal?.addEventListener('abort', () => { controller.error(signal.reason) }, { once: true })
    }
  }), { headers: { 'content-type': 'application/json' } })
}

/** A light client of both servers, whose requests to the first go through `first`. */
async function start (first: (url: string, init: RequestInit | undefined, send: () => Promise<Response>) => Promise<Response>): Promise<LightClient> {
  const { data } = await (await nodeFetch(`${SECOND}/eth/v1/beacon/headers/finalized`)).json() as { data: { root: string } }
  const reach = allowlisted([...ETHEREUM_ENDPOINTS.executionRpcs, FIRST, SECOND], async (url, init) => await nodeFetch(url, init), 'the light client')
  return startHeliosLightClient({ executionRpcs: ETHEREUM_ENDPOINTS.executionRpcs, consensusRpc: FIRST, consensusFallbackRpcs: [SECOND], checkpoint: data.root }, async (url, init) => {
    const send = async (): Promise<Response> => await reach(url, init)
    return url.startsWith(FIRST) ? await first(url, init, send) : await send()
  }, () => {})
}

describe.skipIf(!LIVE)('the light client with its first beacon server failing, live', () => {
  it('syncs and follows the chain when every large body of the first server stops part way', async () => {
    let cut = 0
    const client = await start(async (_url, init, send) => {
      const response = await send()
      const body = new Uint8Array(await response.arrayBuffer())
      if (body.length <= CUT_AT) return new Response(body, { status: response.status, headers: { 'content-type': 'application/json' } })
      cut++
      return stopped(body, init?.signal)
    })
    const typed = Date.now()
    await until(client, 'synced', 45_000)
    console.log(`[beacon live] synced in ${String(Date.now() - typed)} ms`)
    const before = await head(client)
    await wait(90_000)
    expect(cut, 'bodies were cut').toBeGreaterThan(0)
    expect(client.status().state).toBe('synced')
    const after = await head(client)
    console.log(`[beacon live] stalled bodies: head ${String(before)} then ${String(after)}, ${String(cut)} bodies cut`)
    expect(after).toBeGreaterThan(before)
  }, 240_000)

  it('stays synced while the second server gives it older updates, and goes on once the first answers again', async () => {
    let broken = false
    let refused = 0
    const client = await start(async (url, _init, send) => {
      if (!broken || !url.endsWith('/finality_update')) return await send()
      refused++
      throw new Error('connect ECONNREFUSED')
    })
    await until(client, 'synced', 60_000)
    await wait(15_000)
    const before = await head(client)
    broken = true
    await wait(20_000)
    expect(refused).toBeGreaterThan(0)
    expect(client.status().state).toBe('synced')
    const during = await head(client)
    expect(during).toBeGreaterThanOrEqual(before)
    broken = false
    await wait(40_000)
    expect(client.status().state).toBe('synced')
    const after = await head(client)
    console.log(`[beacon live] older updates: head ${String(before)}, ${String(during)} during, ${String(after)} after; ${String(refused)} requests refused`)
    expect(after).toBeGreaterThan(during)
  }, 240_000)

  it('syncs and follows the chain when the first server says nothing at all, from a block minutes old', async () => {
    const client = await start(async (_url, init) => await new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener('abort', () => { reject(init.signal?.reason) }, { once: true }) }))
    const typed = Date.now()
    await until(client, 'synced', 120_000)
    console.log(`[beacon live] first silent: synced in ${String(Date.now() - typed)} ms, ${JSON.stringify(client.status())}`)
    const before = await head(client)
    // Eight minutes hold a finality step: the head is read all through it.
    const refused: string[] = []
    for (const end = Date.now() + 8 * 60_000; Date.now() < end; await wait(1_000)) await head(client).catch((error: unknown) => { refused.push(`${new Date().toISOString()} ${String(error)}`) })
    const after = await head(client)
    console.log(`[beacon live] first silent: head ${String(before)} then ${String(after)}; ${JSON.stringify(client.status())}; refused: ${refused.join('; ')}`)
    expect(client.status().state).toBe('synced')
    expect(after).toBeGreaterThan(before)
    expect(refused.length).toBeLessThanOrEqual(1)
  }, 15 * 60_000)
})
