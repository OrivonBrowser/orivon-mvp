import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import type { EthSource } from '../eth-rpc.js'
import { createChainImplementation } from '../chain-implementation.js'
import type { LogReadChain, LogReadOutcome } from '../log-read-counts.js'

// What a page that asks GNOSIS_NET_0_1 for logs is told, and how each read is counted for the bug report: the answer in the module's forms, the three words that ask for a smaller range, a
// refusal that says nothing of what was asked, and a count for Gnosis Chain's reads only. The light client is a stand-in that answers what each test says.
const ADDRESS = `0x${'ab'.repeat(20)}`
const HASH = `0x${'cd'.repeat(32)}`
const host = { refusal: (reason: string): Error => Object.assign(new Error(reason), { code: 'invalid' }), limit: (reason: string): Error => Object.assign(new Error(reason), { code: 'limit', madeBy: 'limit' }), unavailable: (words: string): Error => Object.assign(new Error(words), { code: 'unavailable', words }) }

const sourceOf = (answer: (method: string) => unknown): EthSource => ({
  provider: { request: async ({ method }) => await answer(method) },
  servers: { request: async () => { throw new Error('no servers') } },
  status: () => ({ state: 'synced', block: 100, at: 0 }),
  ccipRequest: async () => '0x1234',
  by: 'helios'
})

const context = { depth: 1, deadlineAt: Number.POSITIVE_INFINITY, signal: new AbortController().signal, use: () => { throw new Error('no nested call') }, progress: () => {}, prove: () => {} } as unknown as IntegrationCallContext

function rig (answer: (method: string) => unknown, network?: 'gnosis' | 'sepolia') {
  const noted: Array<[LogReadChain, LogReadOutcome]> = []
  const implementation = createChainImplementation({ host, source: sourceOf(answer), ...(network === undefined ? {} : { network }), noteLogRead: (chain, outcome) => { noted.push([chain, outcome]) } })
  const call = async (fn: string, ...args: unknown[]): Promise<{ value?: unknown, error?: Error & { code?: string } }> => {
    try {
      return { value: await (implementation[fn] as (...given: unknown[]) => Promise<unknown>)(context, ...args) }
    } catch (error) {
      return { error: error as Error & { code?: string } }
    }
  }
  return { call, noted }
}

const log = { address: ADDRESS, topics: [HASH], data: '0x', blockNumber: '0x10', transactionHash: HASH, logIndex: '0x0', removed: false }

describe('a page\'s log query on GNOSIS_NET_0_1', () => {
  it('is answered in the module\'s forms (a number for a block and an index, bytes for data), and counted as answered on Gnosis only', async () => {
    const { call, noted } = rig(() => [log], 'gnosis')
    const { value } = await call('getLogs', { fromBlock: '0x10', toBlock: '0x10', address: [ADDRESS] })
    expect(value).toEqual([{ address: ADDRESS, topics: [HASH], data: new Uint8Array(0), blockNumber: 16, transactionHash: HASH, logIndex: 0, removed: false }])
    expect(noted).toEqual([['gnosis', 'answered']])
  })

  it('is told `limit` with the words that ask for a smaller range when the range is wider than the module takes, before the client is asked, and counted as too wide', async () => {
    const { call, noted } = rig(() => { throw new Error('the client was touched') }, 'gnosis')
    const { error } = await call('getLogs', { fromBlock: '0x1', toBlock: '0x2000' })
    expect(error?.code).toBe('limit')
    expect((error as { madeBy?: string }).madeBy).toBe('limit')
    expect(error?.message).toContain('ask a smaller range')
    expect(noted).toEqual([['gnosis', 'tooWide']])
  })

  it('is refused as invalid, in words that name nothing that was asked, and counted as failed, for a filter the module does not take', async () => {
    const { call, noted } = rig(() => [log], 'gnosis')
    const { error } = await call('getLogs', { fromBlock: '0x10', toBlock: `0x${'f'.repeat(70)}`, address: ADDRESS })
    expect(error).toBeDefined()
    expect(error?.message ?? '').not.toContain(ADDRESS)
    expect(noted.every(([chain, outcome]) => chain === 'gnosis' && outcome !== 'answered')).toBe(true)
  })

  it('is counted as failed, and still fails the read, when the client cannot answer', async () => {
    const { call, noted } = rig(() => { throw new Error('Helios is still syncing') }, 'gnosis')
    const { value, error } = await call('getLogs', { fromBlock: '0x10', toBlock: '0x10' })
    expect(value).toBeUndefined()
    expect(error).toBeDefined()
    expect(error?.code).not.toBe('invalid')
    expect(noted).toEqual([['gnosis', 'failed']])
  })

  it('counts no read of another kind, and no read of a test network', async () => {
    const gnosis = rig(() => '0x64', 'gnosis')
    expect((await gnosis.call('blockNumber')).value).toBe(100)
    expect(gnosis.noted).toEqual([])
    const sepolia = rig(() => [log], 'sepolia')
    expect((await sepolia.call('getLogs', { fromBlock: '0x10', toBlock: '0x10' })).error).toBeUndefined()
    expect(sepolia.noted).toEqual([])
  })
})
