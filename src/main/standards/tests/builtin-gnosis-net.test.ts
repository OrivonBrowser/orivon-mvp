import { describe, expect, it, vi } from 'vitest'
import type { EthRpcReply } from '../../../protocols/verifier-host/protocol.js'
import { LOG_RANGE_TOO_WIDE } from '../../../protocols/verifier-host/eth-rpc-params.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { BUILTIN_CONNECTION, BUILTIN_ROW_PROVIDERS } from '../builtin-providers/builtin-connection.js'
import type { BuiltinEnvironment, BuiltinVerifier } from '../builtin-providers/environment.js'
import { createGnosisNetProvider, GNOSIS_NET_PROVIDER_ID } from '../builtin-providers/gnosis-net.js'
import { GNOSIS_LIGHT_CLIENT_ID } from '../../integrations/builtins/network-nodes.js'
import type { ProviderContext } from '../standard-router.js'

const SITE = 'https://bisq.eth'
const BROWSER = 'internal:browser'
const NOW = 1_000_000
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal: new AbortController().signal }
const env: BuiltinEnvironment = { now: () => NOW, partiesOf: (context) => context === ctx ? { caller: SITE } : undefined, routedApp: () => false }
const registry = createStandardRegistry(OFFICIAL_MODULES)

const ADDRESS = '0xe91d153e0b41518a2ce8dd3d7944fa863463a97d'
const HASH = `0x${'ab'.repeat(32)}`
const ok = (result: unknown): EthRpcReply => ({ ok: true, result, answeredBy: { provider: 'helios', proven: true, network: 'gnosis' } })
const refused = (reason: string): EthRpcReply => ({ ok: false, failure: 'refused', reason })

function verifierOf (reply: EthRpcReply | (() => Promise<EthRpcReply>) = ok('0x1')): { verifierEthRpc: ReturnType<typeof vi.fn> } & BuiltinVerifier {
  const unused = (): never => { throw new Error('unexpected request') }
  return {
    verifierEthRpc: vi.fn(typeof reply === 'function' ? reply : async () => reply), verifierIpfsGet: vi.fn(unused), verifierIpfsAdd: vi.fn(unused), verifierIpfsPin: vi.fn(unused),
    verifierIpfsPins: vi.fn(unused), verifierSwarmGet: vi.fn(unused), verifierNameRecords: vi.fn(unused)
  } as never
}

async function failure (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

const declaredShape = (fn: string, value: unknown): boolean => registry.checkResult('GNOSIS_NET_0_1', fn, value).ok

describe('GNOSIS_NET_0_1 over the Gnosis Chain light client', () => {
  const table: Array<{ fn: string, args: unknown[], method: string, params: unknown[], reply: unknown, answer: unknown }> = [
    { fn: 'chainId', args: [], method: 'eth_chainId', params: [], reply: '0x64', answer: 100 },
    { fn: 'blockNumber', args: [], method: 'eth_blockNumber', params: [], reply: '0x10', answer: 16 },
    { fn: 'getBalance', args: [ADDRESS], method: 'eth_getBalance', params: [ADDRESS, 'latest'], reply: '0xde0b6b3a7640000', answer: '0xde0b6b3a7640000' },
    { fn: 'getBalance', args: [ADDRESS, 'finalized'], method: 'eth_getBalance', params: [ADDRESS, 'finalized'], reply: '0x0', answer: '0x0' },
    { fn: 'getTransactionCount', args: [ADDRESS, '0x5'], method: 'eth_getTransactionCount', params: [ADDRESS, '0x5'], reply: '0x7', answer: 7 },
    { fn: 'getCode', args: [ADDRESS], method: 'eth_getCode', params: [ADDRESS, 'latest'], reply: '0x6001', answer: new Uint8Array([0x60, 0x01]) },
    {
      fn: 'getLogs', args: [{ fromBlock: '0x1', toBlock: '0x2', address: [ADDRESS], topics: [HASH, null] }], method: 'eth_getLogs', params: [{ fromBlock: '0x1', toBlock: '0x2', address: [ADDRESS], topics: [HASH, null] }],
      reply: [{ address: ADDRESS, topics: [HASH], data: '0x01', blockNumber: '0x1', transactionHash: HASH, logIndex: '0x0' }],
      answer: [{ address: ADDRESS, topics: [HASH], data: new Uint8Array([1]), blockNumber: 1, transactionHash: HASH, logIndex: 0, removed: false }]
    },
    { fn: 'getTransactionReceipt', args: [HASH], method: 'eth_getTransactionReceipt', params: [HASH], reply: null, answer: null }
  ]

  it.each(table)('$fn asks $method of the Gnosis Chain client and answers the module\'s shape', async ({ fn, args, method, params, reply, answer }) => {
    const verifier = verifierOf(ok(reply))
    const value = await createGnosisNetProvider(verifier, env).call('GNOSIS_NET_0_1', fn, args, ctx)
    expect(value).toEqual(answer)
    expect(declaredShape(fn, value)).toBe(true)
    expect(verifier.verifierEthRpc).toHaveBeenCalledWith(SITE, method, params, 20_000, undefined, ctx.signal, 'gnosis', undefined, undefined)
  })

  it('answers every function of the module, and no other', () => {
    const module = registry.lookup('GNOSIS_NET_0_1')
    const declared = Object.keys(module?.functions ?? {})
    expect(new Set([...table.map((row) => row.fn), 'call', 'sendRawTransaction'])).toEqual(new Set(declared))
  })

  it('is the provider of its code only, and says it runs on this computer', () => {
    const provider = createGnosisNetProvider(verifierOf(), env)
    expect(provider.codes).toEqual(['GNOSIS_NET_0_1'])
    expect(provider.id).toBe(GNOSIS_NET_PROVIDER_ID)
    expect(provider.where).toBe('this computer')
  })

  it('answers unavailable for a function of Ethereum\'s module that this one does not declare, and asks the host nothing', async () => {
    const verifier = verifierOf()
    const provider = createGnosisNetProvider(verifier, env)
    for (const fn of ['getStorageAt', 'estimateGas', 'feeHistory', 'getBlock', 'getTransaction', 'getProof', 'gasPrice', 'constructor', 'toString']) {
      expect(await failure(provider.call('GNOSIS_NET_0_1', fn, [ADDRESS], ctx)), fn).toBe('unavailable')
    }
    expect(verifier.verifierEthRpc).not.toHaveBeenCalled()
  })

  it('makes a call as the browser for no one, as the caller\'s own route', async () => {
    const verifier = verifierOf(ok('0x1'))
    const browser: ProviderContext = { ...ctx }
    await createGnosisNetProvider(verifier, { ...env, partiesOf: (context) => context === browser ? { caller: BROWSER } : undefined }).call('GNOSIS_NET_0_1', 'blockNumber', [], browser)
    expect(verifier.verifierEthRpc).toHaveBeenCalledWith(BROWSER, 'eth_blockNumber', [], 20_000, undefined, browser.signal, 'gnosis', undefined, undefined)
  })

  describe('call', () => {
    it('answers exactly one of data and revert, with no field of an offchain lookup', async () => {
      const provider = (reply: EthRpcReply): ReturnType<typeof createGnosisNetProvider> => createGnosisNetProvider(verifierOf(reply), env)
      const data = await provider(ok('0x0102')).call('GNOSIS_NET_0_1', 'call', [{ to: ADDRESS }], ctx)
      expect(data).toEqual({ data: new Uint8Array([1, 2]), revert: null })
      expect(declaredShape('call', data)).toBe(true)
      const reverted = await provider({ ok: false, failure: 'reverted', reason: 'the call reverted', data: '0x08c379a0' }).call('GNOSIS_NET_0_1', 'call', [{ to: ADDRESS }], ctx)
      expect(reverted).toEqual({ data: null, revert: new Uint8Array([8, 0xc3, 0x79, 0xa0]) })
      expect(declaredShape('call', reverted)).toBe(true)
    })

    it('answers a revert that carries no data as an empty one', async () => {
      const value = await createGnosisNetProvider(verifierOf({ ok: false, failure: 'reverted', reason: 'the call reverted' }), env).call('GNOSIS_NET_0_1', 'call', [{ to: ADDRESS }], ctx)
      expect(value).toEqual({ data: null, revert: new Uint8Array() })
    })

    it('asks the host not to follow an offchain lookup, whatever the page passes, and answers one the contract asks for as a revert like any other', async () => {
      const lookup: EthRpcReply = { ok: true, result: null, offchainLookup: '0x556f1830', answeredBy: { provider: 'helios', proven: true, network: 'gnosis' } }
      const verifier = verifierOf(lookup)
      const value = await createGnosisNetProvider(verifier, env).call('GNOSIS_NET_0_1', 'call', [{ to: ADDRESS }, 'latest', { ccipRead: true }], ctx)
      expect(value).toEqual({ data: null, revert: new Uint8Array([0x55, 0x6f, 0x18, 0x30]) })
      expect(declaredShape('call', value)).toBe(true)
      expect(verifier.verifierEthRpc).toHaveBeenCalledWith(SITE, 'eth_call', [{ to: ADDRESS }, 'latest'], 20_000, false, ctx.signal, 'gnosis', undefined, undefined)
    })

    it('fails a call the client could not answer with the code of the failure, never with an empty answer', async () => {
      const answer = async (reply: EthRpcReply): Promise<string> => await failure(createGnosisNetProvider(verifierOf(reply), env).call('GNOSIS_NET_0_1', 'call', [{ to: ADDRESS }], ctx))
      expect(await answer({ ok: false, failure: 'unavailable', reason: 'the Gnosis Chain light client is off' })).toBe('unavailable')
      expect(await answer({ ok: false, failure: 'unverifiable', reason: 'the proof failed' })).toBe('unavailable')
      expect(await answer(refused('eth_call: the transaction is not valid'))).toBe('invalid')
    })
  })

  describe('sendRawTransaction', () => {
    const RAW = new Uint8Array([0x02, 0xf8, 0x01])
    const sendWith = (verifier: BuiltinVerifier): Promise<unknown> => createGnosisNetProvider(verifier, env).call('GNOSIS_NET_0_1', 'sendRawTransaction', [RAW], ctx)
    const answerWith = (reply: EthRpcReply): Promise<string> => failure(sendWith(verifierOf(reply)))

    it('asks the host once, as Gnosis Chain, for eth_sendRawTransaction with the raw bytes as hex, and answers the hash', async () => {
      const verifier = verifierOf(ok(HASH))
      const value = await sendWith(verifier)
      expect(value).toBe(HASH)
      expect(declaredShape('sendRawTransaction', value)).toBe(true)
      expect(verifier.verifierEthRpc).toHaveBeenCalledTimes(1)
      expect(verifier.verifierEthRpc).toHaveBeenCalledWith(SITE, 'eth_sendRawTransaction', ['0x02f801'], 20_000, undefined, ctx.signal, 'gnosis', undefined, undefined)
    })

    it('is invalid when the network refused the transaction, and unavailable only when the host says nothing was sent', async () => {
      expect(await answerWith({ ok: false, failure: 'rejected', reason: 'the server refused the transaction (code -32000)' })).toBe('invalid')
      expect(await answerWith({ ok: false, failure: 'unavailable', reason: 'the Gnosis Chain light client is off' })).toBe('unavailable')
    })

    it('is a timeout, and never asked a second time, when it may have reached the network or the host said nothing', async () => {
      expect(await answerWith({ ok: false, failure: 'undetermined', reason: 'the server did not answer in time' })).toBe('timeout')
      const silent = verifierOf(async () => { throw new Error('the verifier host did not answer') })
      expect(await failure(sendWith(silent))).toBe('timeout')
      expect(silent.verifierEthRpc).toHaveBeenCalledTimes(1)
    })
  })

  it('maps the host\'s refusals to the codes a page can be told: a log range that is too wide is a limit', async () => {
    const answer = async (fn: string, args: unknown[], reply: EthRpcReply): Promise<string> => await failure(createGnosisNetProvider(verifierOf(reply), env).call('GNOSIS_NET_0_1', fn, args, ctx))
    expect(await answer('getLogs', [{ fromBlock: '0x0', toBlock: '0x1000' }], refused(`eth_getLogs: ${LOG_RANGE_TOO_WIDE} 1024 blocks`))).toBe('limit')
    expect(await answer('getBalance', ['not an address'], refused('eth_getBalance: address is not an address'))).toBe('invalid')
    expect(await answer('chainId', [], { ok: false, failure: 'unavailable', reason: 'the Gnosis Chain light client is off' })).toBe('unavailable')
  })

  it('refuses an answer that is not what the module says, as invalid', async () => {
    const answer = async (reply: unknown): Promise<string> => await failure(createGnosisNetProvider(verifierOf(ok(reply)), env).call('GNOSIS_NET_0_1', 'chainId', [], ctx))
    expect(await answer('not hex')).toBe('invalid')
    expect(await answer(null)).toBe('invalid')
  })

  it('answers unavailable to a call whose context the router did not hand out', async () => {
    expect(await failure(createGnosisNetProvider(verifierOf(), env).call('GNOSIS_NET_0_1', 'chainId', [], { ...ctx }))).toBe('unavailable')
  })

  it('answers a call that serves a routed app as unavailable, since the host would read the chain from this computer\'s own address', async () => {
    const verifier = verifierOf()
    const routed: BuiltinEnvironment = { ...env, routedApp: () => true }
    expect(await failure(createGnosisNetProvider(verifier, routed).call('GNOSIS_NET_0_1', 'blockNumber', [], ctx))).toBe('unavailable')
    expect(verifier.verifierEthRpc).not.toHaveBeenCalled()
  })

  it('is rated by Orivon like the Ethereum light client, and stands behind the registry row of Gnosis Chain\'s client', () => {
    expect(BUILTIN_CONNECTION[GNOSIS_NET_PROVIDER_ID]).toBe(2)
    expect(BUILTIN_ROW_PROVIDERS[GNOSIS_LIGHT_CLIENT_ID]).toBe(GNOSIS_NET_PROVIDER_ID)
  })
})
