import { afterEach, describe, expect, it } from 'vitest'
import { RECORDING, attestedAt, loadRecording, replay, saveRecording } from './eth-replay.js'
import type { WebFetch } from '../../../../../protocols/verifier-host/egress.js'
import { heliosClockHeld, resetHeliosClock } from '../clock.js'
import { startHeliosLightClient } from '../light-client.js'

// The real Helios against a recorded mainnet session, with the clock set so that the recording's newest update is new: the
// first beacon server says nothing, the second holds its first update, then its next, and then the first comes back.

const FIRST = 'https://first.replay.example'
const SECOND = 'https://second.replay.example'
const RPC = 'https://rpc.replay.example'
const realNow = Date.now
const originalFetch = globalThis.fetch
const originalWebSocket = globalThis.WebSocket

afterEach(() => {
  resetHeliosClock()
  Date.now = realNow
  globalThis.fetch = originalFetch
  Object.defineProperty(globalThis, 'WebSocket', { value: originalWebSocket, configurable: true, writable: true })
})

/** How long after a new update its block arrives: two reads of the head, and less than a server may be silent. */
const BLOCK_LATE_MS = 1_000
const SILENCE_MS = 2_000

const wait = async (ms: number): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, ms)) }

async function until (what: string, ready: () => boolean | Promise<boolean>, ms: number): Promise<void> {
  const deadline = realNow() + ms
  while (!(await ready())) {
    if (realNow() > deadline) throw new Error(`timed out: ${what}`)
    await wait(500)
  }
}

describe('the light client following a fallback beacon server, on a recorded mainnet session', () => {
  it('syncs from a block minutes old, follows the chain across a finality step, and goes back to its ordinary rule', async () => {
    const recording = await loadRecording()
    const session = replay(recording)
    let firstAnswers = false
    let finalityAsked = 0
    // Replaying, the second update is made 20 s old. Recording it, the clock starts 3 minutes after the first one, held already,
    // and is the present once the light client has synced, so that the next update is not from the future.
    let offset = (RECORDING ? attestedAt(recording, 0) + 180_000 : attestedAt(recording, 1) + 20_000) - realNow()
    Date.now = () => realNow() + offset

    const fetch: WebFetch = async (url, init) => {
      if (init?.method === 'OPTIONS') return new Response(null, { status: 204, headers: { date: new Date(Date.now()).toUTCString() } })
      const { origin, pathname, search } = new URL(url)
      if (origin === FIRST && !firstAnswers) return await new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener('abort', () => { reject(init.signal?.reason) }, { once: true }) })
      if (pathname.endsWith('/finality_update')) finalityAsked++
      const body = typeof init?.body === 'string' ? init.body : new TextDecoder().decode(init?.body as ArrayBuffer | undefined)
      // An execution server that is slow, or limits blocks, gives the new one seconds after the update that names it.
      if (!RECORDING && session.step === 1 && body.includes('eth_getBlockByHash')) await wait(BLOCK_LATE_MS)
      const answer = await session.answer(origin === RPC ? 'rpc' : 'beacon', `${pathname}${search}`, body, 'application/json')
      if (answer === undefined) return new Response('{}', { status: 404 })
      return new Response(Buffer.from(answer.body, 'base64'), { status: answer.status, headers: { 'content-type': answer.type } })
    }
    const client = startHeliosLightClient({ executionRpcs: [RPC], consensusRpc: FIRST, consensusFallbackRpcs: [SECOND], checkpoint: recording.root }, fetch, () => {}, 'direct',
      { syncWaitMs: 60_000, startAfterMs: 0, rpcHedgeMs: 1_000, rpcAttemptTimeoutMs: 10_000, beaconSilenceMs: SILENCE_MS, beaconHedgeMs: 200 })
    const head = async (): Promise<number> => Number(await client.provider.request({ method: 'eth_blockNumber' }))

    await until('synced', () => client.status().state === 'synced', 60_000)
    const status = client.status()
    if (!RECORDING) {
      expect(status).toMatchObject({ state: 'synced' })
      expect(status.state === 'synced' ? status.olderHeadMinutes : undefined).toBeGreaterThanOrEqual(3)
      expect(heliosClockHeld()).toBe(true)
    }
    const first = await head()
    if (RECORDING) offset = 0

    // Finality advances: the second server's next update.
    if (RECORDING) await wait(1_000)
    session.step = 1
    const asked = finalityAsked
    const since = realNow()
    // A name is read at every moment of the step: from the block before until the new one is there, and on past the new one's first minute.
    let last = first
    const readable = async (): Promise<number> => {
      last = await head().catch(async (error: unknown) => {
        if (RECORDING) return last
        // Only the few milliseconds in which Helios checks an update may refuse: the next read answers.
        console.warn(`refused once: ${String(error)}`)
        await wait(100)
        return await head()
      })
      return last
    }
    await until('the head moves on', async () => await readable() > first, RECORDING ? 500_000 : 90_000)
    if (!RECORDING) await until('the new block is past its first minute', async () => await readable() > first && Date.now() > attestedAt(recording, 1) + 90_000, 120_000)
    // Kept here, so that nothing after it can lose the wait for finality.
    if (RECORDING) await saveRecording(recording)
    await wait(24_000)
    // One poll a slot, not a loop, however long finality took to advance.
    expect(finalityAsked - asked).toBeLessThanOrEqual(Math.ceil((realNow() - since) / 12_000) + 6)

    firstAnswers = true
    await until('the clock is let go', () => !heliosClockHeld(), 90_000)
    // The first server gives the same update, which only ages: the ordinary rule is back, and refuses it once over a minute old.
    await until('the ordinary rule is back', async () => await head().then(() => false, (error: unknown) => /seconds behind/.test(String(error))), 120_000)
    expect(session.missing).toEqual([])
    if (RECORDING) await saveRecording(recording)
  }, 900_000)
})
