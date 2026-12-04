import { describe, expect, it, vi } from 'vitest'
import type { EthRpcReply } from '../../../protocols/verifier-host/protocol.js'
import type { BuiltinVerifier } from '../builtin-providers/environment.js'
import { createEthNetProvider, createEthProvenRead } from '../builtin-providers/eth-net.js'
import type { BuiltinEnvironment } from '../builtin-providers/environment.js'
import type { ProviderContext } from '../standard-router.js'

const ADDRESS = '0x00000000000000000000000000000000000000aa'
const signal = new AbortController().signal

const answered = (result: unknown, proven: boolean, block?: number): EthRpcReply => ({ ok: true, result, answeredBy: { provider: proven ? 'helios' : 'fixture', proven, ...(block === undefined ? {} : { block }) } })

function verifierOf (reply: EthRpcReply): { verifier: BuiltinVerifier, asked: ReturnType<typeof vi.fn> } {
  const asked = vi.fn(async () => reply)
  return { verifier: { verifierEthRpc: asked } as unknown as BuiltinVerifier, asked }
}

describe('the browser\'s own read of Ethereum that keeps whether the light client proved it', () => {
  it('sends the request of the module\'s function as the caller it was made for, and returns the proof flag and block', async () => {
    const { verifier, asked } = verifierOf(answered('0xde0b6b3a7640000', true, 4242))
    const read = createEthProvenRead(verifier)
    const answer = await read('getBalance', [ADDRESS, 'latest'], { caller: 'internal:wallet', signal, deadlineMs: 15_000 })
    expect(answer).toEqual({ value: '0xde0b6b3a7640000', proven: true, block: 4242 })
    expect(asked).toHaveBeenCalledExactlyOnceWith('internal:wallet', 'eth_getBalance', [ADDRESS, 'latest'], 15_000, undefined, signal, undefined)
  })

  it('reads on the route of the site it serves, and on the caller\'s own when no site is named', async () => {
    const { verifier, asked } = verifierOf(answered('0x1', true))
    const read = createEthProvenRead(verifier)
    await read('getBalance', [ADDRESS], { caller: 'internal:payments', onBehalfOf: 'https://shop.example', signal, deadlineMs: 1000 })
    expect(asked.mock.calls[0]?.[0]).toBe('https://shop.example')
    await read('getBalance', [ADDRESS], { caller: 'internal:wallet', signal, deadlineMs: 1000 })
    expect(asked.mock.calls[1]?.[0]).toBe('internal:wallet')
  })

  it('says unproven for an answer the client did not check, such as a fixture\'s', async () => {
    const { verifier } = verifierOf(answered('0x1', false))
    const answer = await createEthProvenRead(verifier)('getBalance', [ADDRESS], { caller: 'internal:wallet', signal, deadlineMs: 1000 })
    expect(answer.proven).toBe(false)
    expect(answer).not.toHaveProperty('block')
  })

  it('asks a test network only when it is named', async () => {
    const { verifier, asked } = verifierOf(answered('0x0', true))
    await createEthProvenRead(verifier)('getBalance', [ADDRESS], { caller: 'internal:wallet', signal, deadlineMs: 1000, network: 'sepolia' })
    expect(asked.mock.calls[0]?.[6]).toBe('sepolia')
  })

  it('refuses a function that writes, and an unknown one, without asking the host', async () => {
    const { verifier, asked } = verifierOf(answered('0x', true))
    const read = createEthProvenRead(verifier)
    await expect(read('sendRawTransaction', [new Uint8Array([1])], { caller: 'internal:wallet', signal, deadlineMs: 1000 })).rejects.toMatchObject({ code: 'unavailable' })
    await expect(read('constructor', [], { caller: 'internal:wallet', signal, deadlineMs: 1000 })).rejects.toMatchObject({ code: 'unavailable' })
    expect(asked).not.toHaveBeenCalled()
  })

  it('throws what the provider would for a client that cannot answer', async () => {
    const { verifier } = verifierOf({ ok: false, failure: 'unavailable', reason: 'the light client is syncing' })
    await expect(createEthProvenRead(verifier)('getBalance', [ADDRESS], { caller: 'internal:wallet', signal, deadlineMs: 1000 })).rejects.toMatchObject({ code: 'unavailable' })
  })
})

describe('the core provider saying what the light client proved, as an installed node says it', () => {
  const env: BuiltinEnvironment = { now: Date.now, partiesOf: () => ({ caller: 'internal:wallet' }), routedApp: () => false }
  const contextWith = (marks: unknown[]): ProviderContext => ({ depth: 1, deadlineAt: Date.now() + 10_000, signal, prove: (block) => { marks.push(block) } })

  it('says the answer is proven, at the block the client named, when the client checked it', async () => {
    const marks: unknown[] = []
    const { verifier } = verifierOf(answered('0x10', true, 4242))
    await expect(createEthNetProvider(verifier, env).call('ETH_NET_0_1', 'getBalance', [ADDRESS, 'latest'], contextWith(marks))).resolves.toBe('0x10')
    expect(marks).toEqual([4242])
  })

  it('says it with no block when the client named none', async () => {
    const marks: unknown[] = []
    const { verifier } = verifierOf(answered('0x10', true))
    await createEthNetProvider(verifier, env).call('ETH_NET_0_1', 'getBalance', [ADDRESS, 'latest'], contextWith(marks))
    expect(marks).toEqual([undefined])
  })

  it('says nothing for an answer the client did not check, such as a fixture\'s, and for a read the host failed', async () => {
    const marks: unknown[] = []
    const unchecked = verifierOf(answered('0x10', false, 7))
    await createEthNetProvider(unchecked.verifier, env).call('ETH_NET_0_1', 'getBalance', [ADDRESS, 'latest'], contextWith(marks))
    const failed = verifierOf({ ok: false, failure: 'unavailable', reason: 'no server' } as EthRpcReply)
    await expect(createEthNetProvider(failed.verifier, env).call('ETH_NET_0_1', 'getBalance', [ADDRESS, 'latest'], contextWith(marks))).rejects.toMatchObject({ code: 'unavailable' })
    expect(marks).toEqual([])
  })

  it('answers a context that carries no way to say it, as it did before', async () => {
    const { verifier } = verifierOf(answered('0x10', true, 1))
    await expect(createEthNetProvider(verifier, env).call('ETH_NET_0_1', 'getBalance', [ADDRESS, 'latest'], { depth: 1, deadlineAt: Date.now() + 10_000, signal })).resolves.toBe('0x10')
  })
})

describe('the core provider and the history the light client cannot prove', () => {
  const env: BuiltinEnvironment = { now: Date.now, partiesOf: () => ({ caller: 'internal:wallet' }), routedApp: () => false }
  const contextAsking = (proof?: 'with' | 'only'): ProviderContext => ({ depth: 1, deadlineAt: Date.now() + 10_000, signal, prove: () => {}, ...(proof === undefined ? {} : { proof }) })
  const LOGS = [{ address: ADDRESS, topics: [], data: '0x', blockNumber: '0x10', transactionHash: `0x${'11'.repeat(32)}`, transactionIndex: '0x0', blockHash: `0x${'22'.repeat(32)}`, logIndex: '0x0', removed: false }]
  const unprovenOf = (asked: ReturnType<typeof vi.fn>): unknown => asked.mock.calls[0]?.[9]

  it('lets the servers answer a log query or a transaction only for a caller that asked with proof, and tells the host so', async () => {
    for (const [fn, args, result] of [['getLogs', [{ fromBlock: '0x1', toBlock: '0x2' }], LOGS], ['getTransaction', [`0x${'11'.repeat(32)}`], null]] as const) {
      const { verifier, asked } = verifierOf(answered(result, false))
      await createEthNetProvider(verifier, env).call('ETH_NET_0_1', fn, args, contextAsking('with'))
      expect(unprovenOf(asked), fn).toBe(true)
    }
  })

  it('asks the host for the light client\'s answer alone for a caller that did not ask, one that asked for proof only, and any other function', async () => {
    for (const proof of [undefined, 'only'] as const) {
      const { verifier, asked } = verifierOf(answered([], false))
      await createEthNetProvider(verifier, env).call('ETH_NET_0_1', 'getLogs', [{ fromBlock: '0x1', toBlock: '0x2' }], contextAsking(proof))
      expect(unprovenOf(asked), String(proof)).toBe(false)
    }
    const { verifier, asked } = verifierOf(answered('0x10', true, 5))
    await createEthNetProvider(verifier, env).call('ETH_NET_0_1', 'getBalance', [ADDRESS, 'latest'], contextAsking('with'))
    expect(unprovenOf(asked)).toBe(false)
  })

  it('does not say an answer of the servers is proven, so the router hands it to the caller unproven', async () => {
    const marks: unknown[] = []
    const { verifier } = verifierOf(answered(LOGS, false))
    await createEthNetProvider(verifier, env).call('ETH_NET_0_1', 'getLogs', [{ fromBlock: '0x1', toBlock: '0x2' }], { ...contextAsking('with'), prove: (block) => { marks.push(block) } })
    expect(marks).toEqual([])
  })
})
