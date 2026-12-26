import { describe, expect, it, vi } from 'vitest'
import { CHAIN_FUNCTIONS, GNOSIS_NET_CODE, MAX_LOG_RANGE, answerRpc, requestedMethod } from '../chain-mapper.js'
import type { ChainCall } from '../chain-mapper.js'
import type { ChainResult } from '../../../../protocols/local-node/protocol.js'
import { MAX_CHAIN_BODY_CHARS, MAX_CHAIN_DATA_BYTES, MAX_CHAIN_FILTER_ADDRESSES, MAX_CHAIN_FILTER_TOPICS } from '../chain-limits.js'

interface Seen { fn: string, args: readonly unknown[] }

function rig (answer: ChainResult | ((fn: string, args: readonly unknown[]) => ChainResult | Promise<ChainResult>) = { ok: true, value: null }): { calls: Seen[], call: ChainCall } {
  const calls: Seen[] = []
  return {
    calls,
    call: async (fn, args) => {
      calls.push({ fn, args })
      return typeof answer === 'function' ? await answer(fn, args) : answer
    }
  }
}

const request = (method: string, params?: unknown, id: unknown = 7): string => JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })

async function run (body: string, answer?: Parameters<typeof rig>[0]): Promise<{ response: { jsonrpc: string, id: unknown, result?: unknown, error?: { code: number, message: string, data?: string } }, calls: Seen[] }> {
  const { calls, call } = rig(answer)
  return { response: JSON.parse(await answerRpc(body, call)), calls }
}

const ADDRESS = '0x4e59b44847b379578588920ca78fbf26c0b4956c'
const HASH = `0x${'ab'.repeat(32)}`

describe('the chain code the node is answered from', () => {
  it('is the code of the chain, and every function the node asks has one of the same name', () => {
    expect(GNOSIS_NET_CODE).toBe('GNOSIS_NET_0_1')
    expect([...CHAIN_FUNCTIONS].sort()).toEqual(['blockNumber', 'call', 'chainId', 'getBalance', 'getCode', 'getLogs', 'getTransactionCount', 'getTransactionReceipt', 'sendRawTransaction'])
  })
})

describe('the mapper in a page, which has no Buffer', () => {
  it('reads and writes hexadecimal data with no Buffer', async () => {
    const { calls, call } = rig({ ok: true, value: { data: Uint8Array.of(0, 0xab), revert: null } })
    vi.stubGlobal('Buffer', undefined)
    let answered: string
    try {
      answered = await answerRpc(request('eth_call', [{ to: ADDRESS, data: '0x0001ff' }, 'latest']), call)
    } finally {
      vi.unstubAllGlobals()
    }
    expect((calls[0]?.args[0] as { data: Uint8Array }).data).toEqual(Uint8Array.of(0, 1, 0xff))
    expect(JSON.parse(answered)).toMatchObject({ result: '0x00ab' })
  })
})

describe('a JSON-RPC request becomes a call of the code, and its answer a response', () => {
  it('eth_chainId and eth_blockNumber take no parameters and answer a quantity', async () => {
    const chain = await run(request('eth_chainId', []), { ok: true, value: 100 })
    expect(chain.calls).toEqual([{ fn: 'chainId', args: [] }])
    expect(chain.response).toEqual({ jsonrpc: '2.0', id: 7, result: '0x64' })
    const block = await run(request('eth_blockNumber'), { ok: true, value: 45_000_000 })
    expect(block.calls).toEqual([{ fn: 'blockNumber', args: [] }])
    expect(block.response.result).toBe('0x2aea540')
  })

  it('eth_getBalance answers the quantity as the code spells it, and leaves the block out when there is none', async () => {
    const latest = await run(request('eth_getBalance', [ADDRESS]), { ok: true, value: '0xde0b6b3a7640000' })
    expect(latest.calls).toEqual([{ fn: 'getBalance', args: [ADDRESS] }])
    expect(latest.response.result).toBe('0xde0b6b3a7640000')
    const pinned = await run(request('eth_getBalance', [ADDRESS, '0x10']), { ok: true, value: '0x0' })
    expect(pinned.calls).toEqual([{ fn: 'getBalance', args: [ADDRESS, '0x10'] }])
  })

  it('eth_getTransactionCount passes a block tag as it came and answers a quantity', async () => {
    const { calls, response } = await run(request('eth_getTransactionCount', [ADDRESS, 'pending']), { ok: true, value: 3 })
    expect(calls).toEqual([{ fn: 'getTransactionCount', args: [ADDRESS, 'pending'] }])
    expect(response.result).toBe('0x3')
  })

  it('eth_getCode answers bytes as hexadecimal', async () => {
    const { calls, response } = await run(request('eth_getCode', [ADDRESS, 'latest']), { ok: true, value: new Uint8Array([0x60, 0x80]) })
    expect(calls).toEqual([{ fn: 'getCode', args: [ADDRESS, 'latest'] }])
    expect(response.result).toBe('0x6080')
  })

  it('eth_call becomes a transaction in the code\'s spelling: gas and nonce as integers, data as bytes', async () => {
    const { calls, response } = await run(request('eth_call', [{ from: ADDRESS, to: ADDRESS, data: '0x70a08231', gas: '0x5208', nonce: '0x1', value: '0x0' }, 'latest']), { ok: true, value: { data: new Uint8Array([0, 1]), revert: null } })
    expect(calls).toEqual([{ fn: 'call', args: [{ from: ADDRESS, to: ADDRESS, data: new Uint8Array([0x70, 0xa0, 0x82, 0x31]), gas: 0x5208, nonce: 1, value: '0x0' }, 'latest'] }])
    expect(response.result).toBe('0x0001')
  })

  it('eth_call reads `input` as `data`, and refuses a field the code has no place for', async () => {
    const input = await run(request('eth_call', [{ to: ADDRESS, input: '0x01' }]), { ok: true, value: { data: new Uint8Array(), revert: null } })
    expect(input.calls[0]?.args).toEqual([{ to: ADDRESS, data: new Uint8Array([1]) }])
    const extra = await run(request('eth_call', [{ to: ADDRESS, chainId: '0x64' }]))
    expect(extra.calls).toEqual([])
    expect(extra.response.error?.code).toBe(-32602)
  })

  it('a revert is an error with geth\'s code, its data, and its reason when it is an ordinary one', async () => {
    const reason = 'invalid signature'
    const abi = `0x08c379a0${'20'.padStart(64, '0')}${reason.length.toString(16).padStart(64, '0')}${Buffer.from(reason).toString('hex').padEnd(64, '0')}`
    const reverted = await run(request('eth_call', [{ to: ADDRESS }]), { ok: true, value: { data: null, revert: Uint8Array.from(Buffer.from(abi.slice(2), 'hex')) } })
    expect(reverted.response.error).toEqual({ code: 3, message: 'execution reverted: invalid signature', data: abi })
    const bare = await run(request('eth_call', [{ to: ADDRESS }]), { ok: true, value: { data: null, revert: new Uint8Array([1, 2]) } })
    expect(bare.response.error).toEqual({ code: 3, message: 'execution reverted', data: '0x0102' })
  })

  it('a call answer that names no field, or two, is refused as not the declared shape', async () => {
    expect((await run(request('eth_call', [{ to: ADDRESS }]), { ok: true, value: { data: null, revert: null } })).response.error?.code).toBe(-32602)
    expect((await run(request('eth_call', [{ to: ADDRESS }]), { ok: true, value: { data: new Uint8Array(), revert: new Uint8Array() } })).response.error?.code).toBe(-32602)
  })

  it('eth_getLogs reads one address as a list, keeps null topics, and answers each log with quantities and hexadecimal', async () => {
    const filter = { address: ADDRESS, fromBlock: '0x10', toBlock: '0x20', topics: [HASH, null] }
    const log = { address: ADDRESS, topics: [HASH], data: new Uint8Array([9]), blockNumber: 17, transactionHash: HASH, logIndex: 2, removed: false }
    const { calls, response } = await run(request('eth_getLogs', [filter]), { ok: true, value: [log] })
    expect(calls).toEqual([{ fn: 'getLogs', args: [{ address: [ADDRESS], fromBlock: '0x10', toBlock: '0x20', topics: [HASH, null] }] }])
    expect(response.result).toEqual([{ address: ADDRESS, topics: [HASH], data: '0x09', blockNumber: '0x11', transactionHash: HASH, logIndex: '0x2', removed: false }])
  })

  it('eth_getLogs with no block says the latest, and refuses a topic that is a list or a block hash', async () => {
    const open = await run(request('eth_getLogs', [{ address: [ADDRESS] }]), { ok: true, value: [] })
    expect(open.calls[0]?.args).toEqual([{ address: [ADDRESS], fromBlock: 'latest', toBlock: 'latest' }])
    expect(open.response.result).toEqual([])
    expect((await run(request('eth_getLogs', [{ topics: [[HASH]] }]))).response.error?.code).toBe(-32602)
    expect((await run(request('eth_getLogs', [{ blockHash: HASH }]))).response.error?.code).toBe(-32602)
  })

  it(`eth_getLogs over ${String(MAX_LOG_RANGE)} blocks is refused with a limit, in words that make the node narrow its window, and never reaches the code`, async () => {
    const wide = await run(request('eth_getLogs', [{ fromBlock: '0x0', toBlock: `0x${MAX_LOG_RANGE.toString(16)}` }]))
    expect(wide.calls).toEqual([])
    expect(wide.response.error?.code).toBe(-32005)
    expect(wide.response.error?.message).toMatch(/limit/)
    expect(wide.response.error?.message).toMatch(/range/)
    const edge = await run(request('eth_getLogs', [{ fromBlock: '0x1', toBlock: `0x${MAX_LOG_RANGE.toString(16)}` }]), { ok: true, value: [] })
    expect(edge.calls).toHaveLength(1)
    const tags = await run(request('eth_getLogs', [{ fromBlock: '0x0', toBlock: 'latest' }]), { ok: true, value: [] })
    expect(tags.calls).toHaveLength(1)
  })

  it('eth_getTransactionReceipt answers null for a transaction not mined, and a receipt with quantities otherwise', async () => {
    const none = await run(request('eth_getTransactionReceipt', [HASH]), { ok: true, value: null })
    expect(none.calls).toEqual([{ fn: 'getTransactionReceipt', args: [HASH] }])
    expect(none.response.result).toBeNull()
    const receipt = { transactionHash: HASH, blockHash: HASH, blockNumber: 30, status: 1, gasUsed: 21_000, effectiveGasPrice: '0x3b9aca00', contractAddress: null, logs: [] }
    const mined = await run(request('eth_getTransactionReceipt', [HASH]), { ok: true, value: receipt })
    expect(mined.response.result).toEqual({ transactionHash: HASH, blockHash: HASH, blockNumber: '0x1e', status: '0x1', gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', contractAddress: null, logs: [] })
    const unknown = await run(request('eth_getTransactionReceipt', [HASH]), { ok: true, value: { ...receipt, status: null } })
    expect((unknown.response.result as Record<string, unknown>)['status']).toBeUndefined()
  })

  it('eth_sendRawTransaction hands the code the transaction as bytes, once, and answers its hash', async () => {
    const { calls, response } = await run(request('eth_sendRawTransaction', ['0x02f8']), { ok: true, value: HASH })
    expect(calls).toEqual([{ fn: 'sendRawTransaction', args: [new Uint8Array([0x02, 0xf8])] }])
    expect(response.result).toBe(HASH)
  })

  it('echoes the id of the request, a string one included, and answers null for a request with none', async () => {
    expect((await run(request('eth_blockNumber', [], 'a-1'), { ok: true, value: 1 })).response.id).toBe('a-1')
    expect((await run(JSON.stringify({ jsonrpc: '2.0', method: 'eth_blockNumber', params: [] }), { ok: true, value: 1 })).response.id).toBeNull()
  })
})

describe('what is not served', () => {
  it('refuses any other method, naming it, and asks the code nothing', async () => {
    for (const method of ['eth_getStorageAt', 'eth_gasPrice', 'eth_estimateGas', 'eth_getBlockByNumber', 'eth_subscribe', 'web3_clientVersion', 'toString', '__proto__']) {
      const { response, calls } = await run(request(method, []))
      expect(calls, method).toEqual([])
      expect(response.error?.code, method).toBe(-32601)
    }
  })

  it('refuses a batch with one error, never an array', async () => {
    const { response, calls } = await run(JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }]))
    expect(calls).toEqual([])
    expect(response.error?.code).toBe(-32600)
    expect(response.id).toBeNull()
  })

  it('refuses text that is not JSON, and JSON that is not a request', async () => {
    expect((await run('{"jsonrpc":')).response.error?.code).toBe(-32700)
    for (const body of ['null', '3', '"eth_blockNumber"', '{}', '{"method":3}']) expect((await run(body)).response.error?.code, body).toBe(-32600)
  })

  it('refuses parameters of the wrong count or kind, and a quantity or data that is not one', async () => {
    const bad: Array<[string, unknown]> = [
      ['eth_blockNumber', [1]], ['eth_getBalance', []], ['eth_getBalance', [ADDRESS, 'latest', 1]], ['eth_getBalance', [5]], ['eth_getBalance', [ADDRESS, { blockNumber: '0x1' }]],
      ['eth_getBalance', {}], ['eth_call', ['0x00']], ['eth_call', [{ gas: '12' }]], ['eth_call', [{ data: '0x1' }]], ['eth_call', [{ nonce: '0x20000000000000' }]],
      ['eth_sendRawTransaction', ['02f8']], ['eth_sendRawTransaction', [[1]]], ['eth_getTransactionReceipt', []], ['eth_getLogs', []], ['eth_getLogs', ['x']]
    ]
    for (const [method, params] of bad) {
      const { response, calls } = await run(request(method, params))
      expect(calls, `${method} ${JSON.stringify(params)}`).toEqual([])
      expect(response.error?.code, `${method} ${JSON.stringify(params)}`).toBe(-32602)
    }
  })
})

describe('a call that fails is an error in words, and never the code that makes the node replay', () => {
  it('carries the failure\'s code in words, with a JSON-RPC code of its own', async () => {
    const codes: Record<string, number> = { unavailable: -32002, timeout: -32002, closed: -32002, denied: -32003, limit: -32005, invalid: -32602 }
    for (const [failure, code] of Object.entries(codes)) {
      const { response } = await run(request('eth_blockNumber', []), { ok: false, failure: failure as 'unavailable' })
      expect(response.error?.code, failure).toBe(code)
      expect(response.error?.message.startsWith(`${failure}:`), failure).toBe(true)
    }
  })

  it('answers a failure the node would read as a range or limit only when a range or a limit is the matter', async () => {
    const words = async (failure: 'unavailable' | 'timeout' | 'denied' | 'invalid' | 'closed'): Promise<string> => (await run(request('eth_blockNumber', []), { ok: false, failure })).response.error?.message ?? ''
    for (const failure of ['unavailable', 'timeout', 'denied', 'invalid', 'closed'] as const) expect(await words(failure), failure).not.toMatch(/range|limit|exceed|too large|more than/i)
  })

  it('reads a call that throws, or a failure it does not know, as unavailable', async () => {
    const thrown = await run(request('eth_blockNumber', []), () => { throw new Error('the router fell over') })
    expect(thrown.response.error?.message.startsWith('unavailable:')).toBe(true)
    const odd = await run(request('eth_blockNumber', []), { ok: false, failure: 'melted' as 'unavailable' })
    expect(odd.response.error?.message.startsWith('unavailable:')).toBe(true)
  })

  it('refuses an answer that is not the declared shape, as invalid', async () => {
    const shapes: Array<[string, unknown, unknown]> = [
      ['eth_blockNumber', [], '0x1'], ['eth_blockNumber', [], -1], ['eth_getBalance', [ADDRESS], 5], ['eth_getCode', [ADDRESS], '0x00'],
      ['eth_getLogs', [{}], {}], ['eth_getLogs', [{}], [{ address: ADDRESS }]], ['eth_getTransactionReceipt', [HASH], 'nope'], ['eth_sendRawTransaction', ['0x00'], 5]
    ]
    for (const [method, params, value] of shapes) {
      const { response } = await run(request(method, params), { ok: true, value })
      expect(response.error?.code, `${method} ${JSON.stringify(value)}`).toBe(-32602)
      expect(response.error?.message.startsWith('invalid:'), method).toBe(true)
    }
  })

  it('never answers -32000, whatever the request or the failure', async () => {
    const codes: unknown[] = []
    const failures = ['unavailable', 'timeout', 'denied', 'limit', 'invalid', 'closed'] as const
    const bodies = [request('eth_blockNumber', []), request('eth_sendRawTransaction', ['0x01']), request('eth_getLogs', [{ fromBlock: '0x0', toBlock: '0xfffff' }]), request('eth_gasPrice', []), '[]', 'x', request('eth_call', [1])]
    for (const body of bodies) {
      for (const failure of failures) codes.push((await run(body, { ok: false, failure })).response.error?.code)
      codes.push((await run(body, { ok: true, value: {} })).response.error?.code)
    }
    expect(codes.length).toBeGreaterThan(40)
    expect(codes).not.toContain(-32000)
  })
})

describe('a request is asked of the code once', () => {
  it('asks eth_sendRawTransaction once even when the code fails, so the node is never made to send it twice', async () => {
    for (const answer of [{ ok: false, failure: 'unavailable' }, { ok: false, failure: 'timeout' }, { ok: true, value: HASH }] as ChainResult[]) {
      const { calls } = await run(request('eth_sendRawTransaction', ['0x02f8']), answer)
      expect(calls).toHaveLength(1)
    }
  })

  it('names the method of a request, and none for text that is not one request', () => {
    expect(requestedMethod(request('eth_sendRawTransaction', ['0x']))).toBe('eth_sendRawTransaction')
    expect(requestedMethod('[]')).toBeUndefined()
    expect(requestedMethod('not json')).toBeUndefined()
  })
})

describe('a request over a bound is refused before it becomes a call, so nothing larger than the standard takes is ever posted', () => {
  const hex = (bytes: number): string => `0x${'ab'.repeat(bytes)}`

  it('takes data and a transaction of the most bytes the standard allows, and refuses one byte more, for eth_call and eth_sendRawTransaction', async () => {
    const call = await run(request('eth_call', [{ to: ADDRESS, data: hex(MAX_CHAIN_DATA_BYTES) }, 'latest']))
    expect(call.calls).toHaveLength(1)
    expect((call.calls[0]?.args[0] as { data: Uint8Array }).data.byteLength).toBe(MAX_CHAIN_DATA_BYTES)
    for (const request_ of [request('eth_call', [{ to: ADDRESS, data: hex(MAX_CHAIN_DATA_BYTES + 1) }]), request('eth_call', [{ to: ADDRESS, input: hex(MAX_CHAIN_DATA_BYTES + 1) }]), request('eth_sendRawTransaction', [hex(MAX_CHAIN_DATA_BYTES + 1)])]) {
      const refused = await run(request_)
      expect(refused.calls).toEqual([])
      expect(refused.response.error).toMatchObject({ code: -32602, message: expect.stringContaining('bytes') as unknown })
    }
    expect((await run(request('eth_sendRawTransaction', [hex(MAX_CHAIN_DATA_BYTES)]), { ok: true, value: HASH })).calls).toHaveLength(1)
  })

  it('takes a filter of the most addresses and the most topics the standard allows, and refuses one more of either', async () => {
    const addresses = (count: number): string[] => Array.from({ length: count }, () => ADDRESS)
    const topics = (count: number): string[] => Array.from({ length: count }, () => HASH)
    const ok = await run(request('eth_getLogs', [{ fromBlock: '0x1', toBlock: '0x2', address: addresses(MAX_CHAIN_FILTER_ADDRESSES), topics: topics(MAX_CHAIN_FILTER_TOPICS) }]), { ok: true, value: [] })
    expect(ok.calls).toHaveLength(1)
    const tooManyAddresses = await run(request('eth_getLogs', [{ address: addresses(MAX_CHAIN_FILTER_ADDRESSES + 1) }]))
    expect(tooManyAddresses.calls).toEqual([])
    expect(tooManyAddresses.response.error).toMatchObject({ code: -32602, message: expect.stringContaining('addresses') as unknown })
    const tooManyTopics = await run(request('eth_getLogs', [{ topics: topics(MAX_CHAIN_FILTER_TOPICS + 1) }]))
    expect(tooManyTopics.calls).toEqual([])
    expect(tooManyTopics.response.error).toMatchObject({ code: -32602, message: expect.stringContaining('topics') as unknown })
  })

  it('refuses a request text over the bound without reading it, in the words of a call that is not accepted, and takes one of exactly the bound', async () => {
    const framed = (pad: number): string => `{"jsonrpc":"2.0","id":3,"method":"eth_blockNumber","params":[],"pad":"${'x'.repeat(pad)}"}`
    const room = MAX_CHAIN_BODY_CHARS - framed(0).length
    const refused = await run(framed(room + 1))
    expect(refused.calls).toEqual([])
    expect(refused.response).toEqual({ jsonrpc: '2.0', id: null, error: { code: -32602, message: 'invalid: the call is not one the chain source accepts' } })
    expect(framed(room)).toHaveLength(MAX_CHAIN_BODY_CHARS)
    expect((await run(framed(room), { ok: true, value: 1 })).calls).toHaveLength(1)
  })
})
