import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import type { Hex } from 'viem'
import { ResolutionError } from '../../../../protocols/resolution/records.js'
import { EgressRefused } from '../../../../protocols/verifier-host/egress.js'
import { answerEthRpc } from '../eth-rpc.js'
import type { EthSource } from '../eth-rpc.js'
import { createSingleSend } from '../../../../protocols/verifier-host/light-client/single-send.js'
import type { HostRequest, LightClientState } from '../../../../protocols/verifier-host/protocol.js'
import { ACCOUNT, CONTRACT, GATEWAY_ANSWER, HEAD, LOOKUP_CALL, REVERTING_CALL, ethRpcHandler } from '../../../../../test/support/eth-rpc-fixture.ts'

type Read = Extract<HostRequest, { kind: 'eth-rpc' }>

const SYNCED: LightClientState = { state: 'synced', block: 256, at: 1 }
/** In the data of every call below: a word of the call must never reach the log. */
const CALL_WORD = '5e17e1ca11da7a'
const call = (data = `0x${CALL_WORD}`, extra: Partial<Read> = {}): Read => ({ kind: 'eth-rpc', method: 'eth_call', params: [{ to: CONTRACT, data }, 'latest'], ...extra })

/** A light client that gives its head and fails everything else with `error`, as Helios fails a call it cannot answer. */
function failing (error: unknown, overrides: Partial<EthSource> = {}): EthSource {
  return {
    provider: { request: async ({ method }) => {
      if (method === 'eth_getBlockByNumber') return { number: HEAD }
      throw error
    } },
    status: () => SYNCED,
    ccipRequest: async (): Promise<Hex> => GATEWAY_ANSWER,
    by: 'helios',
    ...overrides
  }
}

/** A light client over the fixture chain, whose revert reaches the caller as the `{ code: 3, data }` error Helios's errors become. */
const fixtureChain = (overrides: Partial<EthSource> = {}): EthSource => ({
  provider: { request: async ({ method, params }) => {
    const reply = ethRpcHandler({ method, params: params as unknown[] ?? [] })
    if ('error' in reply) throw Object.assign(new Error('execution reverted'), reply.error)
    return reply.result
  } },
  status: () => SYNCED,
  ccipRequest: async (): Promise<Hex> => GATEWAY_ANSWER,
  by: 'helios',
  ...overrides
})

describe('the log line of a read that failed', () => {
  let logged: MockInstance<typeof console.error>
  const lines = (): string[] => logged.mock.calls.map((args) => String(args[0]))

  beforeEach(() => { logged = vi.spyOn(console, 'error').mockImplementation(() => {}) })
  afterEach(() => { logged.mockRestore() })

  it('names the method, how it failed and why, in Helios\'s words', async () => {
    const words = 'evm error: "server returned an error response: error code 4444: distance to target block exceeds maximum proof window"'
    expect(await answerEthRpc(call(), failing(new Error(words)))).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(lines()).toEqual([`[verifier] an Ethereum read (eth_call) failed: unavailable: ${words}`])
  })

  it('names the reason a server refused a signed transaction, as one word, and never what the server said', async () => {
    const raw: Hex = `0x02${'ab'.repeat(40)}`
    const refused = (message: string): Response => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message } }))
    const sender = createSingleSend(() => ['https://a.rpc/v3/secret-key'], async () => refused('transaction underpriced: 0x0C8B0442753E888B6261Bc94a02CEFEd4c56b90c'))
    const source = failing(new Error('unused'), { provider: { request: async () => await sender.send(raw) } })
    expect(await answerEthRpc({ kind: 'eth-rpc', method: 'eth_sendRawTransaction', params: [raw] }, source)).toEqual({ ok: false, failure: 'rejected', reason: 'the server refused the transaction: underpriced (code -32000)' })
    expect(lines()).toEqual(['[verifier] an Ethereum read (eth_sendRawTransaction) failed: rejected: the server refused the transaction: underpriced (code -32000)'])
  })

  it('names a read that is not a call by its method, and a failure of another kind by that kind', async () => {
    const lying = failing(new ResolutionError('unverifiable', 'the light client refused an answer: invalid account proof'))
    expect(await answerEthRpc({ kind: 'eth-rpc', method: 'eth_getBalance', params: [ACCOUNT] }, lying)).toMatchObject({ failure: 'unverifiable' })
    const syncing = failing(new ResolutionError('not-synced', 'Helios is still syncing; reload in a moment'))
    await answerEthRpc({ kind: 'eth-rpc', method: 'eth_chainId', params: [] }, syncing)
    const fenced = fixtureChain({ ccipRequest: async () => { throw new EgressRefused('https is the only scheme an offchain lookup may use') } })
    expect(await answerEthRpc(call(LOOKUP_CALL), fenced)).toMatchObject({ failure: 'refused' })
    expect(lines()).toEqual([
      '[verifier] an Ethereum read (eth_getBalance) failed: unverifiable: the light client refused an answer: invalid account proof',
      '[verifier] an Ethereum read (eth_chainId) failed: unavailable: Helios is still syncing; reload in a moment',
      '[verifier] an Ethereum read (eth_call) failed: refused: https is the only scheme an offchain lookup may use'
    ])
  })

  it('names each execution server\'s trouble, a rate limit first, ahead of the words of the last refusal Helios reports', async () => {
    const words = 'server returned an error response: error code -32602: Archive requests require a personal token'
    const servers = 'rpc.mevblocker.io answered 429; eth.drpc.org could not be reached (ERR_CONNECTION_REFUSED); ethereum-rpc.publicnode.com answered 403'
    const error = Object.assign(new Error(words), { serverTroubles: servers })
    const reply = await answerEthRpc({ kind: 'eth-rpc', method: 'eth_getLogs', params: [{ fromBlock: '0x10', toBlock: '0x12' }] }, failing(error))
    // What the page is told is what it always was.
    expect(reply).toMatchObject({ ok: false, failure: 'unavailable', reason: words })
    expect(lines()).toEqual([`[verifier] an Ethereum read (eth_getLogs) failed: unavailable: ${servers} (${words})`])
  })

  it('says nothing of a call that reverts: that is the contract\'s answer', async () => {
    expect(await answerEthRpc(call(REVERTING_CALL), fixtureChain())).toMatchObject({ ok: false, failure: 'reverted' })
    expect(await answerEthRpc(call(REVERTING_CALL, { ccipRead: false }), fixtureChain())).toMatchObject({ failure: 'reverted' })
    expect(lines()).toEqual([])
  })

  it('says nothing of a read the shell cancelled', async () => {
    const shell = new AbortController()
    let asked = 0
    const light = fixtureChain({ ccipRequest: async (_parameters, signal) => {
      asked += 1
      return await new Promise<Hex>((_resolve, reject) => { signal.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true }) })
    } })
    const answered = answerEthRpc(call(LOOKUP_CALL), light, shell.signal)
    await vi.waitFor(() => { expect(asked).toBe(1) })
    shell.abort()
    expect(await answered).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(lines()).toEqual([])
  })

  it('says nothing of a read the host refuses before it asks anyone', async () => {
    expect(await answerEthRpc({ kind: 'eth-rpc', method: 'eth_sendTransaction', params: [{ to: ACCOUNT }] }, failing(new Error('unused')))).toMatchObject({ failure: 'refused' })
    expect(await answerEthRpc({ kind: 'eth-rpc', method: 'eth_feeHistory', params: ['0x0', 'latest'] }, failing(new Error('unused')))).toMatchObject({ failure: 'refused' })
    expect(lines()).toEqual([])
  })

  it('carries no word of the call, and no key or account from an error that quotes one', async () => {
    const key = 'k3y9a8b7c6d5e4f3'
    const words = `fetch failed: https://rpc.example.org/v3/${key}?data=0x${CALL_WORD} for account ${ACCOUNT} and ${CONTRACT.toUpperCase().replace('0X', '0x')}`
    await answerEthRpc(call(), failing(new Error(words)))
    const [line] = lines()
    expect(lines()).toHaveLength(1)
    expect(line).toBe('[verifier] an Ethereum read (eth_call) failed: unavailable: fetch failed: https://rpc.example.org/•••• for account 0x… and 0x…')
    for (const secret of [key, CALL_WORD, ACCOUNT.slice(2)]) expect(line).not.toContain(secret)
  })

  it('is one line of at most 300 characters of reason, however the error is worded', async () => {
    const words = `evm error:\n${'a long and winding reason\n\t'.repeat(40)}`
    await answerEthRpc(call(), failing(new Error(words)))
    expect(lines()).toHaveLength(1)
    const line = lines()[0] ?? ''
    expect(line).not.toMatch(/[\r\n\t]/)
    const reason = line.slice('[verifier] an Ethereum read (eth_call) failed: unavailable: '.length)
    expect(reason.length).toBeLessThanOrEqual(300)
    expect(reason.startsWith('evm error: a long and winding reason a long')).toBe(true)
  })
})
