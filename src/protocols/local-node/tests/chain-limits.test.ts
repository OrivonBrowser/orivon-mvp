import { describe, expect, it } from 'vitest'
import standard from '../../../standards/official/gnosis-net-0-1.json'
import { MAX_CHAIN_ARG_BYTES, MAX_CHAIN_BODY_CHARS, MAX_CHAIN_CALL_BYTES, MAX_CHAIN_DATA_BYTES, MAX_CHAIN_FILTER_ADDRESSES, MAX_CHAIN_FILTER_TOPICS, chainCallFits } from '../chain-limits.js'

interface Bound { readonly maxBytes?: number, readonly maxItems?: number }
const functions = (standard as unknown as { functions: Record<string, { args: Array<{ type: { fields?: Record<string, { maxBytes?: number }> } & Bound }> }> }).functions

const ADDRESS = '0x4e59b44847b379578588920ca78fbf26c0b4956c'
const HASH = `0x${'ab'.repeat(32)}`

describe('the bounds on a node\'s call for the chain', () => {
  it('are the standard\'s own: the largest datum a call takes, the most addresses and the most topics a filter holds', () => {
    expect(MAX_CHAIN_DATA_BYTES).toBe(functions['call']?.args[0]?.type.fields?.['data']?.maxBytes)
    expect(MAX_CHAIN_DATA_BYTES).toBe(functions['sendRawTransaction']?.args[0]?.type.maxBytes)
    const filter = functions['getLogs']?.args[0]?.type.fields as Record<string, Bound>
    expect(MAX_CHAIN_FILTER_ADDRESSES).toBe(filter['address']?.maxItems)
    expect(MAX_CHAIN_FILTER_TOPICS).toBe(filter['topics']?.maxItems)
  })

  it('leave room, in an argument, a message and the request text, for the largest datum and the small fields that go with it, and no more', () => {
    expect(MAX_CHAIN_ARG_BYTES).toBeGreaterThan(MAX_CHAIN_DATA_BYTES)
    expect(MAX_CHAIN_ARG_BYTES - MAX_CHAIN_DATA_BYTES).toBeLessThanOrEqual(8_192)
    expect(MAX_CHAIN_CALL_BYTES).toBeGreaterThan(MAX_CHAIN_ARG_BYTES)
    expect(MAX_CHAIN_CALL_BYTES - MAX_CHAIN_ARG_BYTES).toBeLessThanOrEqual(8_192)
    expect(MAX_CHAIN_BODY_CHARS).toBeGreaterThan(2 * MAX_CHAIN_DATA_BYTES + 2)
    expect(MAX_CHAIN_BODY_CHARS - 2 * MAX_CHAIN_DATA_BYTES).toBeLessThanOrEqual(8_192)
  })
})

describe('chainCallFits', () => {
  it('accepts the calls the node makes, the largest the standard takes among them', () => {
    expect(chainCallFits([])).toBe(true)
    expect(chainCallFits([ADDRESS, 'latest'])).toBe(true)
    expect(chainCallFits([new Uint8Array(MAX_CHAIN_DATA_BYTES)])).toBe(true)
    expect(chainCallFits([{ from: ADDRESS, to: ADDRESS, gas: 21_000, nonce: 3, gasPrice: HASH, maxFeePerGas: HASH, maxPriorityFeePerGas: HASH, value: HASH, data: new Uint8Array(MAX_CHAIN_DATA_BYTES) }, 'latest'])).toBe(true)
    expect(chainCallFits([{ fromBlock: '0x1', toBlock: '0x400', address: Array.from({ length: MAX_CHAIN_FILTER_ADDRESSES }, () => ADDRESS), topics: [HASH, null, HASH, HASH] }])).toBe(true)
  })

  it('refuses an argument over the bound, whatever it is made of: a string, bytes, or bytes inside an object', () => {
    expect(chainCallFits(['x'.repeat(MAX_CHAIN_ARG_BYTES)])).toBe(true)
    expect(chainCallFits(['x'.repeat(MAX_CHAIN_ARG_BYTES + 1)])).toBe(false)
    expect(chainCallFits([new Uint8Array(MAX_CHAIN_ARG_BYTES)])).toBe(true)
    expect(chainCallFits([new Uint8Array(MAX_CHAIN_ARG_BYTES + 1)])).toBe(false)
    expect(chainCallFits([{ data: new Uint8Array(MAX_CHAIN_ARG_BYTES) }])).toBe(false)
    expect(chainCallFits([{ topics: ['x'.repeat(MAX_CHAIN_ARG_BYTES + 1)] }])).toBe(false)
    expect(chainCallFits([new Float64Array(MAX_CHAIN_ARG_BYTES / 8 + 1)])).toBe(false)
  })

  it('refuses a message over the bound that no argument is over', () => {
    const each = Math.floor(MAX_CHAIN_CALL_BYTES / 2)
    expect(each).toBeLessThan(MAX_CHAIN_ARG_BYTES)
    expect(chainCallFits(['x'.repeat(each), 'y'.repeat(each)])).toBe(true)
    expect(chainCallFits(['x'.repeat(each), 'y'.repeat(each + 8)])).toBe(false)
    expect(chainCallFits(Array.from({ length: 4 }, () => 'z'.repeat(MAX_CHAIN_ARG_BYTES / 2)))).toBe(false)
  })

  it('counts what an object names its fields, not only what they hold', () => {
    const wide: Record<string, string> = {}
    for (let n = 0; n < 60; n++) wide[`${'k'.repeat(3_000)}${String(n)}`] = ''
    expect(chainCallFits([wide])).toBe(false)
  })

  it('refuses a value that cannot be measured to a bound, instead of walking it: a cycle, a deep nest, a long list, many fields, and what a call never carries', () => {
    const cycle: Record<string, unknown> = {}
    cycle['self'] = cycle
    expect(chainCallFits([cycle])).toBe(false)
    let deep: unknown = 'x'
    for (let n = 0; n < 50; n++) deep = [deep]
    expect(chainCallFits([deep])).toBe(false)
    expect(chainCallFits([new Array<string>(10_000_000)])).toBe(false)
    expect(chainCallFits([Array.from({ length: 5_000 }, () => 'a')])).toBe(false)
    const fields: Record<string, number> = {}
    for (let n = 0; n < 5_000; n++) fields[`f${String(n)}`] = n
    expect(chainCallFits([fields])).toBe(false)
    expect(chainCallFits([new Map([['a', 1]])])).toBe(false)
    expect(chainCallFits([new Set([1])])).toBe(false)
    expect(chainCallFits([() => 1])).toBe(false)
    expect(chainCallFits([10n ** 1000n])).toBe(false)
    expect(chainCallFits([Symbol('s')])).toBe(false)
    expect(chainCallFits([new ArrayBuffer(8)])).toBe(false)
    expect(chainCallFits([new (class Odd { x = 1 })()])).toBe(false)
  })

  it('accepts the plain values a call can carry besides text and bytes', () => {
    expect(chainCallFits([1, true, false, null, undefined, { a: null }])).toBe(true)
  })
})
