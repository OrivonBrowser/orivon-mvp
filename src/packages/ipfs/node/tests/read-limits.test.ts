// The node answers only so many requests at once (`config.ts`), so the block reads every reader of the browser holds open at it must fit those places.
import { describe, expect, it } from 'vitest'
import { LOCAL_NODE_CONCURRENCY } from '../../library/gatherer.js'
import { MAX_CALLS_AT_ONCE } from '../../../../integrations/host-protocol.js'
import { NODE_REQUEST_PLACES, nodeArguments } from '../config.js'
import { NAMED_READS_IN_ALL } from '../named-reads.js'
import { NODE_PAGE_READS, READ_BACK_READS } from '../node-reader.js'
import { CALLS_AT_ONCE } from '../provided.js'
import { MAX_MOUNTS } from '../read.js'

describe('the node\'s request places', () => {
  it('hold every block read the browser\'s readers can have open at once', () => {
    expect(LOCAL_NODE_CONCURRENCY + NODE_PAGE_READS + NAMED_READS_IN_ALL + READ_BACK_READS).toBeLessThanOrEqual(NODE_REQUEST_PLACES)
  })

  it('are what the node is started with', () => {
    const args = nodeArguments({ apiPort: 24_242, options: {} })
    expect(args[args.indexOf('--max-concurrent-requests') + 1]).toBe(String(NODE_REQUEST_PLACES))
  })
})

describe('the calls the node\'s page tells the browser it answers at once', () => {
  it('are the file reads and the block and record reads its two gates let run together, and a number the browser takes', () => {
    expect(CALLS_AT_ONCE).toBe(MAX_MOUNTS + NAMED_READS_IN_ALL)
    expect(CALLS_AT_ONCE).toBeLessThanOrEqual(MAX_CALLS_AT_ONCE)
  })
})
