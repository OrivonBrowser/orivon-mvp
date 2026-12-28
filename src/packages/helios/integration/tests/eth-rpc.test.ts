import { describe, expect, it, vi } from 'vitest'
import type { Hex } from 'viem'
import { ResolutionError } from '../../../../protocols/resolution/records.js'
import { MAX_CALL_LOOKUPS, answerEthRpc, fixtureEthSource, offEthSource } from '../eth-rpc.js'
import { ASK_FEE_HISTORY_METHOD } from '../light-client/server-ask.js'
import type { EthRpcReply, EthRpcRequest, EthSource } from '../eth-rpc.js'
import type { LightClientState } from '../light-client/protocol.js'
import { ACCOUNT, ANSWER, BALANCE, CONTRACT, ENDLESS_CALL, GATEWAY_ANSWER, HEAD, LOOKUP_CALL, NONCE, PLAIN_CALL, REVERTING_CALL, REVERT_DATA, ethRpcHandler, startEthRpcFixture } from '../../../../../test/support/eth-rpc-fixture.ts'

type Read = EthRpcRequest
const read = (method: string, params: readonly unknown[] = [], extra: Partial<Read> = {}): Read => ({ kind: 'eth-rpc', method, params, ...extra })

const SYNCED: LightClientState = { state: 'synced', block: 256, at: 1 }

/** A light client over the fixture chain: a revert reaches the caller as the `{ code: 3, data }` error Helios's errors become. */
function source (overrides: Partial<EthSource> = {}): EthSource & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    provider: {
      request: async ({ method, params }) => {
        calls.push(method)
        const reply = ethRpcHandler({ method, params: params as unknown[] ?? [] })
        if ('error' in reply) throw Object.assign(new Error('execution reverted'), reply.error)
        return reply.result
      }
    },
    status: () => SYNCED,
    ccipRequest: vi.fn(async (): Promise<Hex> => GATEWAY_ANSWER),
    by: 'helios',
    ...overrides
  }
}

function failure (reply: EthRpcReply): Extract<EthRpcReply, { ok: false }> {
  if (reply.ok) throw new Error('expected a failure')
  return reply
}

describe('answerEthRpc', () => {
  it('answers a state read from the light client, proven, at the block the page named or the head', async () => {
    const light = source()
    expect(await answerEthRpc(read('eth_getBalance', [ACCOUNT]), light)).toEqual({ ok: true, result: BALANCE, answeredBy: { provider: 'helios', proven: true, block: 256 } })
    expect(await answerEthRpc(read('eth_getTransactionCount', [ACCOUNT, '0x20']), light)).toEqual({ ok: true, result: NONCE, answeredBy: { provider: 'helios', proven: true, block: 32 } })
    expect(await answerEthRpc(read('eth_getBalance', [ACCOUNT, 'finalized']), light)).toMatchObject({ answeredBy: { proven: true } })
    expect((await answerEthRpc(read('eth_getBalance', [ACCOUNT, 'finalized']), light) as { answeredBy: object }).answeredBy).not.toHaveProperty('block')
  })

  it('says a method the light client does not prove is not proven', async () => {
    expect(await answerEthRpc(read('eth_gasPrice'), source())).toMatchObject({ ok: true, answeredBy: { provider: 'helios', proven: false } })
    expect(await answerEthRpc(read('eth_getLogs', [{ blockHash: `0x${'ab'.repeat(32)}` }]), source())).toMatchObject({ ok: true, result: [], answeredBy: { proven: true } })
  })

  it('answers as the fixture, proving nothing, when the source is the test endpoint', async () => {
    expect(await answerEthRpc(read('eth_getBalance', [ACCOUNT]), source({ by: 'fixture' }))).toEqual({ ok: true, result: BALANCE, answeredBy: { provider: 'fixture', proven: false } })
  })

  it('refuses a method or parameters the host never serves, without asking the light client', async () => {
    const light = source()
    expect(failure(await answerEthRpc(read('eth_sendTransaction', [{ to: ACCOUNT }]), light))).toMatchObject({ failure: 'refused' })
    expect(failure(await answerEthRpc(read('eth_getBalance', ['vitalik.eth']), light))).toMatchObject({ failure: 'refused' })
    expect(light.calls).toEqual([])
  })

  it('asks the light client, which has no case for eth_feeHistory, for the servers\' answer in its place, and reports it as one nothing proves', async () => {
    const history = { oldestBlock: '0xfa', baseFeePerGas: ['0x1'], gasUsedRatio: [0.5], reward: [['0x5']] }
    const calls: unknown[][] = []
    const light = source({ provider: { request: async ({ method, params }) => { calls.push([method, params]); if (method === ASK_FEE_HISTORY_METHOD) return history; throw new Error(`method not supported: ${method}`) } } })
    expect(await answerEthRpc(read('eth_feeHistory', ['0x4', 'latest', [50]]), light)).toEqual({ ok: true, result: history, answeredBy: { provider: 'helios', proven: false } })
    expect(calls).toEqual([[ASK_FEE_HISTORY_METHOD, ['0x4', 'latest', [50]]]])
  })

  it('asks a test endpoint for eth_feeHistory by its own name', async () => {
    const calls: string[] = []
    const fixture = source({ by: 'fixture', provider: { request: async ({ method }) => { calls.push(method); return { oldestBlock: '0x1', baseFeePerGas: [], gasUsedRatio: [] } } } })
    expect(await answerEthRpc(read('eth_feeHistory', ['0x4', 'latest']), fixture)).toMatchObject({ ok: true })
    expect(calls).toEqual(['eth_feeHistory'])
  })

  it('asks for the head when a page leaves out the block, which is the block it reports', async () => {
    const asked: unknown[][] = []
    const light = source({ provider: { request: async ({ method, params }) => { if (method === 'eth_getBlockByNumber') return { number: '0x101' }; asked.push([method, ...(params as unknown[])]); return '0x1' } } })
    expect(await answerEthRpc(read('eth_getBalance', [ACCOUNT]), light)).toMatchObject({ ok: true, answeredBy: { block: 257 } })
    await answerEthRpc(read('eth_getStorageAt', [ACCOUNT, '0x0']), light)
    await answerEthRpc(read('eth_getBalance', [ACCOUNT, '0x20']), light)
    await answerEthRpc(read('eth_chainId'), light)
    expect(asked).toEqual([['eth_getBalance', ACCOUNT, '0x101'], ['eth_getStorageAt', ACCOUNT, '0x0', '0x101'], ['eth_getBalance', ACCOUNT, '0x20'], ['eth_chainId']])
  })

  describe('a log query', () => {
    const logs = (fromBlock: string, toBlock: string): Read => read('eth_getLogs', [{ fromBlock, toBlock }])

    it('may span 1024 blocks and no more', async () => {
      expect(await answerEthRpc(logs('0x0', '0x3ff'), source())).toMatchObject({ ok: true })
      expect(failure(await answerEthRpc(logs('0x0', '0x400'), source()))).toMatchObject({ failure: 'refused', reason: expect.stringContaining('wider than 1024') })
    })

    it('resolves a name to the block it stands for before it measures the span', async () => {
      const wide = source({ provider: { request: async ({ params }) => ({ number: (params as unknown[])[0] === 'earliest' ? '0x0' : '0x2000' }) } })
      expect(failure(await answerEthRpc(logs('earliest', 'latest'), wide))).toMatchObject({ failure: 'refused' })
      expect(await answerEthRpc(read('eth_getLogs', [{}]), source())).toMatchObject({ ok: true })
    })

    it('refuses a range that ends before it starts, and takes a single block by its hash at any time', async () => {
      expect(failure(await answerEthRpc(logs('0x10', '0x5'), source()))).toMatchObject({ failure: 'refused' })
      expect(await answerEthRpc(read('eth_getLogs', [{ blockHash: `0x${'ab'.repeat(32)}` }]), source())).toMatchObject({ ok: true })
    })
  })

  describe('when the client cannot answer', () => {
    it('says why a light client that is off does not', async () => {
      expect(failure(await answerEthRpc(read('eth_chainId'), offEthSource('the light client is switched off')))).toEqual({ ok: false, failure: 'unavailable', reason: 'the light client is switched off' })
    })

    it('reports a client still syncing as unavailable, and a proof that failed as unverifiable', async () => {
      const syncing = source({ provider: { request: async () => { throw new ResolutionError('not-synced', 'the light client is still syncing') } } })
      expect(failure(await answerEthRpc(read('eth_chainId'), syncing))).toMatchObject({ failure: 'unavailable', reason: 'the light client is still syncing' })
      const lying = source({ provider: { request: async () => { throw new ResolutionError('unverifiable', 'the light client refused an answer', true) } } })
      expect(failure(await answerEthRpc(read('eth_getBalance', [ACCOUNT]), lying))).toMatchObject({ failure: 'unverifiable' })
    })

    it('reports any other fault with its words', async () => {
      const broken = source({ provider: { request: async () => { throw new Error('socket hang up') } } })
      expect(failure(await answerEthRpc(read('eth_chainId'), broken))).toEqual({ ok: false, failure: 'unavailable', reason: 'socket hang up' })
    })

    it('refuses an answer too large to hand over, and turns a bigint into a hex quantity', async () => {
      const deep = source({ provider: { request: async () => Array.from({ length: 100_001 }, () => 1) } })
      expect(failure(await answerEthRpc(read('eth_chainId'), deep))).toMatchObject({ failure: 'failed' })
      const big = source({ provider: { request: async () => ({ n: 255n, bytes: new Uint8Array([1, 2]), gone: undefined }) } })
      expect(await answerEthRpc(read('eth_chainId'), big)).toMatchObject({ ok: true, result: { n: '0xff', bytes: '0x0102' } })
    })
  })

  describe('eth_call', () => {
    const call = (data: string, extra: Partial<Read> = {}): Read => read('eth_call', [{ to: CONTRACT, data }, 'latest'], extra)

    it('answers a plain call, pinned to the head it read', async () => {
      const light = source()
      expect(await answerEthRpc(call(PLAIN_CALL), light)).toEqual({ ok: true, result: ANSWER, answeredBy: { provider: 'helios', proven: true, block: 256 } })
      expect(light.ccipRequest).not.toHaveBeenCalled()
    })

    it('follows an offchain lookup through the fence and returns the final result', async () => {
      const light = source()
      expect(await answerEthRpc(call(LOOKUP_CALL), light)).toMatchObject({ ok: true, result: GATEWAY_ANSWER })
      expect(light.ccipRequest).toHaveBeenCalledTimes(1)
      expect(light.ccipRequest).toHaveBeenCalledWith(expect.objectContaining({ urls: ['https://gateway.example/{sender}/{data}.json'], data: '0x1234' }), expect.any(AbortSignal))
      // viem hands the sender over checksummed.
      expect((light.ccipRequest as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toMatchObject({ sender: expect.stringMatching(new RegExp(`^${CONTRACT}$`, 'i')) })
    })

    it('runs every call of one lookup at the block the first named', async () => {
      const blocks: unknown[] = []
      const light = source({ provider: { request: async ({ method, params }) => {
        if (method === 'eth_getBlockByNumber') return { number: HEAD }
        blocks.push((params as unknown[])[1])
        const reply = ethRpcHandler({ method, params: params as unknown[] })
        if ('error' in reply) throw Object.assign(new Error('execution reverted'), reply.error)
        return reply.result
      } } })
      await answerEthRpc(call(LOOKUP_CALL), light)
      expect(blocks).toEqual(['0x100', '0x100'])
    })

    it('stops a call that keeps asking for lookups at the cap', async () => {
      const light = source()
      expect(failure(await answerEthRpc(call(ENDLESS_CALL), light))).toMatchObject({ failure: 'refused', reason: expect.stringContaining(`more than ${String(MAX_CALL_LOOKUPS)} offchain lookups`) })
      expect(light.ccipRequest).toHaveBeenCalledTimes(MAX_CALL_LOOKUPS)
    })

    it('reports a gateway that answers nothing', async () => {
      const light = source({ ccipRequest: async () => { throw new Error('no offchain gateway answered: https://gateway.example answered 500') } })
      expect(failure(await answerEthRpc(call(LOOKUP_CALL), light))).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('no offchain gateway answered') })
    })

    it('ends the offchain lookup of a call the shell cancels', async () => {
      const seen: AbortSignal[] = []
      const light = source({ ccipRequest: async (_parameters, signal) => {
        seen.push(signal)
        return await new Promise<Hex>((_resolve, reject) => { signal.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true }) })
      } })
      const shell = new AbortController()
      const answered = answerEthRpc(call(LOOKUP_CALL), light, shell.signal)
      await vi.waitFor(() => { expect(seen).toHaveLength(1) })
      expect(seen[0]?.aborted).toBe(false)
      shell.abort()
      expect(seen[0]?.aborted).toBe(true)
      expect(failure(await answered)).toMatchObject({ failure: 'unavailable' })
    })

    it('answers the revert data of a lookup when asked not to follow it, and follows nothing', async () => {
      const light = source()
      const reply = await answerEthRpc(call(LOOKUP_CALL, { ccipRead: false }), light)
      expect(reply).toMatchObject({ ok: true, result: null, answeredBy: { provider: 'helios', proven: true } })
      expect((reply as { offchainLookup: string }).offchainLookup.startsWith('0x556f1830')).toBe(true)
      expect(light.ccipRequest).not.toHaveBeenCalled()
    })

    it('still answers a call with no lookup when asked not to follow one', async () => {
      expect(await answerEthRpc(call(PLAIN_CALL, { ccipRead: false }), source())).toMatchObject({ ok: true, result: ANSWER })
    })

    it('reports a revert with its data, followed or not', async () => {
      expect(failure(await answerEthRpc(call(REVERTING_CALL), source()))).toEqual({ ok: false, failure: 'reverted', reason: 'the call reverted', data: REVERT_DATA })
      expect(failure(await answerEthRpc(call(REVERTING_CALL, { ccipRead: false }), source()))).toMatchObject({ failure: 'reverted', data: REVERT_DATA })
    })
  })
})

describe('fixtureEthSource -- an offchain lookup', () => {
  const lookup = (): EthRpcRequest => read('eth_call', [{ to: CONTRACT, data: LOOKUP_CALL }, 'latest'])

  it('follows an offchain lookup to the loopback gateway of its own endpoint', async () => {
    const fixture = await startEthRpcFixture()
    try {
      expect(await answerEthRpc(lookup(), fixtureEthSource(fixture.url, globalThis.fetch))).toMatchObject({ ok: true, result: GATEWAY_ANSWER, answeredBy: { provider: 'fixture' } })
      expect(fixture.gatewayRequests).toHaveLength(1)
    } finally {
      await fixture.close()
    }
  })

  it('refuses an offchain lookup that names an address that is not loopback, and dials nothing there', async () => {
    const elsewhere = vi.fn(async () => new Response('{}'))
    const endpoint = 'http://127.0.0.1:9'
    const light = fixtureEthSource(endpoint, async (url, init) => {
      if (url !== endpoint) return await elsewhere()
      const body = JSON.parse(String(init?.body)) as { id: number, method: string, params: unknown[] }
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...ethRpcHandler(body, 'https://gateway.example') }))
    })
    expect(failure(await answerEthRpc(lookup(), light))).toMatchObject({ failure: 'refused', reason: expect.stringContaining('loopback gateway') })
    expect(elsewhere).not.toHaveBeenCalled()
  })
})
