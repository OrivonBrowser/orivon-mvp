// The reader a keep's read-back goes through: the node has just said it stored the bytes, so a block it does not give ends the read at once, where a read of a site's code is patient with a node
// asked for something the person kept (`LOCAL_NODE_BLOCK_RETRY`, a wait of about half a minute).
import { describe, expect, it } from 'vitest'
import { LOCAL_NODE_BLOCK_RETRY } from '../../../../protocols/ipfs/gatherer.js'
import { buildDag, fakeGateways } from '../../../../protocols/ipfs/tests/dag.test-helpers.js'
import type { Fetch } from '../../../../protocols/gateways/gateways.js'
import { READ_BACK_LIMITS, createReadBackReader } from '../node-reader.js'
import { ipfsContent } from '../../../../protocols/resolution/tests/content-pointers.test-helpers.js'

const NODE = 'http://localhost:24451'
const SPACE = 'a'.repeat(43)

describe('the read-back of a keep', () => {
  it('asks the node once for a block it does not give, and ends unavailable at once', async () => {
    const held = await buildDag({ 'a.txt': 'held' })
    const missing = (await buildDag({ 'b.txt': 'nobody has this' })).root
    const gateways = fakeGateways(held.blocks)
    let asked = 0
    const fetch: Fetch = async (url, init) => {
      asked++
      return await gateways.fetch(url, init)
    }
    const reader = createReadBackReader(fetch, NODE)
    const started = Date.now()
    const mounted = await reader.mount(missing.toString(), [{ type: 'contenthash', pointer: ipfsContent(missing.toString()), provenance: { via: 'address' } }], new AbortController().signal, SPACE)
    await expect(mounted.open('/', undefined, new AbortController().signal)).rejects.toMatchObject({ failure: 'unavailable' })
    expect(asked).toBe(1)
    expect(Date.now() - started).toBeLessThan(LOCAL_NODE_BLOCK_RETRY.waitMs / 2)
  })

  it('holds no patience, where a read of the code of a site has some', () => {
    expect(READ_BACK_LIMITS.blockRetry?.maxRetries).toBe(0)
    expect(LOCAL_NODE_BLOCK_RETRY.maxRetries).toBeGreaterThan(0)
  })
})
