import { describe, expect, it, vi } from 'vitest'
import type { EthRpcReply } from '../../integration/eth-rpc.js'
import { createChainStandIn } from '../fixture-node.js'
import type { NodeAsk } from '../fixture-node.js'
import type { BuiltinEnvironment } from '../../../../main/standards/builtin-providers/environment.js'
import type { ProviderContext } from '../../../../main/standards/standard-router.js'

/** The stand-in over a mocked ask, the way a verifier's request for a read used to be handed to it. */
type BuiltinVerifier = { readonly verifierEthRpc: NodeAsk }
const createEthNetProvider = (verifier: BuiltinVerifier, env: BuiltinEnvironment): ReturnType<typeof createChainStandIn> => createChainStandIn(verifier.verifierEthRpc, env)

// The browser's own proven read goes through the router with proof (`routed-proven-read.test.ts`: the flag and block, an answer nobody proved, a test network by name, the party's route).
const ADDRESS = '0x00000000000000000000000000000000000000aa'
const signal = new AbortController().signal

const answered = (result: unknown, proven: boolean, block?: number): EthRpcReply => ({ ok: true, result, answeredBy: { provider: proven ? 'helios' : 'fixture', proven, ...(block === undefined ? {} : { block }) } })

function verifierOf (reply: EthRpcReply): { verifier: BuiltinVerifier, asked: ReturnType<typeof vi.fn> } {
  const asked = vi.fn(async () => reply)
  return { verifier: { verifierEthRpc: asked } as unknown as BuiltinVerifier, asked }
}

describe('the test node provider saying what its client proved, as an installed node says it', () => {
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

describe('the test node provider and the history a client cannot prove', () => {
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
