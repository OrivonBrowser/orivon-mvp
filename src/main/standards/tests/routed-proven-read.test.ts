import { describe, expect, it } from 'vitest'
import { createRoutedProvenRead, ETH_READ_NETWORKS, ethReadNetworkOf } from '../routed-proven-read.js'
import type { StandardRouter } from '../standard-router.js'

type Call = { principal: string, code: string, fn: string, args: readonly unknown[], options: Parameters<StandardRouter['callInternal']>[4] }

function routerAnswering (answer: unknown, calls: Call[] = []): Pick<StandardRouter, 'callInternal'> {
  return { callInternal: async (principal, code, fn, args, options) => { calls.push({ principal, code, fn, args, options }); return answer } }
}

const read = (router: Pick<StandardRouter, 'callInternal'>, options: Partial<Parameters<ReturnType<typeof createRoutedProvenRead>>[2]> = {}) =>
  createRoutedProvenRead(router)('getBalance', ['0xabc', 'latest'], { caller: 'internal:wallet', signal: new AbortController().signal, deadlineMs: 5_000, ...options })

describe('the routed proven read', () => {
  it('asks the read-only code of mainnet as the caller, asking for proof, and keeps what the provider said of the answer', async () => {
    const calls: Call[] = []
    const answer = await read(routerAnswering({ value: '0x1', proven: true, block: 9 }, calls))
    expect(answer).toEqual({ value: '0x1', proven: true, block: 9 })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ principal: 'internal:wallet', code: 'ETH_NET_0_1_READONLY', fn: 'getBalance', args: ['0xabc', 'latest'], options: { proof: 'with' } })
  })

  it('says unproven for an answer the provider did not prove, and names no block', async () => {
    expect(await read(routerAnswering({ value: '0x1', proven: false }))).toEqual({ value: '0x1', proven: false })
  })

  it('asks the code of a test network by its name, and carries the party, the provider and the kind of proof asked', async () => {
    const calls: Call[] = []
    await read(routerAnswering({ value: null, proven: true }, calls), { network: 'sepolia', onBehalfOf: 'https://shop.example', provider: 'node', proof: 'only' })
    await read(routerAnswering({ value: null, proven: true }, calls), { network: 'hoodi' })
    expect(calls.map((call) => call.code)).toEqual(['SEPOLIA_NET_0_1_READONLY', 'HOODI_NET_0_1_READONLY'])
    expect(calls[0]?.options).toMatchObject({ onBehalfOf: 'https://shop.example', provider: 'node', proof: 'only' })
  })

  it('is unavailable when the router answers something that is no proved answer', async () => {
    await expect(read(routerAnswering('0x1'))).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('ends the call when the caller leaves or the deadline comes', async () => {
    const controller = new AbortController()
    const calls: Call[] = []
    await read(routerAnswering({ value: 1, proven: false }, calls), { signal: controller.signal, deadlineMs: 20 })
    const signal = calls[0]?.options.signal
    expect(signal?.aborted).toBe(false)
    controller.abort()
    expect(signal?.aborted).toBe(true)
    const timed: Call[] = []
    await read(routerAnswering({ value: 1, proven: false }, timed), { deadlineMs: 5 })
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(timed[0]?.options.signal?.aborted).toBe(true)
  })

  it('knows each network by its chain id, and no other', () => {
    expect(ethReadNetworkOf(1)).toBe('mainnet')
    expect(ethReadNetworkOf(11155111)).toBe('sepolia')
    expect(ethReadNetworkOf(560048)).toBe('hoodi')
    expect(ethReadNetworkOf(100)).toBeUndefined()
    expect(Object.values(ETH_READ_NETWORKS).map((network) => network.code)).toEqual(['ETH_NET_0_1_READONLY', 'SEPOLIA_NET_0_1_READONLY', 'HOODI_NET_0_1_READONLY'])
  })
})
