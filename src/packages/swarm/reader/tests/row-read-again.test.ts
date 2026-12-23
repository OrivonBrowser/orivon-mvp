// A read that is asked again, after its call ran out of time, goes on from the chunks the first call verified.
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import type { Fetch } from '../../../../protocols/gateways/gateways.js'
import { referenceCid } from '../../library/reference.js'
import { A, bytes, fakeSwarm } from '../../library/tests/swarm.test-helpers.js'
import { buildSite } from '../../../../../test/apps/swarm-gateway/encode.mjs'
import { memoryFeedIndexes } from '../feed-indexes.js'
import { createSwarmRow } from '../row.js'

const context = (signal = new AbortController().signal): IntegrationCallContext => ({ depth: 1, deadlineAt: Infinity, signal, progress: () => {} }) as unknown as IntegrationCallContext
const BODY = Array.from({ length: 6_000 }, (_, at) => `line ${String(at)}`).join('\n')

describe('a second read of the same range', () => {
  it('asks for no chunk the first one verified, and answers the whole range once, in order', async () => {
    const store = new Map<string, Uint8Array>()
    const root = buildSite({ 'index.html': BODY }, store)
    const swarm = fakeSwarm(store)
    // Chunk by chunk, as the node serves them.
    swarm.bytesRoute = false
    const inner = swarm.fetch
    const verified = new Set<string>()
    const asked: string[] = []
    /** How many more chunks the network gives before it stops answering. */
    let given = Number.POSITIVE_INFINITY
    const fetch: Fetch = async (url, init) => {
      asked.push(url)
      // A request with no answer ends only when its caller gives it up.
      if (url.includes('/chunks/') && given-- <= 0) return await new Promise((_resolve, reject) => { init.signal.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true }) })
      const answer = await inner(url, init)
      if (url.includes('/chunks/') && answer.ok) verified.add(url)
      return answer
    }
    const row = createSwarmRow({ fetch, feedIndexes: memoryFeedIndexes(), endpoint: A, limits: { chunkTimeoutMs: 20_000, hedgeDelayMs: 10_000 } })
    const { mountId } = await row.mount(context(), 'bzz', referenceCid(root), 'space') as { mountId: string }
    given = 6
    // The first call runs out of its time, as the browser's deadline cancels it.
    await expect(row.read(context(AbortSignal.timeout(1_000)), mountId, '/index.html', '', 0, 1_048_576)).rejects.toThrow()
    const held = new Set(verified)
    given = Number.POSITIVE_INFINITY
    asked.length = 0
    const answer = await row.read(context(), mountId, '/index.html', '', 0, 1_048_576) as { bytes: Uint8Array }
    expect(held.size).toBeGreaterThan(4)
    expect(asked.filter((url) => held.has(url))).toEqual([])
    expect(answer.bytes).toEqual(bytes(BODY))
  })
})
