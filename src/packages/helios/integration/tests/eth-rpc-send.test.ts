import { describe, expect, it } from 'vitest'
import { ResolutionError } from '../../../../protocols/resolution/records.js'
import { answerEthRpc, fixtureEthSource, offEthSource } from '../eth-rpc.js'
import type { EthSource } from '../eth-rpc.js'
import { SendFailure, createSingleSend } from '../../../../protocols/verifier-host/light-client/single-send.js'
import type { EthRpcReply, HostRequest } from '../../../../protocols/verifier-host/protocol.js'
import { SEND_KNOWN, SEND_MINED, SEND_OUTRUN, SEND_REFUSED, ethRpcHandler, hashOfRaw, startEthRpcFixture } from '../../../../../test/support/eth-rpc-fixture.ts'
import type { EthRpcFixtureOptions, Reply } from '../../../../../test/support/eth-rpc-fixture.ts'

type Read = Extract<HostRequest, { kind: 'eth-rpc' }>
const send = (...params: unknown[]): Read => ({ kind: 'eth-rpc', method: 'eth_sendRawTransaction', params })
const RAW = '0x02f8b0018405f5e100'

function failure (reply: EthRpcReply): Extract<EthRpcReply, { ok: false }> {
  if (reply.ok) throw new Error('expected a failure')
  return reply
}

function source (request: EthSource['provider']['request']): EthSource & { asked: string[] } {
  const asked: string[] = []
  return { asked, provider: { request: async (args) => { asked.push(args.method); return await request(args) } }, status: () => ({ state: 'synced', block: 256, at: 1 }), ccipRequest: async () => '0x', by: 'helios' }
}

describe('answerEthRpc -- a signed transaction', () => {
  it('asks the source once and answers the hash, as an answer nothing proves', async () => {
    const light = source(async () => hashOfRaw(RAW))
    expect(await answerEthRpc(send(RAW), light)).toEqual({ ok: true, result: hashOfRaw(RAW), answeredBy: { provider: 'helios', proven: false } })
    expect(light.asked).toEqual(['eth_sendRawTransaction'])
  })

  it('refuses a transaction that is not hex, empty, or too large, without asking the source', async () => {
    const light = source(async () => hashOfRaw(RAW))
    for (const bad of ['0x', 'nope', 7, `0x${'ab'.repeat(128 * 1024 + 1)}`]) expect(failure(await answerEthRpc(send(bad), light))).toMatchObject({ failure: 'refused' })
    expect(failure(await answerEthRpc(send(), light))).toMatchObject({ failure: 'refused' })
    expect(light.asked).toEqual([])
  })

  it('tells a server that refused it from one that gave no answer, and a client that sent nothing from both', async () => {
    const rejected = source(async () => { throw new SendFailure('rejected', 'the server refused the transaction (code -32000)') })
    expect(failure(await answerEthRpc(send(RAW), rejected))).toEqual({ ok: false, failure: 'rejected', reason: 'the server refused the transaction (code -32000)' })
    const silent = source(async () => { throw new SendFailure('undetermined', 'the server did not answer in time; the transaction may have reached the network') })
    expect(failure(await answerEthRpc(send(RAW), silent))).toMatchObject({ failure: 'undetermined' })
    const syncing = source(async () => { throw new ResolutionError('not-synced', 'the light client is still syncing') })
    expect(failure(await answerEthRpc(send(RAW), syncing))).toMatchObject({ failure: 'unavailable' })
    expect(failure(await answerEthRpc(send(RAW), offEthSource('the light client is switched off')))).toEqual({ ok: false, failure: 'unavailable', reason: 'the light client is switched off' })
  })
})

describe('fixtureEthSource -- a signed transaction', () => {
  /** The test endpoint over the fixture chain, counting what it is asked. */
  function endpoint (): { source: EthSource, posts: string[] } {
    const posts: string[] = []
    const fetch = async (_url: string, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse(String(init?.body)) as { id: number, method: string, params: unknown[] }
      posts.push(body.method)
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...ethRpcHandler({ method: body.method, params: body.params }) }))
    }
    return { source: fixtureEthSource('http://127.0.0.1:1', fetch), posts }
  }

  it('is posted once and answers the hash of the raw transaction', async () => {
    const { source: light, posts } = endpoint()
    expect(await answerEthRpc(send(RAW), light)).toEqual({ ok: true, result: hashOfRaw(RAW), answeredBy: { provider: 'fixture', proven: false } })
    expect(posts).toEqual(['eth_sendRawTransaction'])
  })

  it('answers the hash of a transaction the node already has, and asks nothing more', async () => {
    const { source: light, posts } = endpoint()
    expect(await answerEthRpc(send(SEND_KNOWN), light)).toMatchObject({ ok: true, result: hashOfRaw(SEND_KNOWN) })
    expect(posts).toEqual(['eth_sendRawTransaction'])
  })

  it('checks a nonce that is too low against the receipt: mined answers the hash, another transaction is rejected', async () => {
    const mined = endpoint()
    expect(await answerEthRpc(send(SEND_MINED), mined.source)).toMatchObject({ ok: true, result: hashOfRaw(SEND_MINED) })
    expect(mined.posts).toEqual(['eth_sendRawTransaction', 'eth_getTransactionReceipt'])
    const outrun = endpoint()
    expect(failure(await answerEthRpc(send(SEND_OUTRUN), outrun.source))).toMatchObject({ failure: 'rejected' })
    expect(outrun.posts).toEqual(['eth_sendRawTransaction', 'eth_getTransactionReceipt'])
  })

  it('reports a refusal of the node and sends nothing a second time', async () => {
    const { source: light, posts } = endpoint()
    expect(failure(await answerEthRpc(send(SEND_REFUSED), light))).toMatchObject({ failure: 'rejected', reason: expect.stringContaining('-32000') })
    expect(posts).toEqual(['eth_sendRawTransaction'])
  })
})

describe('two execution servers over HTTP -- a signed transaction', () => {
  const UNDERPRICED: Reply = { error: { code: -32000, message: 'transaction underpriced' } }
  const refusingSends = (reply: Reply): EthRpcFixtureOptions => ({ handle: (call) => call.method === 'eth_sendRawTransaction' ? reply : undefined })

  it('goes to the second server, the same bytes, when the first refuses it as underpriced the way geth does', async () => {
    const first = await startEthRpcFixture(refusingSends(UNDERPRICED))
    const second = await startEthRpcFixture()
    try {
      expect(await createSingleSend(() => [first.url, second.url], fetch).send(RAW)).toBe(hashOfRaw(RAW))
      expect(first.sends).toEqual([RAW])
      expect(second.sends).toEqual([RAW])
    } finally {
      await first.close()
      await second.close()
    }
  })

  it('is refused as underpriced, once at each, when both refuse it, and as the transaction\'s own at the first when that is what it said', async () => {
    const first = await startEthRpcFixture(refusingSends(UNDERPRICED))
    const second = await startEthRpcFixture(refusingSends(UNDERPRICED))
    const poor = await startEthRpcFixture(refusingSends({ error: { code: -32000, message: 'insufficient funds for gas * price + value' } }))
    try {
      const both = await createSingleSend(() => [first.url, second.url], fetch).send(RAW).catch((error: unknown) => error)
      expect(both).toMatchObject({ outcome: 'rejected', reason: 'underpriced' })
      expect([first.sends.length, second.sends.length]).toEqual([1, 1])
      const own = await createSingleSend(() => [poor.url, second.url], fetch).send(RAW).catch((error: unknown) => error)
      expect(own).toMatchObject({ outcome: 'rejected', reason: 'insufficient-funds' })
      expect([poor.sends.length, second.sends.length]).toEqual([1, 1])
    } finally {
      await first.close()
      await second.close()
      await poor.close()
    }
  })
})
