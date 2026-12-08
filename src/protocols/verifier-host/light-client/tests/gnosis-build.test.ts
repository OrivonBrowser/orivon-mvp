import { describe, expect, it, vi } from 'vitest'
import { GnosisProvider, glueOf, startGnosisClient } from '../gnosis-build.js'
import type { ClientOptions } from '../client-factories.js'

const OPTIONS: ClientOptions = { executionRpc: 'https://exec.invalid', consensusRpc: 'https://beacon.invalid', checkpoint: `0x${'ab'.repeat(32)}` }

/** A glue namespace that records what is done with it. */
function fakeGlue (): { namespace: Record<string, unknown>, constructed: unknown[][] } {
  const constructed: unknown[][] = []
  class EthereumClient {
    constructor (...args: unknown[]) { constructed.push(args) }
    chain_id (): number { return 100 }
  }
  return { namespace: { initSync: () => {}, EthereumClient }, constructed }
}

describe('the glue of the package', () => {
  it('starts a client over the two servers and the checkpoint it is given, for Gnosis Chain, from the config database', () => {
    const glue = fakeGlue()
    expect(startGnosisClient(glueOf(glue.namespace), OPTIONS)).toBeInstanceOf(GnosisProvider)
    expect(glue.constructed).toEqual([[OPTIONS.executionRpc, undefined, OPTIONS.consensusRpc, 'gnosis', OPTIONS.checkpoint, 'config']])
  })

  it('is refused when it is not the package: the exports it needs are missing', () => {
    expect(() => glueOf({})).toThrow('index.js does not export initSync and EthereumClient')
  })
})

describe('GnosisProvider', () => {
  function clientOf (methods: Record<string, (...args: unknown[]) => unknown>): { provider: GnosisProvider, calls: Array<[string, unknown[]]> } {
    const calls: Array<[string, unknown[]]> = []
    const client: Record<string, (...args: unknown[]) => unknown> = { chain_id: () => 100 }
    for (const [name, fn] of Object.entries(methods)) client[name] = (...args) => { calls.push([name, args]); return fn(...args) }
    return { provider: new GnosisProvider(client), calls }
  }

  it('answers eth_chainId from the chain the client follows, in hexadecimal', async () => {
    expect(await clientOf({}).provider.request({ method: 'eth_chainId' })).toBe('0x64')
  })

  it('turns a request into a call of the client method, with exactly the parameters it takes', async () => {
    const { provider, calls } = clientOf({ get_balance: async () => '0x10', get_block_number: async () => 5 })
    expect(await provider.request({ method: 'eth_getBalance', params: ['0xabc', 'latest', 'extra'] })).toBe('0x10')
    expect(await provider.request({ method: 'eth_blockNumber', params: ['ignored'] })).toBe(5)
    expect(calls).toEqual([['get_balance', ['0xabc', 'latest']], ['get_block_number', []]])
  })

  it('writes a balance and a count as the JSON-RPC writes them, where the build gives a decimal string and a number', async () => {
    const { provider } = clientOf({ get_balance: async () => '40468937782008762008134346', get_transaction_count: async () => 1 })
    expect(await provider.request({ method: 'eth_getBalance', params: ['0xabc', 'latest'] })).toBe('0x2179a18358ab3f3840e2ca')
    expect(await provider.request({ method: 'eth_getTransactionCount', params: ['0xabc', 'latest'] })).toBe('0x1')
  })

  it('passes every other answer on as the build gave it', async () => {
    const receipt = new Map<string, unknown>([['gasUsed', '0x5208'], ['effectiveGasPrice', '0x3b9aca00'], ['blobGasUsed', '0x20000']])
    const { provider } = clientOf({ get_block_number: async () => '0x2ede17e', get_transaction_receipt: async () => receipt, estimate_gas: async () => '0x5208' })
    expect(await provider.request({ method: 'eth_blockNumber' })).toBe('0x2ede17e')
    expect(await provider.request({ method: 'eth_getTransactionReceipt', params: ['0x1'] })).toEqual({ gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', blobGasUsed: '0x20000' })
    expect(await provider.request({ method: 'eth_estimateGas', params: [{}] })).toBe('0x5208')
  })

  it('passes a missing parameter as undefined, so the client takes its default', async () => {
    const { provider, calls } = clientOf({ call: async () => '0x' })
    await provider.request({ method: 'eth_call', params: [{ to: '0xabc' }] })
    expect(calls[0]).toEqual(['call', [{ to: '0xabc' }, undefined, undefined]])
  })

  it('turns a Map the client answers, nested ones and lists of them included, into plain objects', async () => {
    const receipt = new Map<string, unknown>([['status', '0x1'], ['logs', [new Map([['data', '0x']])]], ['gone', undefined]])
    const { provider } = clientOf({ get_transaction_receipt: async () => receipt, get_logs: async () => [new Map([['a', 1]])], get_transaction_by_hash: async () => undefined })
    expect(await provider.request({ method: 'eth_getTransactionReceipt', params: ['0x1'] })).toEqual({ status: '0x1', logs: [{ data: '0x' }] })
    expect(await provider.request({ method: 'eth_getLogs', params: [{}] })).toEqual([{ a: 1 }])
    expect(await provider.request({ method: 'eth_getTransactionByHash', params: ['0x1'] })).toBeUndefined()
  })

  it('refuses a method it has no call for, in words that name it', async () => {
    await expect(clientOf({}).provider.request({ method: 'eth_sendRawTransaction', params: ['0x'] })).rejects.toThrow('method not supported: eth_sendRawTransaction')
    await expect(clientOf({}).provider.request({ method: 'constructor' })).rejects.toThrow('method not supported: constructor')
  })

  it('throws an Error whose text is the client\'s, whatever it threw', async () => {
    const { provider } = clientOf({ get_code: async () => { throw 'execution reverted' } })
    const failure = await provider.request({ method: 'eth_getCode', params: ['0x1', 'latest'] }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toBe('execution reverted')
  })

  it('shuts the client down and frees it once, and answers nothing afterwards', async () => {
    const shutdown = vi.fn(async () => {})
    const free = vi.fn()
    const provider = new GnosisProvider({ chain_id: () => 100, shutdown, free })
    await provider.destroy()
    await provider.destroy()
    expect(shutdown).toHaveBeenCalledTimes(1)
    expect(free).toHaveBeenCalledTimes(1)
    await expect(provider.request({ method: 'eth_chainId' })).rejects.toThrow('Provider has been shut down')
  })

  it('waits for the client to sync', async () => {
    const wait = vi.fn(async () => {})
    await new GnosisProvider({ chain_id: () => 100, wait_synced: wait }).waitSynced()
    expect(wait).toHaveBeenCalledTimes(1)
  })
})
