import { describe, expect, it } from 'vitest'
import { ChainError } from '../chain.js'
import { useChain } from '../use-chain.js'
import type { Handle } from '../use-chain.js'

const ADDRESS = '0x4F7Dd6D79C1B33b8b30c6D2d5b1A1b9c0A1b9c0A'
const HASH = `0x${'12'.repeat(32)}`
const reply = (value: unknown, proven = true): Promise<unknown> => Promise.resolve({ value, proven })
const refused = (code: string | undefined, message: string): Promise<never> => Promise.reject(Object.assign(new Error(message), code === undefined ? {} : { code }))
const log = { address: ADDRESS, topics: [`0x${'aa'.repeat(32)}`], data: new Uint8Array([1, 2]), blockNumber: 7, transactionHash: HASH, logIndex: 0, removed: false }
const receiptOf = (over: Record<string, unknown> = {}): Promise<unknown> => reply({ blockNumber: 7, logs: [{ address: ADDRESS.toLowerCase(), topics: log.topics, data: new Uint8Array([1, 2]), blockNumber: 7 }], ...over })

describe('the failure of a read through `use`', () => {
  const failing = (code: string | undefined, message: string, signal?: AbortSignal): Promise<unknown> => useChain({ proven: { getBlock: () => refused(code, message) }, reported: {} }, signal === undefined ? {} : { signal }).latest().then(() => undefined, (error: unknown) => error)

  it('is told by the code the browser gave it', async () => {
    expect(await failing('limit', 'x')).toMatchObject({ reason: 'limit' })
    expect(await failing('invalid', 'x')).toMatchObject({ reason: 'invalid' })
    expect(await failing('closed', 'x')).toMatchObject({ reason: 'abandoned' })
    expect(await failing(undefined, 'HTTP 429 Too Many Requests')).toMatchObject({ reason: 'rateLimited' })
    expect(await failing('unavailable', 'connection reset')).toMatchObject({ reason: 'unavailable' })
  })

  it('is an abandoned read when the call has ended, whatever the node said', async () => {
    const controller = new AbortController()
    controller.abort()
    expect(await failing('unavailable', 'connection reset', controller.signal)).toMatchObject({ reason: 'abandoned' })
  })
})

describe('a read asked of a node that must prove', () => {
  it('is no answer when it comes back unproven, and when it comes back with no word on its proof', async () => {
    const chain = useChain({ proven: { getBlock: () => reply({ number: 5, hash: HASH }, false), getStorageAt: () => Promise.resolve({ value: new Uint8Array(32) }) }, reported: {} })
    expect(await chain.latest().catch((error: unknown) => error)).toMatchObject({ reason: 'badAnswer' })
    expect(await chain.getStorageAt(ADDRESS, `0x${'00'.repeat(32)}`, 5).catch((error: unknown) => error)).toMatchObject({ reason: 'badAnswer' })
  })

  it('asks a call without following an offchain lookup, and refuses an answer that asks for one', async () => {
    let options: unknown
    const handle: Handle = { call: (...args) => { options = args[2]; return reply({ data: null, revert: null, offchainLookup: { urls: [] } }) } }
    const error = await useChain({ proven: handle, reported: {} }).call(ADDRESS, '0x01', 5).catch((thrown: unknown) => thrown)
    expect(options).toEqual({ ccipRead: false })
    expect(error).toMatchObject({ reason: 'badAnswer' })
  })
})

describe('the logs of the newest blocks', () => {
  const chainOver = (receipt: () => Promise<unknown>, logs: () => Promise<unknown> = () => reply([log], false)): ReturnType<typeof useChain> => useChain({ proven: { getTransactionReceipt: receipt }, reported: { getLogs: logs } })
  const filter = { fromBlock: 7, toBlock: 7 }

  it('are held proven when a receipt a node proved holds each, at the block the log names', async () => {
    expect(await chainOver(() => receiptOf()).getLogs(filter)).toHaveLength(1)
  })

  it('fail the read when a receipt is for another block, lacks the log, differs in its data, or comes back null', async () => {
    const other = { blockNumber: 8 }
    const lacking = { logs: [] }
    const differing = { logs: [{ address: ADDRESS, topics: log.topics, data: new Uint8Array([9]), blockNumber: 7 }] }
    for (const over of [other, lacking, differing]) expect(await chainOver(() => receiptOf(over)).getLogs(filter).catch((error: unknown) => error), JSON.stringify(over)).toBeInstanceOf(ChainError)
    expect(await chainOver(() => reply(null)).getLogs(filter).catch((error: unknown) => error)).toMatchObject({ reason: 'badAnswer' })
  })

  it('ask one receipt for the logs of one transaction, and none for a range with no log', async () => {
    let asked = 0
    const chain = chainOver(() => { asked++; return receiptOf() }, () => reply([log, { ...log, logIndex: 1 }], false))
    await chain.getLogs(filter).catch(() => undefined)
    expect(asked).toBe(1)
    asked = 0
    expect(await chainOver(() => { asked++; return receiptOf() }, () => reply([], false)).getLogs(filter)).toEqual([])
    expect(asked).toBe(0)
  })

  it('are listed with no receipt when they are the history older than the newest blocks, which is a node\'s word', async () => {
    let asked = 0
    const chain = chainOver(() => { asked++; return receiptOf() })
    expect(await chain.servers?.getLogs(filter)).toHaveLength(1)
    expect(asked).toBe(0)
  })
})
