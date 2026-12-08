// A reply the Ethereum client makes is refused whole when a reason is longer than a source message may be, so every
// reason a page can lengthen has to be clipped where the client makes it.

import { describe, expect, it } from 'vitest'
import { guardedCcipRequest } from '../../../../protocols/verifier-host/egress.js'
import { answerEthRpc } from '../eth-rpc.js'
import type { EthRpcRequest, EthSource } from '../eth-rpc.js'
import { MAX_SOURCE_MESSAGE } from '../../../../protocols/verifier-host/protocol.js'
import { CONTRACT, LOOKUP_CALL, ethRpcHandler } from '../../../../../test/support/eth-rpc-fixture.ts'

type Read = EthRpcRequest
const read = (method: string, params: readonly unknown[] = []): Read => ({ kind: 'eth-rpc', method, params })

/** A light client over the fixture chain, whose offchain lookups name `gateway`. */
function source (overrides: Partial<EthSource> = {}, gateway = 'https://gateway.example'): EthSource {
  return {
    provider: {
      request: async ({ method, params }) => {
        const reply = ethRpcHandler({ method, params: params as unknown[] ?? [] }, gateway)
        if ('error' in reply) throw Object.assign(new Error('execution reverted'), reply.error)
        return reply.result
      }
    },
    status: () => ({ state: 'synced', block: 256, at: 1 }),
    ccipRequest: async () => '0x',
    by: 'helios',
    ...overrides
  }
}

describe('an Ethereum read\'s failure, however long the page or the chain makes its words', () => {
  it('answers a method name of 2000 characters with a reason within the limit', async () => {
    const reply = await answerEthRpc(read('eth_getBalance'.padEnd(2000, 'x')), source())
    expect(reply).toMatchObject({ ok: false, failure: 'refused' })
    expect(reply.ok ? 0 : reply.reason.length).toBeLessThanOrEqual(MAX_SOURCE_MESSAGE)
  })

  it('answers a lookup URL longer than 1 KiB, refused by the fence, with a reason within the limit', async () => {
    const unreached = async (): Promise<never> => { throw new Error('the fence refuses this URL before any request') }
    const fenced: EthSource['ccipRequest'] = async (parameters, signal) => await guardedCcipRequest(parameters, { resolveHost: unreached, directFetch: unreached, fetch: unreached, direct: true }, undefined, signal)
    const reply = await answerEthRpc(read('eth_call', [{ to: CONTRACT, data: LOOKUP_CALL }, 'latest']), source({ ccipRequest: fenced }, 'x'.repeat(1500)))
    expect(reply).toMatchObject({ ok: false, failure: 'refused' })
    expect(reply.ok ? 0 : reply.reason.length).toBe(MAX_SOURCE_MESSAGE)
  })

  it('clips the words of a light client fault', async () => {
    const reply = await answerEthRpc(read('eth_chainId'), source({ provider: { request: async () => { throw new Error('boom '.repeat(1000)) } } }))
    expect(reply).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(reply.ok ? 0 : reply.reason.length).toBeLessThanOrEqual(MAX_SOURCE_MESSAGE)
  })
})
