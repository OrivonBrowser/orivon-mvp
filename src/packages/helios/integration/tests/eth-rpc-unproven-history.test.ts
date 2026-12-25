import { describe, expect, it, vi } from 'vitest'
import type { Hex } from 'viem'
import { ResolutionError } from '../../../../protocols/resolution/records.js'
import { answerEthRpc } from '../eth-rpc.js'
import type { EthRpcReply, EthRpcRequest, EthSource } from '../eth-rpc.js'
import { MAX_LOG_BLOCKS } from '../eth-rpc-params.js'
import { SERVER_LOG_BLOCKS } from '../../../../protocols/servers/log-window.js'
import { NO_RECEIPT_WORDS, TOO_OLD_WORDS } from '../light-client/tests/recorded/transaction-answers.js'

type Read = EthRpcRequest
const HASH = `0x${'ab'.repeat(32)}`
const ADDRESS = '0x'.padEnd(42, '1')
const hex = (block: number): string => `0x${block.toString(16)}`
const OLD = 0x1000
const TRANSACTION = { hash: HASH, blockNumber: hex(OLD), from: ADDRESS, to: ADDRESS, nonce: '0x1', value: '0x0', gas: '0x5208', input: '0x', type: '0x2' }
const transaction = (extra: Partial<Read> = {}): Read => ({ kind: 'eth-rpc', method: 'eth_getTransactionByHash', params: [HASH], ...extra })
const logs = (from: number, to: number, extra: Partial<Read> = {}): Read => ({ kind: 'eth-rpc', method: 'eth_getLogs', params: [{ fromBlock: hex(from), toBlock: hex(to), address: [ADDRESS] }], ...extra })
const log = (block: number): { blockNumber: string, logIndex: string, address: string } => ({ blockNumber: hex(block), logIndex: '0x0', address: ADDRESS })

/** A light client that proves only what `proves` lets through (it fails the rest the way a client does for history it does not follow), and servers that say what `said` is. */
function world (proves: (method: string) => boolean, said: (method: string, params: unknown) => unknown, overrides: Partial<EthSource> = {}) {
  const client = vi.fn(async ({ method }: { method: string, params?: unknown }) => {
    if (!proves(method)) throw new ResolutionError('unavailable', 'the light client does not follow that block')
    if (method === 'eth_getTransactionByHash') return TRANSACTION
    if (method === 'eth_getBlockByNumber') return { number: hex(0x100000) }
    return []
  })
  const servers = vi.fn(async ({ method, params }: { method: string, params?: unknown }) => said(method, params))
  const source: EthSource = {
    provider: { request: client },
    servers: { request: servers },
    status: () => ({ state: 'synced', block: 0x100000, at: 1 }),
    ccipRequest: vi.fn(async (): Promise<Hex> => '0x'),
    by: 'helios',
    ...overrides
  }
  return { source, client, servers }
}

const answerAsServers = (method: string): unknown => method === 'eth_getLogs' ? [log(OLD)] : TRANSACTION
const failure = (reply: EthRpcReply): string => reply.ok ? 'ok' : reply.failure

describe('history the light client cannot prove, asked of a caller that asked for proof', () => {
  it('is answered by the servers, marked unproven, when the client cannot answer', async () => {
    const { source, servers } = world(() => false, answerAsServers)
    const reply = await answerEthRpc(transaction({ unprovenHistory: true }), source)
    expect(reply).toEqual({ ok: true, result: TRANSACTION, answeredBy: { provider: 'helios', proven: false } })
    expect(servers).toHaveBeenCalledExactlyOnceWith({ method: 'eth_getTransactionByHash', params: [HASH] })
  })

  it('is answered by the client, proven, and the servers are not asked, when the client can prove it', async () => {
    const { source, servers } = world(() => true, answerAsServers)
    const reply = await answerEthRpc(transaction({ unprovenHistory: true }), source)
    expect(reply).toMatchObject({ ok: true, answeredBy: { provider: 'helios', proven: true } })
    expect(servers).not.toHaveBeenCalled()
  })

  it('is refused for a caller that did not ask, with the servers never asked, as before', async () => {
    const { source, servers } = world(() => false, answerAsServers)
    expect(failure(await answerEthRpc(transaction(), source))).toBe('unavailable')
    expect(failure(await answerEthRpc(logs(OLD, OLD + 99), source))).not.toBe('ok')
    expect(servers).not.toHaveBeenCalled()
  })

  it('answers a log query of history the client does not follow from the servers, and a range wider than the client is asked at once straight from them', async () => {
    const wide = logs(OLD, OLD + MAX_LOG_BLOCKS + 500, { unprovenHistory: true })
    const { source, client, servers } = world(() => false, answerAsServers)
    expect(await answerEthRpc(logs(OLD, OLD + 99, { unprovenHistory: true }), source)).toMatchObject({ ok: true, result: [log(OLD)], answeredBy: { proven: false } })
    // The narrow range was the client's to try first.
    const triedByClient = client.mock.calls.length
    expect(triedByClient).toBeGreaterThan(0)
    expect(await answerEthRpc(wide, source)).toMatchObject({ ok: true, result: [log(OLD)], answeredBy: { proven: false } })
    expect(servers).toHaveBeenCalledTimes(2)
    // The wide range never reached the client.
    expect(client.mock.calls.length).toBe(triedByClient)
  })

  it('refuses a range wider than a server answers, and a wide one from a caller that did not ask, with the client\'s words', async () => {
    const { source, servers } = world(() => false, answerAsServers)
    const tooWide = await answerEthRpc(logs(OLD, OLD + SERVER_LOG_BLOCKS, { unprovenHistory: true }), source)
    const notAsked = await answerEthRpc(logs(OLD, OLD + MAX_LOG_BLOCKS + 500), source)
    expect(failure(tooWide)).toBe('refused')
    expect(failure(notAsked)).toBe('refused')
    expect(servers).not.toHaveBeenCalled()
  })

  it('never reaches the servers for a request the host refuses, a method they do not answer, a revert, or a source that is no light client', async () => {
    const { source, servers } = world(() => false, answerAsServers)
    expect(failure(await answerEthRpc({ kind: 'eth-rpc', method: 'eth_getTransactionByHash', params: ['not a hash'], unprovenHistory: true }, source))).toBe('refused')
    expect(failure(await answerEthRpc({ kind: 'eth-rpc', method: 'eth_getBalance', params: [ADDRESS, 'latest'], unprovenHistory: true }, source))).toBe('unavailable')
    expect(failure(await answerEthRpc(transaction({ unprovenHistory: true, network: 'sepolia' }), source))).not.toBe('ok')
    const fixture = world(() => false, answerAsServers, { by: 'fixture' })
    expect(failure(await answerEthRpc(transaction({ unprovenHistory: true }), fixture.source))).toBe('unavailable')
    const bare = world(() => false, answerAsServers)
    const { provider, status, ccipRequest, by } = bare.source
    expect(failure(await answerEthRpc(transaction({ unprovenHistory: true }), { provider, status, ccipRequest, by }))).toBe('unavailable')
    expect(servers).not.toHaveBeenCalled()
    expect(fixture.servers).not.toHaveBeenCalled()
  })

  it('says the client\'s failure of a read the servers cannot answer either, as the servers said it', async () => {
    const { source } = world(() => false, () => { throw Object.assign(new Error('the execution servers answered 429'), { code: 429 }) })
    expect(failure(await answerEthRpc(transaction({ unprovenHistory: true }), source))).toBe('unavailable')
  })

  it('is refused in words when the servers\' answer holds more than a reply may', async () => {
    const many = Array.from({ length: 120_000 }, (_, index) => ({ ...log(OLD), logIndex: hex(index) }))
    const { source } = world(() => false, () => many)
    const reply = await answerEthRpc(logs(OLD, OLD + 99, { unprovenHistory: true }), source)
    expect(failure(reply)).toBe('refused')
  })
})

describe('the receipt of a transaction, asked of a caller that asked for proof', () => {
  const RECEIPT = { transactionHash: HASH, blockNumber: hex(OLD), status: '0x1' }
  const receipt = (extra: Partial<Read> = {}): Read => ({ kind: 'eth-rpc', method: 'eth_getTransactionReceipt', params: [HASH], unprovenHistory: true, ...extra })
  const saying = (words: string, said: unknown = RECEIPT) => world(() => true, () => said, { provider: { request: vi.fn(async () => { throw new Error(words) }) } })

  it('is given by the servers, marked unproven, only when the light client says its block is too old to prove', async () => {
    const { source, servers } = saying(TOO_OLD_WORDS)
    expect(await answerEthRpc(receipt(), source)).toEqual({ ok: true, result: RECEIPT, answeredBy: { provider: 'helios', proven: false } })
    expect(servers).toHaveBeenCalledExactlyOnceWith({ method: 'eth_getTransactionReceipt', params: [HASH] })
  })

  it('is not asked of the servers while a later read of the light client can still give it, nor by a caller that did not ask', async () => {
    for (const words of [NO_RECEIPT_WORDS, 'block not found', 'block 26549985 is outside EIP-2935 ring buffer range (latest: 26549985, buffer size: 8191)', 'the light client is syncing']) {
      const { source, servers } = saying(words)
      expect((await answerEthRpc(receipt(), source)).ok, words).toBe(false)
      expect(servers, words).not.toHaveBeenCalled()
    }
    const { source, servers } = saying(TOO_OLD_WORDS)
    const { unprovenHistory: _asked, ...plain } = receipt()
    expect((await answerEthRpc(plain, source)).ok).toBe(false)
    expect(servers).not.toHaveBeenCalled()
  })

  it('is no answer when the servers say there is none, since the light client was given the block it is in', async () => {
    const { source } = saying(TOO_OLD_WORDS, null)
    expect(await answerEthRpc(receipt(), source)).toMatchObject({ ok: false })
  })
})

describe('a lookup that finds nothing', () => {
  const lookups: ReadonlyArray<readonly [string, readonly unknown[]]> = [['eth_getTransactionByHash', [HASH]], ['eth_getTransactionReceipt', [HASH]], ['eth_getBlockByHash', [HASH, false]], ['eth_getBlockByNumber', ['0x1', false]]]

  it.each(lookups)('is a server\'s word for %s, and said unproven', async (method, params) => {
    const { source } = world(() => true, answerAsServers, { provider: { request: async () => null } })
    expect(await answerEthRpc({ kind: 'eth-rpc', method, params }, source)).toMatchObject({ ok: true, result: null, answeredBy: { provider: 'helios', proven: false } })
  })
})
