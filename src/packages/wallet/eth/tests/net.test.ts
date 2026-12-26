import { describe, expect, it } from 'vitest'
import type { CodeHandle, OrivonUse } from '../../../../contracts/index.js'
import { createChainReader, SHARED_READ_MS } from '../net.js'

/** A `use` whose handle answers every read by counting it. */
function counting (): { use: OrivonUse, reads: string[] } {
  const reads: string[] = []
  const handle = new Proxy({}, { get: (_target, name) => name === 'then' ? undefined : async () => { reads.push(String(name)); return reads.length } }) as unknown as CodeHandle
  return { use: (async () => handle) as unknown as OrivonUse, reads }
}

describe('the Ethereum Crypto\'s reads of the chain', () => {
  it('shares the reads that say the same to every caller for a moment, and no other', async () => {
    let clock = 0
    const { use, reads } = counting()
    const read = createChainReader(() => clock)(use)
    await read('chainId', [])
    await read('chainId', [])
    await read('gasPrice', [])
    await read('gasPrice', [])
    await read('getBlock', ['latest'])
    await read('getBlock', ['latest'])
    await read('getTransactionCount', ['0xabc'])
    await read('getTransactionCount', ['0xabc'])
    expect(reads).toEqual(['chainId', 'gasPrice', 'getBlock', 'getTransactionCount', 'getTransactionCount'])
    clock += SHARED_READ_MS
    await read('chainId', [])
    expect(reads.filter((fn) => fn === 'chainId')).toHaveLength(2)
  })

  it('reads the chain number again in the next call, and drops what it kept of another chain', async () => {
    let chain = 1
    const reads: string[] = []
    const handle = { chainId: async () => chain, gasPrice: async () => { reads.push('gasPrice'); return chain } } as unknown as CodeHandle
    const reader = createChainReader(() => 0)
    const call = (): ReturnType<typeof reader> => reader((async () => handle) as unknown as OrivonUse)
    const first = call()
    expect(await first('chainId', [])).toBe(1)
    await first('gasPrice', [])
    chain = 11155111
    const next = call()
    expect(await next('chainId', [])).toBe(11155111)
    expect(await next('gasPrice', [])).toBe(11155111)
    expect(reads).toHaveLength(2)
  })

  it('does not share a block that is not the latest', async () => {
    const { use, reads } = counting()
    const read = createChainReader(() => 0)(use)
    await read('getBlock', ['0x1'])
    await read('getBlock', ['0x1'])
    expect(reads).toEqual(['getBlock', 'getBlock'])
  })

  it('refuses when no node is set to answer, and a function the node does not have', async () => {
    const none = createChainReader(() => 0)((async () => null) as unknown as OrivonUse)
    await expect(none('chainId', [])).rejects.toThrow('no Ethereum node')
    const empty = createChainReader(() => 0)((async () => ({})) as unknown as OrivonUse)
    await expect(empty('chainId', [])).rejects.toThrow('does not answer chainId')
  })

  it('keeps no failed read, so the next one asks again', async () => {
    let failing = true
    const handle = { chainId: async () => { if (failing) throw new Error('down'); return 1 } } as unknown as CodeHandle
    const read = createChainReader(() => 0)((async () => handle) as unknown as OrivonUse)
    await expect(read('chainId', [])).rejects.toThrow('down')
    failing = false
    await expect(read('chainId', [])).resolves.toBe(1)
  })
})
