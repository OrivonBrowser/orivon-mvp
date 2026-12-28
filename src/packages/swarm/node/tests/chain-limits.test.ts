import { describe, expect, it } from 'vitest'
import standard from '../../../../standards/official/gnosis-net-0-1.json'
import { MAX_CHAIN_BODY_CHARS, MAX_CHAIN_DATA_BYTES, MAX_CHAIN_FILTER_ADDRESSES, MAX_CHAIN_FILTER_TOPICS } from '../chain-limits.js'

interface Bound { readonly maxBytes?: number, readonly maxItems?: number }
const functions = (standard as unknown as { functions: Record<string, { args: Array<{ type: { fields?: Record<string, { maxBytes?: number }> } & Bound }> }> }).functions

describe('the bounds on a node\'s call for the chain', () => {
  it('are the standard\'s own: the largest datum a call takes, the most addresses and the most topics a filter holds', () => {
    expect(MAX_CHAIN_DATA_BYTES).toBe(functions['call']?.args[0]?.type.fields?.['data']?.maxBytes)
    expect(MAX_CHAIN_DATA_BYTES).toBe(functions['sendRawTransaction']?.args[0]?.type.maxBytes)
    const filter = functions['getLogs']?.args[0]?.type.fields as Record<string, Bound>
    expect(MAX_CHAIN_FILTER_ADDRESSES).toBe(filter['address']?.maxItems)
    expect(MAX_CHAIN_FILTER_TOPICS).toBe(filter['topics']?.maxItems)
  })

  it('leave room, in the request text, for the largest datum written in hexadecimal and the small fields that go with it, and no more', () => {
    expect(MAX_CHAIN_BODY_CHARS).toBeGreaterThan(2 * MAX_CHAIN_DATA_BYTES + 2)
    expect(MAX_CHAIN_BODY_CHARS - 2 * MAX_CHAIN_DATA_BYTES).toBeLessThanOrEqual(8_192)
  })
})
