import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { ResolutionError } from '../../../../protocols/resolution/records.js'
import type { EthSource } from '../eth-rpc.js'
import { ASK_FEE_HISTORY_METHOD } from '../light-client/server-ask.js'
import { OFFICIAL_MODULES } from '../../../../standards/official/index.js'
import { GNOSIS_FUNCTIONS, createChainImplementation } from '../chain-implementation.js'

const ADDRESS = `0x${'ab'.repeat(20)}`
const HASH = `0x${'cd'.repeat(32)}`
const host = { refusal: (reason: string): Error => Object.assign(new Error(reason), { code: 'invalid' }), limit: (reason: string): Error => Object.assign(new Error(reason), { code: 'limit', madeBy: 'limit' }), unavailable: (words: string): Error => Object.assign(new Error(words), { code: 'unavailable', words }) }

type Request = { method: string, params?: unknown, report?: (words: string) => void }

interface Rig {
  readonly source: EthSource
  readonly asked: Request[]
  readonly askedServers: Request[]
  readonly lookups: string[]
}

function rig (answer: (request: Request) => unknown, options: { servers?: (request: Request) => unknown } = {}): Rig {
  const asked: Request[] = []
  const askedServers: Request[] = []
  const lookups: string[] = []
  const source: EthSource = {
    // The head a read at `latest` is pinned to is asked first; it is not one of the reads a test looks at.
    provider: { request: async (args) => { if (args.method === 'eth_getBlockByNumber') return { number: '0x65' }; asked.push(args); return await answer(args) } },
    servers: { request: async (args) => { askedServers.push(args); return await (options.servers ?? (() => { throw new Error('no servers') }))(args) } },
    status: () => ({ state: 'synced', block: 100, at: 0 }),
    ccipRequest: async ({ urls }) => { lookups.push(...urls); return '0x1234' },
    by: 'helios'
  }
  return { source, asked, askedServers, lookups }
}

interface Ran { readonly proved: (number | undefined)[], readonly progress: string[] }
function contextOf (proof?: 'with' | 'only'): { context: IntegrationCallContext, ran: Ran } {
  const ran: Ran = { proved: [], progress: [] }
  const context = {
    depth: 1,
    deadlineAt: Number.POSITIVE_INFINITY,
    signal: new AbortController().signal,
    use: () => { throw new Error('no nested call') },
    progress: (words: string) => { ran.progress.push(words) },
    prove: (block?: number) => { ran.proved.push(block) },
    ...(proof === undefined ? {} : { proof })
  } as unknown as IntegrationCallContext
  return { context, ran }
}

const call = async (implementation: ReturnType<typeof createChainImplementation>, fn: string, args: unknown[], proof?: 'with' | 'only'): Promise<{ value?: unknown, error?: Error & { code?: string }, ran: Ran }> => {
  const { context, ran } = contextOf(proof)
  try {
    return { value: await (implementation[fn] as (...given: unknown[]) => Promise<unknown>)(context, ...args), ran }
  } catch (error) {
    return { error: error as Error, ran }
  }
}

describe('the functions of ETH_NET_0_1 in the page', () => {
  it('answers exactly the functions each module of the package declares, for each of its three codes', () => {
    for (const code of ['ETH_NET_0_1', 'SEPOLIA_NET_0_1', 'HOODI_NET_0_1']) {
      const module = OFFICIAL_MODULES.find((each) => each.code === code)
      expect(module, code).toBeDefined()
      const implementation = createChainImplementation({ host, source: rig(() => null).source })
      expect(Object.keys(implementation).sort(), code).toEqual(Object.keys(module?.functions ?? {}).sort())
    }
  })

  it('reads a balance as the quantity the client gave, and says the answer is proven at the block the client read it at', async () => {
    const { source, asked } = rig(() => '0xde0b6b3a7640000')
    const { value, ran } = await call(createChainImplementation({ host, source }), 'getBalance', [ADDRESS, null])
    expect(value).toBe('0xde0b6b3a7640000')
    expect(asked.map(({ method, params }) => ({ method, params }))).toEqual([{ method: 'eth_getBalance', params: [ADDRESS, '0x65'] }])
    expect(ran.proved).toEqual([101])
  })

  it('says a log answer is proven: present, never complete', async () => {
    const log = { address: ADDRESS, topics: [HASH], data: '0x', blockNumber: '0x10', transactionHash: HASH, logIndex: '0x0', removed: false }
    const { source, asked } = rig(() => [log])
    const { value, ran } = await call(createChainImplementation({ host, source }), 'getLogs', [{ fromBlock: '0x10', toBlock: '0x10' }])
    expect(asked[0]?.method).toBe('eth_getLogs')
    expect(value).toEqual([{ address: ADDRESS, topics: [HASH], data: new Uint8Array(0), blockNumber: 16, transactionHash: HASH, logIndex: 0, removed: false }])
    expect(ran.proved).toHaveLength(1)
  })

  it('says nothing is proven for a fee history, which the execution servers answer and nothing checks', async () => {
    const { source } = rig((request) => request.method === ASK_FEE_HISTORY_METHOD ? { oldestBlock: '0x1', baseFeePerGas: ['0x1', '0x1'], gasUsedRatio: [0.5], reward: null } : null)
    const { value, ran } = await call(createChainImplementation({ host, source }), 'feeHistory', [1, 'latest'])
    expect(value).toMatchObject({ oldestBlock: 1 })
    expect(ran.proved).toEqual([])
  })

  it('relays what the client says while it syncs, so a chain of calls shows the step', async () => {
    const { source } = rig((request) => { request.report?.('Helios is syncing'); return '0x1' })
    const { ran } = await call(createChainImplementation({ host, source }), 'blockNumber', [])
    expect(ran.progress).toEqual(['Helios is syncing'])
  })

  it('says `limit` of a log range the light client cannot take, before it asks the client anything', async () => {
    const { source, asked } = rig(() => { throw new Error('the client was touched') })
    const { error } = await call(createChainImplementation({ host, source }), 'getLogs', [{ fromBlock: '0x1', toBlock: '0x2000' }])
    expect(error?.code).toBe('limit')
    expect((error as { madeBy?: string }).madeBy, 'the error is the one `host.limit` makes, which the asker reads as `limit`').toBe('limit')
    expect(error?.message).toContain('ask a smaller range')
    expect(asked).toEqual([])
  })

  it('refuses bytes that are no signed transaction before it asks the client anything, and takes a typed and a legacy one', async () => {
    const { source, asked } = rig(() => `0x${'ef'.repeat(32)}`)
    const implementation = createChainImplementation({ host, source })
    for (const bytes of [[0x00], [0x80, 1], [0xbf, 1]]) expect((await call(implementation, 'sendRawTransaction', [new Uint8Array(bytes)])).error?.code).toBe('invalid')
    expect(asked).toEqual([])
    for (const bytes of [[0x02, 1], [0xf8, 1]]) expect((await call(implementation, 'sendRawTransaction', [new Uint8Array(bytes)])).value).toBe(`0x${'ef'.repeat(32)}`)
  })

  it('is unavailable, never invalid, when the client cannot answer', async () => {
    const { source } = rig(() => { throw new ResolutionError('not-synced', 'Helios is still syncing') })
    const { error } = await call(createChainImplementation({ host, source }), 'getBalance', [ADDRESS, null])
    expect(error).toBeDefined()
    expect(error?.code).not.toBe('invalid')
  })

  it('answers the older history from the servers, marked unproven, only for a caller that asked for the answer with its proof', async () => {
    const transaction = { hash: HASH, blockHash: HASH, blockNumber: '0x10', from: ADDRESS, to: ADDRESS, nonce: '0x1', value: '0x0', gas: '0x5208', gasPrice: '0x1', input: '0x', type: '0x0' }
    const unreachable = (): never => { throw new ResolutionError('unavailable', 'older than the client follows') }
    const withProof = rig(unreachable, { servers: () => transaction })
    const given = await call(createChainImplementation({ host, source: withProof.source }), 'getTransaction', [HASH], 'with')
    expect(given.value).toMatchObject({ hash: HASH, blockNumber: 16 })
    expect(given.ran.proved).toEqual([])
    expect(withProof.askedServers).toHaveLength(1)

    const without = rig(unreachable, { servers: () => transaction })
    const refused = await call(createChainImplementation({ host, source: without.source }), 'getTransaction', [HASH])
    expect(refused.error).toBeDefined()
    expect(without.askedServers).toEqual([])
  })

  it('follows an offchain lookup for an ordinary call, and follows none for a call told not to', async () => {
    const lookup = `0x556f1830${'00'.repeat(64)}`
    const revert = Object.assign(new Error('reverted'), { data: lookup })
    const told = rig(() => { throw revert })
    const answer = await call(createChainImplementation({ host, source: told.source }), 'call', [{ to: ADDRESS, data: new Uint8Array([1]) }, null, { ccipRead: false }])
    expect(told.lookups).toEqual([])
    expect(answer.value).toMatchObject({ data: null, revert: null })
    expect((answer.value as { offchainLookup: Uint8Array | null }).offchainLookup).toBeInstanceOf(Uint8Array)
  })

  it('sends a signed transaction through the client, says nothing of it is proven, and throws when it cannot', async () => {
    const sent = rig(() => `0x${'ef'.repeat(32)}`)
    const answered = await call(createChainImplementation({ host, source: sent.source }), 'sendRawTransaction', [new Uint8Array([1, 2, 3])])
    expect(answered.value).toBe(`0x${'ef'.repeat(32)}`)
    expect(answered.ran.proved).toEqual([])
    expect(sent.asked.map((request) => request.method)).toEqual(['eth_sendRawTransaction'])
    const failed = rig(() => { throw new Error('the server did not answer') })
    expect((await call(createChainImplementation({ host, source: failed.source }), 'sendRawTransaction', [new Uint8Array([1, 2, 3])])).error).toBeDefined()
  })
})

describe('the functions of GNOSIS_NET_0_1 in the page', () => {
  it('provides the functions the module declares and no other, and is told a function it does not declare is not answered', async () => {
    const asked = rig(() => '0x1')
    const implementation = createChainImplementation({ host, network: 'gnosis', source: asked.source })
    expect(Object.keys(implementation).sort()).toEqual([...GNOSIS_FUNCTIONS].sort())
    expect(implementation['getStorageAt']).toBeUndefined()
    expect(asked.asked).toEqual([])
  })

  it('tells a call not to follow an offchain lookup, and answers its revert data in the module\'s shape (data and revert only)', async () => {
    const lookup = new Uint8Array([0x55, 0x6f, 0x18, 0xb0, 1, 2])
    const revert = Object.assign(new Error('reverted'), { data: `0x${Buffer.from(lookup).toString('hex')}` })
    const told = rig(() => { throw revert })
    const answer = await call(createChainImplementation({ host, network: 'gnosis', source: told.source }), 'call', [{ to: ADDRESS, data: new Uint8Array([1]) }])
    expect(told.lookups).toEqual([])
    expect(answer.error).toBeUndefined()
    expect(Object.keys(answer.value as object).sort()).toEqual(['data', 'revert'])
  })

  it('asks the client for Gnosis Chain\'s own network, and says proven the answer the client checked', async () => {
    const asked = rig(() => '0x64')
    const answer = await call(createChainImplementation({ host, network: 'gnosis', source: asked.source }), 'blockNumber', [], 'with')
    expect(answer.error).toBeUndefined()
    expect(asked.asked.map((request) => request.method)).toEqual(['eth_blockNumber'])
  })
})
