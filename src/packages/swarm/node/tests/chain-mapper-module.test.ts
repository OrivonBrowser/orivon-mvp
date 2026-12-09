import { describe, expect, it } from 'vitest'
import { checkArgs, checkResult } from '../../../../standards/call-shape.js'
import type { FunctionSpec, StandardModule } from '../../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../../standards/official/index.js'
import { CHAIN_FUNCTIONS, GNOSIS_NET_CODE, answerRpc } from '../chain-mapper.js'
import type { ChainResult } from '../../../../protocols/local-node/protocol.js'

const chain = OFFICIAL_MODULES.find((module: StandardModule) => module.code === GNOSIS_NET_CODE)
const functions = (chain?.functions ?? {}) as Readonly<Record<string, FunctionSpec>>

const ADDRESS = '0x4e59b44847b379578588920ca78fbf26c0b4956c'
const HASH = `0x${'ab'.repeat(32)}`
const request = (method: string, params: unknown[]): string => JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })

/** A request for each method, written as the node's Ant writes them, and an answer the module declares for the function it becomes. */
const CASES: ReadonlyArray<{ method: string, params: unknown[], fn: string, answer: unknown, result: unknown }> = [
  { method: 'eth_chainId', params: [], fn: 'chainId', answer: 100, result: '0x64' },
  { method: 'eth_blockNumber', params: [], fn: 'blockNumber', answer: 45_000_000, result: '0x2aea540' },
  { method: 'eth_getBalance', params: [ADDRESS, 'latest'], fn: 'getBalance', answer: '0x1', result: '0x1' },
  { method: 'eth_getTransactionCount', params: [ADDRESS, '0x10'], fn: 'getTransactionCount', answer: 3, result: '0x3' },
  { method: 'eth_getCode', params: [ADDRESS], fn: 'getCode', answer: new Uint8Array([0x60]), result: '0x60' },
  { method: 'eth_call', params: [{ from: ADDRESS, to: ADDRESS, gas: '0x5208', value: '0x0', nonce: '0x1', data: '0x313ce567' }, 'latest'], fn: 'call', answer: { data: new Uint8Array([1]), revert: null }, result: '0x01' },
  { method: 'eth_getLogs', params: [{ fromBlock: '0x10', toBlock: '0x20', address: [ADDRESS], topics: [HASH, null] }], fn: 'getLogs', answer: [{ address: ADDRESS, topics: [HASH], data: new Uint8Array([2]), blockNumber: 16, transactionHash: HASH, logIndex: 0, removed: false }], result: [{ address: ADDRESS, topics: [HASH], data: '0x02', blockNumber: '0x10', transactionHash: HASH, logIndex: '0x0', removed: false }] },
  { method: 'eth_getTransactionReceipt', params: [HASH], fn: 'getTransactionReceipt', answer: { transactionHash: HASH, blockHash: HASH, blockNumber: 16, status: 1, gasUsed: 21_000, effectiveGasPrice: '0x3b9aca00', contractAddress: null, logs: [] }, result: { transactionHash: HASH, blockHash: HASH, blockNumber: '0x10', status: '0x1', gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', contractAddress: null, logs: [] } },
  { method: 'eth_sendRawTransaction', params: ['0xf86c01'], fn: 'sendRawTransaction', answer: HASH, result: HASH }
]

describe('the mapper against the module of the chain code', () => {
  it('serves exactly the functions the module declares', () => {
    expect(chain).toBeDefined()
    expect([...CHAIN_FUNCTIONS].sort()).toEqual(Object.keys(functions).sort())
  })

  it.each(CASES)('$method becomes a call of $fn whose arguments are the ones the module declares, and an answer of its declared shape is read', async ({ method, params, fn, answer, result }) => {
    const spec = functions[fn] as FunctionSpec
    const asked: Array<{ fn: string, args: readonly unknown[] }> = []
    const response = JSON.parse(await answerRpc(request(method, params), async (name, args) => {
      asked.push({ fn: name, args })
      return { ok: true, value: answer } satisfies ChainResult
    })) as { result?: unknown, error?: unknown }
    expect(asked).toHaveLength(1)
    expect(asked[0]?.fn).toBe(fn)
    expect(checkArgs(spec, asked[0]?.args ?? [])).toMatchObject({ ok: true })
    expect(checkResult(spec, answer)).toMatchObject({ ok: true })
    expect(response.error).toBeUndefined()
    expect(response.result).toEqual(result)
  })

  it('reads a revert of the module\'s `call` as an error, and an answer that names both fields as a refusal', async () => {
    const answered = async (value: unknown): Promise<{ error?: { code: number } }> => JSON.parse(await answerRpc(request('eth_call', [{ to: ADDRESS }]), async () => ({ ok: true, value }))) as { error?: { code: number } }
    expect(checkResult(functions['call'] as FunctionSpec, { data: null, revert: new Uint8Array([1]) })).toMatchObject({ ok: true })
    expect((await answered({ data: null, revert: new Uint8Array([1]) })).error?.code).toBe(3)
    expect((await answered({ data: new Uint8Array(), revert: new Uint8Array([1]) })).error?.code).toBe(-32602)
  })

  it('refuses a log range the module refuses, in the mapper, before the code is asked', async () => {
    const asked: string[] = []
    const response = JSON.parse(await answerRpc(request('eth_getLogs', [{ fromBlock: '0x0', toBlock: '0x1000' }]), async (fn) => { asked.push(fn); return { ok: true, value: [] } })) as { error?: { code: number, message: string } }
    expect(asked).toEqual([])
    expect(response.error?.code).toBe(-32005)
    expect(response.error?.message).toContain('1024')
  })
})
