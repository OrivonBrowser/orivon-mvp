import { describe, expect, it } from 'vitest'
import { ResolutionError } from '../../resolution/records.js'
import { NodeCallFailed } from '../node-asker.js'
import type { NodeAsker, NodeCall } from '../node-asker.js'
import { ethNodeProvider } from '../eth-node-provider.js'

const node = { handle: 'n1', name: 'dRPC', onBehalfOf: 'load of bisq.eth' }
const TO = '0x00000000000000000000000000000000000000c1'
const providerOf = (asker: NodeAsker): ReturnType<typeof ethNodeProvider> => ethNodeProvider(node, asker)

function asking (answer: (call: NodeCall, signal: AbortSignal | undefined) => unknown): { asker: NodeAsker, asked: NodeCall[] } {
  const asked: NodeCall[] = []
  return {
    asked,
    asker: {
      ask: async (call, signal) => { asked.push(call); return await Promise.resolve(answer(call, signal)) },
      reply: () => {},
      progress: () => {}
    }
  }
}

describe('a node main reaches, seen as the provider the ENS resolver reads through', () => {
  it('asks for the newest block with getBlock, and answers it as a JSON-RPC server does', async () => {
    const { asker, asked } = asking(() => ({ number: 255 }))
    const provider = ethNodeProvider(node, asker)
    await expect(provider.request({ method: 'eth_getBlockByNumber', params: ['latest', false] })).resolves.toEqual({ number: '0xff' })
    expect(asked).toEqual([{ fn: 'getBlock', args: ['latest'], provider: 'n1', onBehalfOf: 'load of bisq.eth', deadlineMs: expect.any(Number), proof: expect.any(Function) }])
  })

  it('proves only what the node said it proved of every answer it gave, and nothing before it has answered', async () => {
    const said: boolean[] = []
    const { asker } = asking((call) => { call.proof?.({ proven: said.shift() ?? false }); return { number: 1 } })
    const provider = ethNodeProvider(node, asker)
    expect(provider.proven).toBe(false)
    said.push(true, true)
    await provider.request({ method: 'eth_getBlockByNumber', params: ['latest', false] })
    await provider.request({ method: 'eth_getBlockByNumber', params: ['latest', false] })
    expect(provider.proven).toBe(true)
    await provider.request({ method: 'eth_getBlockByNumber', params: ['latest', false] })
    expect(provider.proven).toBe(false)
  })

  it('refuses a block that is no number', async () => {
    for (const number of [undefined, -1, 1.5, '0x1', Number.MAX_SAFE_INTEGER + 2]) {
      const provider = ethNodeProvider(node, asking(() => ({ number })).asker)
      await expect(provider.request({ method: 'eth_getBlockByNumber', params: ['latest', false] }), String(number)).rejects.toMatchObject({ failure: 'unavailable' })
    }
  })

  it('asks for a call with the transaction as bytes, the block named, and whether the node is to follow a lookup', async () => {
    const { asker, asked } = asking(() => ({ data: new Uint8Array([1, 2]) }))
    const provider = ethNodeProvider(node, asker)
    await expect(provider.request({ method: 'eth_call', params: [{ to: TO, data: '0x0a0b', value: '0x1' }, '0x10'], ccipRead: true })).resolves.toBe('0x0102')
    await provider.request({ method: 'eth_call', params: [{ to: TO, data: '0x0a0b' }, 'latest'] })
    expect(asked[0]).toMatchObject({ fn: 'call', args: [{ to: TO, data: new Uint8Array([10, 11]) }, '0x10', { ccipRead: true }] })
    expect(asked[1]).toMatchObject({ fn: 'call', args: [{ to: TO, data: new Uint8Array([10, 11]) }, 'latest', { ccipRead: false }] })
  })

  it('leaves out of the transaction everything the module does not declare', async () => {
    const { asker, asked } = asking(() => ({ data: new Uint8Array() }))
    await providerOf(asker).request({ method: 'eth_call', params: [{ to: TO, data: '0x00', gas: '0x1', value: '0x2', evil: 1 }, 'latest'] })
    expect(Object.keys((asked[0]?.args[0] ?? {}) as object).sort()).toEqual(['data', 'to'])
  })

  it.each([
    ['an ordinary revert', { revert: new Uint8Array([0x08, 0xc3]) }, '0x08c3'],
    ['an offchain lookup the node was told not to follow', { offchainLookup: new Uint8Array([0x55, 0x6f, 0x18, 0x30]) }, '0x556f1830']
  ])('throws %s as the JSON-RPC error with the code 3 and the data, as a server reverts', async (_what, answer, data) => {
    const provider = providerOf(asking(() => answer).asker)
    await expect(provider.request({ method: 'eth_call', params: [{ to: TO, data: '0x00' }, 'latest'] })).rejects.toMatchObject({ code: 3, data })
  })

  it('refuses an answer that is none of data, revert and offchainLookup', async () => {
    for (const answer of [{}, null, 'text', { data: 'text' }]) {
      const provider = providerOf(asking(() => answer).asker)
      await expect(provider.request({ method: 'eth_call', params: [{ to: TO, data: '0x00' }, 'latest'] })).rejects.toMatchObject({ failure: 'unavailable' })
    }
  })

  it('names the node in the words of a failure, and tells a timeout from any other', async () => {
    const timed = ethNodeProvider(node, asking(() => { throw new NodeCallFailed('timeout', 'late') }).asker)
    await expect(timed.request({ method: 'eth_getBlockByNumber', params: ['latest'] })).rejects.toMatchObject({ failure: 'unavailable', message: 'your Ethereum node, dRPC, did not answer in time' })
    const refused = ethNodeProvider(node, asking(() => { throw new NodeCallFailed('unavailable', 'no') }).asker)
    const failure = await refused.request({ method: 'eth_getBlockByNumber', params: ['latest'] }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ResolutionError)
    expect((failure as ResolutionError).message).toBe('your Ethereum node, dRPC, could not answer')
  })

  it('lets the reason of a caller that gave up through as it is', async () => {
    const stopped = new AbortController()
    const reason = new Error('the load ended')
    const provider = ethNodeProvider(node, asking(() => { stopped.abort(reason); throw reason }).asker)
    await expect(provider.request({ method: 'eth_getBlockByNumber', params: ['latest'], signal: stopped.signal })).rejects.toBe(reason)
  })

  it('gives the call the time its caller has left, and a default when it names none', async () => {
    const { asker, asked } = asking(() => ({ number: 1 }))
    const provider = ethNodeProvider(node, asker)
    await provider.request({ method: 'eth_getBlockByNumber', params: ['latest'], deadlineAt: Date.now() + 3_000 })
    await provider.request({ method: 'eth_getBlockByNumber', params: ['latest'] })
    expect(asked[0]?.deadlineMs).toBeGreaterThan(2_000)
    expect(asked[0]?.deadlineMs).toBeLessThanOrEqual(3_000)
    expect(asked[1]?.deadlineMs).toBe(15_000)
  })

  it('asks for the code at an address with getCode, at the block named, and answers it as hex', async () => {
    const { asker, asked } = asking(() => new Uint8Array([0, 0xab, 0xcd]))
    const provider = providerOf(asker)
    await expect(provider.request({ method: 'eth_getCode', params: [TO, '0x10'] })).resolves.toBe('0x00abcd')
    await provider.request({ method: 'eth_getCode', params: [TO] })
    expect(asked[0]).toMatchObject({ fn: 'getCode', args: [TO, '0x10'], provider: 'n1', onBehalfOf: 'load of bisq.eth' })
    expect(asked[1]).toMatchObject({ fn: 'getCode', args: [TO, 'latest'] })
  })

  it('answers an address with no code as 0x, as a server does', async () => {
    await expect(providerOf(asking(() => new Uint8Array()).asker).request({ method: 'eth_getCode', params: [TO, 'latest'] })).resolves.toBe('0x')
  })

  it('asks for a storage word with getStorageAt, the slot before the block', async () => {
    const { asker, asked } = asking(() => new Uint8Array(32).fill(1))
    await expect(providerOf(asker).request({ method: 'eth_getStorageAt', params: [TO, `0x${'00'.repeat(32)}`, '0x10'] })).resolves.toBe(`0x${'01'.repeat(32)}`)
    expect(asked[0]).toMatchObject({ fn: 'getStorageAt', args: [TO, `0x${'00'.repeat(32)}`, '0x10'] })
  })

  it('refuses a read of code or storage that names no address or slot, or is answered with anything but bytes', async () => {
    const { asker, asked } = asking(() => 'text')
    const provider = providerOf(asker)
    for (const request of [{ method: 'eth_getCode', params: [] }, { method: 'eth_getCode', params: [1, 'latest'] }, { method: 'eth_getStorageAt', params: [TO] }, { method: 'eth_getStorageAt', params: [TO, 7] }]) {
      await expect(provider.request(request), JSON.stringify(request)).rejects.toMatchObject({ failure: 'unavailable' })
    }
    expect(asked).toEqual([])
    await expect(provider.request({ method: 'eth_getCode', params: [TO, 'latest'] })).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('answers no other method of JSON-RPC', async () => {
    const { asker, asked } = asking(() => 1)
    await expect(ethNodeProvider(node, asker).request({ method: 'eth_sendRawTransaction', params: ['0x00'] })).rejects.toMatchObject({ failure: 'unavailable' })
    expect(asked).toEqual([])
  })

  it('words a failure of a node main says is catching up as not synced, naming it, and one that is starting likewise', async () => {
    const failing = asking(() => { throw new NodeCallFailed('unavailable', 'x') }).asker
    const syncing = ethNodeProvider({ ...node, state: 'syncing' }, failing)
    await expect(syncing.request({ method: 'eth_getBlockByNumber', params: ['latest'] })).rejects.toMatchObject({ failure: 'not-synced', message: 'your Ethereum node, dRPC, is still syncing' })
    const starting = ethNodeProvider({ ...node, state: 'starting' }, failing)
    await expect(starting.request({ method: 'eth_getBlockByNumber', params: ['latest'] })).rejects.toMatchObject({ failure: 'not-synced', message: 'your Ethereum node, dRPC, is still starting' })
    await expect(providerOf(failing).request({ method: 'eth_getBlockByNumber', params: ['latest'] })).rejects.toMatchObject({ failure: 'unavailable' })
  })
})
