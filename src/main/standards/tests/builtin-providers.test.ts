import { describe, expect, it, vi } from 'vitest'
import type { EthRpcReply, HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { LOG_RANGE_TOO_WIDE } from '../../../protocols/verifier-host/eth-rpc-params.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import type { PageScoreLookup } from '../../browsing/page-score-lookup.js'
import { BUILTIN_CONNECTION, connectionLine, rateBuiltins } from '../builtin-providers/builtin-connection.js'
import { createEthNetProvider, ETH_NET_PROVIDER_ID } from '../builtin-providers/eth-net.js'
import { createGnosisNetProvider, GNOSIS_NET_PROVIDER_ID } from '../builtin-providers/gnosis-net.js'
import { createEnsNamesProvider, ENS_PROVIDER_ID, OG_PROVIDER_ID } from '../builtin-providers/names.js'
import type { BuiltinEnvironment, BuiltinVerifier } from '../builtin-providers/environment.js'
import { createIpfsProvider, IPFS_PROVIDER_ID } from '../builtin-providers/ipfs.js'
import { createSwarmProvider, SWARM_PROVIDER_ID } from '../builtin-providers/swarm.js'
import { createWeb3ScoreProvider } from '../builtin-providers/web3-score.js'
import { createConnectionLevels } from '../connection-levels.js'
import { NOT_YET_WORDS, SEND_REFUSAL_WORDS } from '../page-words.js'
import type { ProviderContext } from '../standard-router.js'

const SITE = 'https://bisq.eth'
const NOW = 1_000_000
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal: new AbortController().signal }
const env: BuiltinEnvironment = { now: () => NOW, partiesOf: (context) => context === ctx ? { caller: SITE } : undefined, routedApp: () => false }
const registry = createStandardRegistry(OFFICIAL_MODULES)

const ADDRESS = '0x00000000000000000000000000000000000000aa'
const HASH = `0x${'ab'.repeat(32)}`

const ok = (result: unknown): EthRpcReply => ({ ok: true, result, answeredBy: { provider: 'helios', proven: true } })
const refused = (reason: string): EthRpcReply => ({ ok: false, failure: 'refused', reason })

function verifierOf (overrides: Partial<BuiltinVerifier> = {}): { [K in keyof BuiltinVerifier]: ReturnType<typeof vi.fn> & BuiltinVerifier[K] } {
  const unused = (): never => { throw new Error('unexpected request') }
  return {
    verifierEthRpc: vi.fn(unused), verifierIpfsGet: vi.fn(unused), verifierIpfsStat: vi.fn(unused), verifierIpfsAdd: vi.fn(unused), verifierIpfsImport: vi.fn(unused), verifierIpfsPin: vi.fn(unused),
    verifierIpfsPins: vi.fn(unused), verifierSwarmGet: vi.fn(unused), verifierNameRecords: vi.fn(unused), ...overrides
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

/** What a function of the module answers has the shape the module declares, whatever the provider mapped. */
function declaredShape (fn: string, value: unknown): boolean {
  return registry.checkResult('ETH_NET_0_1', fn, value).ok
}

describe('ETH_NET_0_1 over the light client', () => {
  /** Each read, the call it makes of the host, and what a plausible reply becomes. */
  const table: Array<{ fn: string, args: unknown[], method: string, params: unknown[], reply: unknown, answer: unknown }> = [
    { fn: 'chainId', args: [], method: 'eth_chainId', params: [], reply: '0x1', answer: 1 },
    { fn: 'blockNumber', args: [], method: 'eth_blockNumber', params: [], reply: '0x10', answer: 16 },
    { fn: 'getBalance', args: [ADDRESS], method: 'eth_getBalance', params: [ADDRESS, 'latest'], reply: '0xde0b6b3a7640000', answer: '0xde0b6b3a7640000' },
    { fn: 'getBalance', args: [ADDRESS, 'finalized'], method: 'eth_getBalance', params: [ADDRESS, 'finalized'], reply: '0x0', answer: '0x0' },
    { fn: 'getTransactionCount', args: [ADDRESS, '0x5'], method: 'eth_getTransactionCount', params: [ADDRESS, '0x5'], reply: '0x7', answer: 7 },
    { fn: 'getCode', args: [ADDRESS], method: 'eth_getCode', params: [ADDRESS, 'latest'], reply: '0x6001', answer: new Uint8Array([0x60, 0x01]) },
    { fn: 'getStorageAt', args: [ADDRESS, '0x0'], method: 'eth_getStorageAt', params: [ADDRESS, '0x0', 'latest'], reply: `0x${'00'.repeat(31)}01`, answer: new Uint8Array([...Array<number>(31).fill(0), 1]) },
    { fn: 'estimateGas', args: [{ to: ADDRESS, gas: 21000, nonce: 3, data: new Uint8Array([1, 2]) }], method: 'eth_estimateGas', params: [{ to: ADDRESS, gas: '0x5208', nonce: '0x3', data: '0x0102' }, 'latest'], reply: '0x5208', answer: 21000 },
    { fn: 'gasPrice', args: [], method: 'eth_gasPrice', params: [], reply: '0x3b9aca00', answer: '0x3b9aca00' },
    { fn: 'maxPriorityFeePerGas', args: [], method: 'eth_maxPriorityFeePerGas', params: [], reply: '0x1', answer: '0x1' },
    {
      fn: 'feeHistory', args: [4, 'latest', [25, 75]], method: 'eth_feeHistory', params: ['0x4', 'latest', [25, 75]],
      reply: { oldestBlock: '0x10', baseFeePerGas: ['0x1', '0x2'], gasUsedRatio: [0.5], reward: [['0x1', '0x2']] },
      answer: { oldestBlock: 16, baseFeePerGas: ['0x1', '0x2'], gasUsedRatio: [0.5], reward: [['0x1', '0x2']] }
    },
    {
      fn: 'getBlock', args: ['latest'], method: 'eth_getBlockByNumber', params: ['latest', false],
      reply: { number: '0x10', hash: HASH, parentHash: HASH, timestamp: '0x65', gasLimit: '0x1c9c380', gasUsed: '0x5208', miner: ADDRESS, transactions: [HASH] },
      answer: { number: 16, hash: HASH, parentHash: HASH, timestamp: 101, gasLimit: 30000000, gasUsed: 21000, baseFeePerGas: null, miner: ADDRESS, transactions: [HASH] }
    },
    { fn: 'getBlock', args: [HASH], method: 'eth_getBlockByHash', params: [HASH, false], reply: null, answer: null },
    {
      fn: 'getTransaction', args: [HASH], method: 'eth_getTransactionByHash', params: [HASH],
      reply: { hash: HASH, blockHash: null, blockNumber: null, from: ADDRESS, to: null, nonce: '0x1', value: '0x0', gas: '0x5208', gasPrice: '0x1', input: '0x', type: '0x2' },
      answer: { hash: HASH, blockHash: null, blockNumber: null, from: ADDRESS, to: null, nonce: 1, value: '0x0', gas: 21000, gasPrice: '0x1', maxFeePerGas: null, maxPriorityFeePerGas: null, input: new Uint8Array(), type: 2 }
    },
    {
      fn: 'getTransactionReceipt', args: [HASH], method: 'eth_getTransactionReceipt', params: [HASH],
      reply: { transactionHash: HASH, blockHash: HASH, blockNumber: '0x10', status: '0x1', gasUsed: '0x5208', effectiveGasPrice: '0x1', contractAddress: null, logs: [{ address: ADDRESS, topics: [HASH], data: '0xff', blockNumber: '0x10', transactionHash: HASH, logIndex: '0x0', removed: false }] },
      answer: { transactionHash: HASH, blockHash: HASH, blockNumber: 16, status: 1, gasUsed: 21000, effectiveGasPrice: '0x1', contractAddress: null, logs: [{ address: ADDRESS, topics: [HASH], data: new Uint8Array([255]), blockNumber: 16, transactionHash: HASH, logIndex: 0, removed: false }] }
    },
    {
      fn: 'getLogs', args: [{ fromBlock: '0x1', toBlock: '0x2', address: [ADDRESS], topics: [HASH, null] }], method: 'eth_getLogs', params: [{ fromBlock: '0x1', toBlock: '0x2', address: [ADDRESS], topics: [HASH, null] }],
      reply: [{ address: ADDRESS, topics: [], data: '0x', blockNumber: '0x1', transactionHash: HASH, logIndex: '0x2', removed: false }],
      answer: [{ address: ADDRESS, topics: [], data: new Uint8Array(), blockNumber: 1, transactionHash: HASH, logIndex: 2, removed: false }]
    },
    {
      fn: 'getProof', args: [ADDRESS, [HASH]], method: 'eth_getProof', params: [ADDRESS, [HASH], 'latest'],
      reply: { address: ADDRESS, balance: '0x1', nonce: '0x2', codeHash: HASH, storageHash: HASH, accountProof: ['0xc0'], storageProof: [{ key: HASH, value: '0x0', proof: ['0x80'] }] },
      answer: { address: ADDRESS, balance: '0x1', nonce: 2, codeHash: HASH, storageHash: HASH, accountProof: [new Uint8Array([0xc0])], storageProof: [{ key: HASH, value: '0x0', proof: [new Uint8Array([0x80])] }] }
    }
  ]

  it.each(table)('$fn asks $method and answers the module\'s shape', async ({ fn, args, method, params, reply, answer }) => {
    const verifier = verifierOf({ verifierEthRpc: vi.fn(async () => ok(reply)) })
    const provider = createEthNetProvider(verifier, env)
    const value = await provider.call('ETH_NET_0_1', fn, args, ctx)
    expect(value).toEqual(answer)
    expect(declaredShape(fn, value)).toBe(true)
    expect(verifier.verifierEthRpc).toHaveBeenCalledWith(SITE, method, params, 20_000, undefined, ctx.signal, undefined, undefined, undefined, false)
  })

  it('answers every read function of the module and its broadcast', () => {
    const module = registry.lookup('ETH_NET_0_1')
    const answered = Object.entries(module?.functions ?? {}).filter(([, spec]) => spec.group === 'read' || spec.group === 'broadcast').map(([name]) => name)
    expect(new Set([...table.map((row) => row.fn), 'call', 'sendRawTransaction'])).toEqual(new Set(answered))
  })

  describe('sendRawTransaction', () => {
    const RAW = new Uint8Array([0x02, 0xf8, 0x01])
    const sendWith = (verifier: ReturnType<typeof verifierOf>): Promise<unknown> => createEthNetProvider(verifier, env).call('ETH_NET_0_1', 'sendRawTransaction', [RAW], ctx)
    const answerWith = (reply: EthRpcReply): Promise<string> => failure(sendWith(verifierOf({ verifierEthRpc: vi.fn(async () => reply) })))

    it('asks the host once for eth_sendRawTransaction with the raw bytes as hex, and answers the hash', async () => {
      const verifier = verifierOf({ verifierEthRpc: vi.fn(async () => ok(HASH)) })
      const value = await sendWith(verifier)
      expect(value).toBe(HASH)
      expect(declaredShape('sendRawTransaction', value)).toBe(true)
      expect(verifier.verifierEthRpc).toHaveBeenCalledTimes(1)
      expect(verifier.verifierEthRpc).toHaveBeenCalledWith(SITE, 'eth_sendRawTransaction', ['0x02f801'], 20_000, undefined, ctx.signal, undefined, undefined, undefined, false)
    })

    it('is invalid when the network refused the transaction or the host refused the request', async () => {
      expect(await answerWith({ ok: false, failure: 'rejected', reason: 'the server refused the transaction (code -32000)' })).toBe('invalid')
      expect(await answerWith(refused('eth_sendRawTransaction: the raw transaction is not valid'))).toBe('invalid')
    })

    it('says why the network refused it, in the words of the reason the host named, and in no words of a server', async () => {
      const said = async (reason: string): Promise<string> => {
        try {
          await sendWith(verifierOf({ verifierEthRpc: vi.fn(async (): Promise<EthRpcReply> => ({ ok: false, failure: 'rejected', reason })) }))
        } catch (error) {
          return (error as { message: string }).message
        }
        throw new Error('the send was answered')
      }
      expect(await said('the server refused the transaction: underpriced (code -32000)')).toBe(SEND_REFUSAL_WORDS.underpriced)
      expect(await said('the server refused the transaction: insufficient-funds')).toBe(SEND_REFUSAL_WORDS['insufficient-funds'])
      expect(await said('the server refused the transaction (code -32000)')).toBe('the request was refused')
      expect(await said('the server refused the transaction: because-it-said-so')).toBe('the request was refused')
    })

    it('is unavailable only when the host says nothing was sent, so no other provider can send it twice', async () => {
      expect(await answerWith({ ok: false, failure: 'unavailable', reason: 'the light client is switched off' })).toBe('unavailable')
    })

    it('is a timeout when the transaction may have reached the network, or the host did not answer', async () => {
      expect(await answerWith({ ok: false, failure: 'undetermined', reason: 'the server did not answer in time' })).toBe('timeout')
      expect(await answerWith({ ok: false, failure: 'failed', reason: 'x' })).toBe('timeout')
      expect(await answerWith({ ok: false, failure: 'unverifiable', reason: 'x' })).toBe('timeout')
      expect(await failure(sendWith(verifierOf({ verifierEthRpc: vi.fn(async () => { throw new Error('the verifier host did not answer') }) })))).toBe('timeout')
    })

    it('is invalid when the host answers something that is not a hash', async () => {
      expect(await answerWith(ok(7))).toBe('invalid')
      expect(await answerWith(ok(null))).toBe('invalid')
    })
  })

  it('answers call with the data, the revert or the unfollowed lookup, exactly one of them', async () => {
    const verifier = verifierOf()
    const provider = createEthNetProvider(verifier, env)
    verifier.verifierEthRpc.mockResolvedValueOnce(ok('0x0102'))
    expect(await provider.call('ETH_NET_0_1', 'call', [{ to: ADDRESS }], ctx)).toEqual({ data: new Uint8Array([1, 2]), revert: null, offchainLookup: null })
    verifier.verifierEthRpc.mockResolvedValueOnce({ ok: false, failure: 'reverted', reason: 'the call reverted', data: '0x08c379a0' })
    expect(await provider.call('ETH_NET_0_1', 'call', [{ to: ADDRESS }], ctx)).toEqual({ data: null, revert: new Uint8Array([8, 0xc3, 0x79, 0xa0]), offchainLookup: null })
    verifier.verifierEthRpc.mockResolvedValueOnce({ ok: true, result: null, offchainLookup: '0x556f1830', answeredBy: { provider: 'helios', proven: true } })
    const followed = await provider.call('ETH_NET_0_1', 'call', [{ to: ADDRESS }, 'latest', { ccipRead: false }], ctx)
    expect(followed).toEqual({ data: null, revert: null, offchainLookup: new Uint8Array([0x55, 0x6f, 0x18, 0x30]) })
    expect(declaredShape('call', followed)).toBe(true)
    expect(verifier.verifierEthRpc).toHaveBeenLastCalledWith(SITE, 'eth_call', [{ to: ADDRESS }, 'latest'], 20_000, false, ctx.signal, undefined, undefined, undefined, false)
  })

  it('reads a test network on that network of the host, by the code it was asked under, and mainnet on none', async () => {
    const verifier = verifierOf({ verifierEthRpc: vi.fn(async () => ok('0x1')) })
    const provider = createEthNetProvider(verifier, env)
    await provider.call('SEPOLIA_NET_0_1', 'chainId', [], ctx)
    await provider.call('HOODI_NET_0_1', 'chainId', [], ctx)
    await provider.call('ETH_NET_0_1', 'chainId', [], ctx)
    expect(verifier.verifierEthRpc.mock.calls.map((made) => made[6])).toEqual(['sepolia', 'hoodi', undefined])
  })

  it('gives the call the time left of the context, never more', async () => {
    const verifier = verifierOf({ verifierEthRpc: vi.fn(async () => ok('0x1')) })
    const provider = createEthNetProvider(verifier, { ...env, now: () => NOW + 15_000 })
    await provider.call('ETH_NET_0_1', 'chainId', [], ctx)
    expect(verifier.verifierEthRpc).toHaveBeenCalledWith(SITE, 'eth_chainId', [], 5_000, undefined, ctx.signal, undefined, undefined, undefined, false)
  })

  it('maps the host\'s refusals and failures to the codes a page can be told', async () => {
    const provider = createEthNetProvider(verifierOf(), env)
    const answer = async (fn: string, args: unknown[], reply: EthRpcReply): Promise<string> => {
      const verifier = verifierOf({ verifierEthRpc: vi.fn(async () => reply) })
      return await failure(createEthNetProvider(verifier, env).call('ETH_NET_0_1', fn, args, ctx))
    }
    expect(provider.codes).toEqual(['ETH_NET_0_1', 'SEPOLIA_NET_0_1', 'HOODI_NET_0_1'])
    expect(await answer('getBalance', ['not an address'], refused('eth_getBalance: address is not an address'))).toBe('invalid')
    expect(await answer('getLogs', [{ fromBlock: '0x0', toBlock: '0x1000' }], refused(`eth_getLogs: ${LOG_RANGE_TOO_WIDE} 1024 blocks`))).toBe('limit')
    expect(await answer('feeHistory', [1, 'pending'], refused('eth_feeHistory: the newest block is not valid'))).toBe('invalid')
    expect(await answer('estimateGas', [{ to: ADDRESS }], { ok: false, failure: 'reverted', reason: 'the call reverted', data: '0x' })).toBe('invalid')
    expect(await answer('chainId', [], { ok: false, failure: 'unavailable', reason: 'the light client is off' })).toBe('unavailable')
    expect(await answer('chainId', [], { ok: false, failure: 'unverifiable', reason: 'the proof failed' })).toBe('unavailable')
    expect(await answer('chainId', [], { ok: false, failure: 'reverted', reason: 'x', data: '0x' })).toBe('unavailable')
  })

  it('tells a read of a transaction or its receipt that no block the light client follows holds yet in the words a page reads as "not there yet", and every other failure in the plain ones', async () => {
    const unavailable = (reason: string): EthRpcReply => ({ ok: false, failure: 'unavailable', reason })
    const outcome = async (fn: string, reply: EthRpcReply): Promise<string> => {
      const verifier = verifierOf({ verifierEthRpc: vi.fn(async () => reply) })
      try {
        await createEthNetProvider(verifier, env).call('ETH_NET_0_1', fn, [HASH], ctx)
        return 'resolved'
      } catch (error) {
        const { code, message } = error as { code?: string, message?: string }
        return `${String(code)}: ${String(message)}`
      }
    }
    const plain = 'unavailable: no provider can answer this call now'
    for (const [fn, reason] of [
      ['getTransactionReceipt', 'receipt not found'], ['getTransaction', 'block not found'],
      ['getTransactionReceipt', 'block 9 is outside EIP-2935 ring buffer range (latest: 8, buffer size: 8191)'], ['getTransaction', 'block 9 is outside EIP-2935 ring buffer range (latest: 8, buffer size: 8191)']
    ] as const) expect(await outcome(fn, unavailable(reason)), `${fn}: ${reason}`).toBe(`unavailable: ${NOT_YET_WORDS}`)
    // The same words from a read of anything else, a block too old to prove, and a light client that is off say nothing of a transaction yet to come.
    expect(await outcome('getBalance', unavailable('receipt not found'))).toBe(plain)
    expect(await outcome('getTransactionReceipt', unavailable('block 1 is outside EIP-2935 ring buffer range (latest: 9000, buffer size: 8191)'))).toBe(plain)
    expect(await outcome('getTransactionReceipt', unavailable('the light client is off'))).toBe(plain)
    expect(await outcome('getTransactionReceipt', { ok: false, failure: 'unverifiable', reason: 'receipt not found' })).toBe(plain)
  })

  it('refuses an answer that is not what the module says, as invalid', async () => {
    const answer = async (reply: unknown): Promise<string> => await failure(createEthNetProvider(verifierOf({ verifierEthRpc: vi.fn(async () => ok(reply)) }), env).call('ETH_NET_0_1', 'chainId', [], ctx))
    expect(await answer('not hex')).toBe('invalid')
    expect(await answer('0xffffffffffffffff')).toBe('invalid')
    expect(await answer(null)).toBe('invalid')
  })

  it('says it is switched off while the browser says the light client is, and is never read as off when the browser says nothing', () => {
    let off = true
    const provider = createEthNetProvider(verifierOf(), { ...env, lightClientOff: () => off })
    expect(provider.switchedOff?.()).toBe(true)
    off = false
    expect(provider.switchedOff?.()).toBe(false)
    expect(createEthNetProvider(verifierOf(), env).switchedOff).toBeUndefined()
    expect(createGnosisNetProvider(verifierOf(), { ...env, lightClientOff: () => true }).switchedOff?.()).toBe(true)
    expect(createGnosisNetProvider(verifierOf(), env).switchedOff).toBeUndefined()
  })

  it('answers unavailable for a call whose context it did not get from the router', async () => {
    const provider = createEthNetProvider(verifierOf(), env)
    expect(await failure(provider.call('ETH_NET_0_1', 'chainId', [], { ...ctx }))).toBe('unavailable')
  })
})

describe('IPFS_0_1 over the built-in node', () => {
  const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

  it('reads a file in the partition of the caller, up to the limit the module declares', async () => {
    const verifier = verifierOf({ verifierIpfsGet: vi.fn(async () => ({ ok: true as const, bytes: new Uint8Array([1, 2, 3]) })) })
    const provider = createIpfsProvider(verifier, env)
    expect(await provider.call('IPFS_0_1', 'get', [CID, '/a.txt'], ctx)).toEqual(new Uint8Array([1, 2, 3]))
    expect(verifier.verifierIpfsGet).toHaveBeenCalledWith(SITE, CID, '/a.txt', 4 * 1024 * 1024, 20_000, SITE, ctx.signal, undefined)
  })

  it('answers what the host says a path is, a file or a folder with its size, in the space of the caller and for both codes', async () => {
    const verifier = verifierOf({ verifierIpfsStat: vi.fn(async (_caller: string, _cid: string, path: string | undefined) => path === undefined ? { ok: true as const, kind: 'directory' as const, size: 4096 } : { ok: true as const, kind: 'file' as const, size: 84 }) })
    const provider = createIpfsProvider(verifier, env)
    expect(await provider.call('IPFS_0_2', 'stat', [CID], ctx)).toEqual({ size: 4096, kind: 'directory' })
    expect(await provider.call('IPFS_0_1', 'stat', [CID, '/index.html'], ctx)).toEqual({ size: 84, kind: 'file' })
    expect(verifier.verifierIpfsStat).toHaveBeenLastCalledWith(SITE, CID, '/index.html', 20_000, SITE, ctx.signal, undefined)
    expect(verifier.verifierIpfsGet).not.toHaveBeenCalled()
    for (const code of ['IPFS_0_1', 'IPFS_0_2'] as const) expect(registry.checkResult(code, 'stat', await provider.call(code, 'stat', [CID], ctx)).ok).toBe(true)
  })

  it('keeps the refusals of a stat: a folder or an oversized file a mount cannot say, a missing path and a block that did not match are all left to the next provider, a bad content id is invalid', async () => {
    const stat = async (reply: Awaited<ReturnType<BuiltinVerifier['verifierIpfsStat']>>, cid = CID): Promise<string> =>
      await failure(createIpfsProvider(verifierOf({ verifierIpfsStat: vi.fn(async () => reply) }), env).call('IPFS_0_1', 'stat', [cid], ctx))
    expect(await stat({ ok: false, failure: 'refused', reason: 'that names a folder, not a file' })).toBe('unavailable')
    expect(await stat({ ok: false, failure: 'limit', reason: 'over the read limit' })).toBe('unavailable')
    expect(await stat({ ok: false, failure: 'not-found', reason: '/nowhere is not in this content' })).toBe('unavailable')
    expect(await stat({ ok: false, failure: 'unverifiable', reason: 'a block did not match' })).toBe('unavailable')
    expect(await stat({ ok: true, kind: 'file', size: 1 }, 'not a content id')).toBe('invalid')
  })

  it('answers false for unpinning a content id the node does not hold', async () => {
    const verifier = verifierOf({ verifierIpfsPin: vi.fn(async () => ({ ok: false as const, failure: 'not-found' as const, reason: 'not pinned' })) })
    expect(await createIpfsProvider(verifier, env).call('IPFS_0_1', 'unpin', [CID], ctx)).toBe(false)
  })

  it('adds, pins, unpins and lists in the caller\'s own space', async () => {
    const verifier = verifierOf({
      verifierIpfsAdd: vi.fn(async () => ({ ok: true as const, cid: CID })),
      verifierIpfsPin: vi.fn(async () => ({ ok: true as const, pin: { cid: CID, bytes: 12 } })),
      verifierIpfsPins: vi.fn(async () => ({ ok: true as const, pins: [{ cid: CID }, { cid: 'bafy2' }] }))
    })
    const provider = createIpfsProvider(verifier, env)
    expect(await provider.call('IPFS_0_1', 'add', [new Uint8Array([9]), 'a.txt'], ctx)).toEqual({ cid: CID })
    expect(verifier.verifierIpfsAdd).toHaveBeenCalledWith(SITE, new Uint8Array([9]), 20_000, SITE, ctx.signal, undefined)
    expect(await provider.call('IPFS_0_1', 'pin', [CID], ctx)).toEqual({ cid: CID, bytes: 12 })
    expect(verifier.verifierIpfsPin).toHaveBeenLastCalledWith(SITE, CID, false, 20_000, SITE, ctx.signal, undefined)
    expect(await provider.call('IPFS_0_1', 'unpin', [CID], ctx)).toBe(true)
    expect(verifier.verifierIpfsPin).toHaveBeenLastCalledWith(SITE, CID, true, 20_000, SITE, ctx.signal, undefined)
    expect(await provider.call('IPFS_0_1', 'pins', [], ctx)).toEqual([CID, 'bafy2'])
  })

  it('answers unavailable for add, pin and pins where the node does not keep, and for a read that found nothing', async () => {
    const lacking: HostReplies['ipfs-add'] = { ok: false, failure: 'unavailable', reason: 'this node does not keep files' }
    const verifier = verifierOf({
      verifierIpfsAdd: vi.fn(async () => lacking), verifierIpfsPin: vi.fn(async () => lacking), verifierIpfsPins: vi.fn(async () => lacking),
      verifierIpfsGet: vi.fn(async () => ({ ok: false as const, failure: 'not-found' as const, reason: 'no such path' })),
      verifierIpfsStat: vi.fn(async () => ({ ok: false as const, failure: 'not-found' as const, reason: 'no such path' }))
    })
    const provider = createIpfsProvider(verifier, env)
    for (const [fn, args] of [['add', [new Uint8Array([1])]], ['pin', [CID]], ['unpin', [CID]], ['pins', []], ['get', [CID]], ['stat', [CID]]] as const) {
      expect(await failure(provider.call('IPFS_0_1', fn, [...args], ctx)), fn).toBe('unavailable')
    }
  })

  it('maps a read past the limit to limit and a refused request to invalid', async () => {
    const reply = (failureOf: 'limit' | 'refused' | 'unverifiable'): BuiltinVerifier['verifierIpfsGet'] => async () => ({ ok: false, failure: failureOf, reason: 'x' })
    expect(await failure(createIpfsProvider(verifierOf({ verifierIpfsGet: reply('limit') }), env).call('IPFS_0_1', 'get', [CID], ctx))).toBe('limit')
    expect(await failure(createIpfsProvider(verifierOf({ verifierIpfsGet: reply('refused') }), env).call('IPFS_0_1', 'get', [CID], ctx))).toBe('invalid')
    expect(await failure(createIpfsProvider(verifierOf({ verifierIpfsGet: reply('unverifiable') }), env).call('IPFS_0_1', 'get', [CID], ctx))).toBe('unavailable')
  })

  it('answers every function of the module', () => {
    const functions = Object.keys(registry.lookup('IPFS_0_1')?.functions ?? {}).sort()
    expect(functions).toEqual(['add', 'get', 'pin', 'pins', 'stat', 'unpin'])
  })
})

describe('SWARM_0_1 over the built-in node', () => {
  it('reads a file in the partition of the caller', async () => {
    const reference = 'ab'.repeat(32)
    const verifier = verifierOf({ verifierSwarmGet: vi.fn(async () => ({ ok: true as const, bytes: new Uint8Array([7]) })) })
    const provider = createSwarmProvider(verifier, env)
    expect(await provider.call('SWARM_0_1', 'get', [reference, 'index.html'], ctx)).toEqual(new Uint8Array([7]))
    expect(verifier.verifierSwarmGet).toHaveBeenCalledWith(SITE, reference, 'index.html', 4 * 1024 * 1024, 20_000, SITE, ctx.signal, undefined)
  })

  it('answers unavailable for a function it does not have', async () => {
    expect(await failure(createSwarmProvider(verifierOf(), env).call('SWARM_0_1', 'put', [], ctx))).toBe('unavailable')
  })
})

describe('an installed app on a tunnel', () => {
  const APP = 'https://app.example'
  const appCtx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal: new AbortController().signal }
  const routedEnv = (routed: (origin: string) => boolean): BuiltinEnvironment => ({ now: () => NOW, partiesOf: (context) => context === appCtx ? { caller: APP } : undefined, routedApp: routed })
  const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

  it('has no Ethereum, name, IPFS or Swarm call answered from this computer\'s address, because the host carries no app\'s route', async () => {
    const verifier = verifierOf()
    const routed = routedEnv((origin) => origin === APP)
    const calls: Array<[string, Promise<unknown>]> = [
      ['getBalance', createEthNetProvider(verifier, routed).call('ETH_NET_0_1', 'getBalance', [ADDRESS], appCtx)],
      ['call', createEthNetProvider(verifier, routed).call('ETH_NET_0_1', 'call', [{ to: ADDRESS }], appCtx)],
      ['sendRawTransaction', createEthNetProvider(verifier, routed).call('ETH_NET_0_1', 'sendRawTransaction', [new Uint8Array([2])], appCtx)],
      ['resolve', createEnsNamesProvider(verifier, routed).call('NAMES_0_1', 'resolve', ['bisq.eth'], appCtx)],
      ...(['get', 'stat', 'add', 'pin', 'unpin', 'pins'] as const).map((fn): [string, Promise<unknown>] => [`ipfs ${fn}`, createIpfsProvider(verifier, routed).call('IPFS_0_1', fn, fn === 'add' ? [new Uint8Array([1])] : [CID], appCtx)]),
      ...(['importBegin', 'importChunk', 'importEnd'] as const).map((fn): [string, Promise<unknown>] => [`ipfs ${fn}`, createIpfsProvider(verifier, routed).call('IPFS_0_2', fn, ['folder', 1], appCtx)]),
      ['swarm get', createSwarmProvider(verifier, routed).call('SWARM_0_1', 'get', ['ab'.repeat(32)], appCtx)]
    ]
    for (const [name, pending] of calls) expect(await failure(pending), name).toBe('unavailable')
    for (const request of Object.values(verifier)) expect(request).not.toHaveBeenCalled()
  })

  it('asks the environment about the origin the call runs for, and answers an app that is not routed', async () => {
    const asked: string[] = []
    const verifier = verifierOf({ verifierEthRpc: vi.fn(async () => ok('0x1')) })
    const provider = createEthNetProvider(verifier, routedEnv((origin) => { asked.push(origin); return false }))
    expect(await provider.call('ETH_NET_0_1', 'chainId', [], appCtx)).toBe(1)
    expect(asked).toEqual([APP])
  })
})

describe('WEB3_SCORE_0_1 over the chosen score provider', () => {
  const lookup = (answer: Awaited<ReturnType<PageScoreLookup['websiteScore']>>): PageScoreLookup & { calls: Array<[string, string]> } => {
    const calls: Array<[string, string]> = []
    return { calls, websiteScore: async (caller, address) => { calls.push([caller, address]); return answer } }
  }

  it('asks the lookup as the caller the router served, so each site keeps its own caches and limits', async () => {
    const asked = lookup({ provider: 'Web3 Score', level: 3 })
    const value = await createWeb3ScoreProvider(asked, env).call('WEB3_SCORE_0_1', 'websiteScore', ['ipfs://bafy'], ctx)
    expect(value).toEqual({ provider: 'Web3 Score', level: 3 })
    expect(asked.calls).toEqual([[SITE, 'ipfs://bafy']])
    expect(registry.checkResult('WEB3_SCORE_0_1', 'websiteScore', value).ok).toBe(true)
  })

  it('asks as the site an integration came from, so the lookup follows that site\'s route', async () => {
    const asked = lookup({ provider: 'Web3 Score', level: 3 })
    const integration = { ...ctx }
    const integrationEnv: BuiltinEnvironment = { now: () => NOW, partiesOf: (context) => context === integration ? { caller: `integration:${SITE}#score` } : undefined, routedApp: () => false }
    await createWeb3ScoreProvider(asked, integrationEnv).call('WEB3_SCORE_0_1', 'websiteScore', ['ipfs://bafy'], integration)
    expect(asked.calls).toEqual([[SITE, 'ipfs://bafy']])
  })

  it('asks as one caller for a site and for every integration it offered, and as another for another site, so installing integrations multiplies neither a site\'s share of the lookups nor its caches', async () => {
    const asked = lookup({ provider: 'Web3 Score', level: 3 })
    const callers = new Map<ProviderContext, string>()
    const call = async (principal: string): Promise<void> => {
      const context: ProviderContext = { ...ctx }
      callers.set(context, principal)
      const sharedEnv: BuiltinEnvironment = { now: () => NOW, partiesOf: (each) => callers.has(each) ? { caller: callers.get(each) as string } : undefined, routedApp: () => false }
      await createWeb3ScoreProvider(asked, sharedEnv).call('WEB3_SCORE_0_1', 'websiteScore', ['ipfs://bafy'], context)
    }
    await call(SITE)
    await call(`integration:${SITE}#score`)
    await call(`integration:${SITE}#another`)
    await call('integration:https://other.example#score')
    expect(asked.calls.map(([caller]) => caller)).toEqual([SITE, SITE, SITE, 'https://other.example'])
  })

  it('keeps the provider name within what the module allows', async () => {
    const value = await createWeb3ScoreProvider(lookup({ provider: 'p'.repeat(500), level: null }), env).call('WEB3_SCORE_0_1', 'websiteScore', ['x'], ctx) as { provider: string }
    expect(value.provider).toHaveLength(200)
  })

  it('lets the lookup\'s own refusal through and refuses a context the router did not hand out', async () => {
    const limited: PageScoreLookup = { websiteScore: async () => { throw Object.assign(new Error('slow down'), { code: 'limit' }) } }
    expect(await failure(createWeb3ScoreProvider(limited, env).call('WEB3_SCORE_0_1', 'websiteScore', ['x'], ctx))).toBe('limit')
    expect(await failure(createWeb3ScoreProvider(lookup({ provider: null, level: null }), env).call('WEB3_SCORE_0_1', 'websiteScore', ['x'], { ...ctx }))).toBe('unavailable')
  })
})

describe('the connection levels Orivon gives what it ships', () => {
  it('rates Helios and the ENS and .og resolvers that read through it 2, the IPFS node 3 and the Swarm node 3, by Orivon', () => {
    const levels = createConnectionLevels()
    rateBuiltins(levels)
    expect(levels.levelOf(ETH_NET_PROVIDER_ID)).toEqual({ level: 2, by: 'Orivon' })
    expect(levels.levelOf(ENS_PROVIDER_ID)).toEqual({ level: 2, by: 'Orivon' })
    expect(levels.levelOf(OG_PROVIDER_ID)).toEqual({ level: 2, by: 'Orivon' })
    expect(levels.levelOf(IPFS_PROVIDER_ID)).toEqual({ level: 3, by: 'Orivon' })
    expect(levels.levelOf(SWARM_PROVIDER_ID)).toEqual({ level: 3, by: 'Orivon' })
    expect(levels.levelOf(GNOSIS_NET_PROVIDER_ID)).toEqual({ level: 2, by: 'Orivon' })
    expect(Object.keys(BUILTIN_CONNECTION).sort()).toEqual([ETH_NET_PROVIDER_ID, ENS_PROVIDER_ID, OG_PROVIDER_ID, GNOSIS_NET_PROVIDER_ID, IPFS_PROVIDER_ID, SWARM_PROVIDER_ID].sort())
  })

  it('says it as the person reads it, and says "not rated" for a provider nobody rated', () => {
    const levels = createConnectionLevels()
    rateBuiltins(levels)
    expect(connectionLine(levels.levelOf(ETH_NET_PROVIDER_ID))).toBe('Integration L2 · Orivon')
    expect(connectionLine(levels.levelOf('someone-else'))).toBe('Integration not rated')
  })
})

describe('a call nobody waits for any more', () => {
  const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
  const signalOf = (fn: ReturnType<typeof vi.fn>): unknown => fn.mock.calls.at(-1)?.find((argument) => argument instanceof AbortSignal)

  it('hands the signal of its context to every host request, so the host can stop the work', async () => {
    const verifier = verifierOf({
      verifierEthRpc: vi.fn(async () => ok('0x1')),
      verifierIpfsGet: vi.fn(async () => ({ ok: true as const, bytes: new Uint8Array([1]) })),
      verifierIpfsStat: vi.fn(async () => ({ ok: true as const, kind: 'file' as const, size: 1 })),
      verifierIpfsAdd: vi.fn(async () => ({ ok: true as const, cid: CID })),
      verifierIpfsPin: vi.fn(async () => ({ ok: true as const, pin: { cid: CID } })),
      verifierIpfsPins: vi.fn(async () => ({ ok: true as const, pins: [] })),
      verifierSwarmGet: vi.fn(async () => ({ ok: true as const, bytes: new Uint8Array([1]) }))
    })
    const eth = createEthNetProvider(verifier, env)
    const ipfs = createIpfsProvider(verifier, env)
    await eth.call('ETH_NET_0_1', 'chainId', [], ctx)
    expect(signalOf(verifier.verifierEthRpc)).toBe(ctx.signal)
    for (const [fn, args, asked] of [
      ['get', [CID], verifier.verifierIpfsGet],
      ['stat', [CID], verifier.verifierIpfsStat],
      ['add', [new Uint8Array([9])], verifier.verifierIpfsAdd],
      ['pin', [CID], verifier.verifierIpfsPin],
      ['unpin', [CID], verifier.verifierIpfsPin],
      ['pins', [], verifier.verifierIpfsPins]
    ] as const) {
      await ipfs.call('IPFS_0_1', fn, args, ctx)
      expect(signalOf(asked), fn).toBe(ctx.signal)
    }
    await createSwarmProvider(verifier, env).call('SWARM_0_1', 'get', ['ab'.repeat(32)], ctx)
    expect(signalOf(verifier.verifierSwarmGet)).toBe(ctx.signal)
  })
})
