// What the reader says of its own work goes through the `log` it is given, which the reader's page gives its console: the browser writes a warning of a hosted page to the log a bug report carries, so a slow or
// failed Swarm load is not silent there. The lines are words and counts: no address and no content.
import { describe, expect, it } from 'vitest'
import { referenceCid } from '../../../../protocols/swarm/reference.js'
import type { NameRecord } from '../../../../protocols/resolution/records.js'
import { A, fakeSwarm } from '../../../../protocols/swarm/tests/swarm.test-helpers.js'
import { buildSite } from '../../../../../test/apps/swarm-gateway/encode.mjs'
import { memoryFeedIndexes } from '../feed-indexes.js'
import { createReader } from '../row.js'
import { swarmContent } from '../../../../protocols/resolution/tests/content-pointers.test-helpers.js'

const BIG_FILE_BYTES = 300_000
const QUICK = { chunkTimeoutMs: 150, feedGuessTimeoutMs: 20, hedgeDelayMs: 10, feedCheckTimeoutMs: 150 }

describe('the Swarm reader saying what it did', () => {
  it('says what a mount and a large file read came to, in the log it was given, naming no address', async () => {
    const store = new Map<string, Uint8Array>()
    const root = buildSite({ 'index.html': '<h1>home</h1>', 'big.js': 'x'.repeat(BIG_FILE_BYTES) }, store)
    const lines: string[] = []
    const reader = createReader({ fetch: fakeSwarm(store).fetch, feedIndexes: memoryFeedIndexes(), endpoint: A, limits: QUICK, log: (line) => { lines.push(line) } })
    const record: NameRecord = { type: 'contenthash', pointer: swarmContent(referenceCid(root)), provenance: { via: 'address' } }
    const site = await reader.gatherer.mount('swarm.eth', [record], undefined, 'space-one')
    const file = await site.open('/big.js')
    let read = 0
    for await (const part of file.body) read += part.length
    expect(read).toBe(BIG_FILE_BYTES)
    expect(lines.filter((line) => line.startsWith('swarm: a site mounted in '))).toHaveLength(1)
    expect(lines.filter((line) => new RegExp(`^swarm: a file read, ${String(BIG_FILE_BYTES)} bytes in \\d+ ms`).test(line))).toHaveLength(1)
    expect(lines.filter((line) => line.includes(root) || line.includes(referenceCid(root)))).toEqual([])
  })

  it('reads the same with no log to say it in', async () => {
    const store = new Map<string, Uint8Array>()
    const root = buildSite({ 'index.html': '<h1>home</h1>' }, store)
    const reader = createReader({ fetch: fakeSwarm(store).fetch, feedIndexes: memoryFeedIndexes(), endpoint: A, limits: QUICK })
    const record: NameRecord = { type: 'contenthash', pointer: swarmContent(referenceCid(root)), provenance: { via: 'address' } }
    const site = await reader.gatherer.mount('swarm.eth', [record], undefined, 'space-one')
    const file = await site.open('/')
    let read = 0
    for await (const part of file.body) read += part.length
    expect(read).toBe('<h1>home</h1>'.length)
  })
})
