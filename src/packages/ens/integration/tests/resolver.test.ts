import { describe, expect, it } from 'vitest'
import { decodeAbiParameters, decodeFunctionData, decodeFunctionResult, encodeErrorResult, encodeFunctionData, encodeFunctionResult, parseAbi, toHex } from 'viem'
import type { Hex } from 'viem'
import { namehash } from 'viem/ens'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { HELIOS, ResolutionError } from '../../../../protocols/resolution/records.js'
import { MAX_CCIP_QUERIES, UNIVERSAL_RESOLVER, createEnsResolver } from '../resolver.js'
import type { CcipRequest, CcipRequestParameters } from '../../../../protocols/resolution/eth-call.js'
import type { Eip1193Provider } from '../../../../protocols/resolution/eth-net-selection.js'
import type { EthNetEntry } from '../../../../protocols/resolution/eth-net-selection.js'
import { lightClientEntry, lightClientOnly } from './node-entries.test-helpers.js'
import { referenceCid } from '../../../../protocols/swarm/reference.js'
import { SWARM_ETH } from '../../../../protocols/swarm/tests/live-vectors.js'
import { arweaveContent, ipfsContent, swarmContent } from '../../../../protocols/resolution/tests/content-pointers.test-helpers.js'

const universalResolverAbi = parseAbi([
  'function resolveWithGateways(bytes name, bytes data, string[] gateways) view returns (bytes result, address resolver)',
  'function resolveCallback(bytes response, bytes extraData) view returns (bytes result, address resolver)',
  'error ResolverNotFound(bytes name)',
  'error UnsupportedResolverProfile(bytes4 selector)',
  'error HttpError(uint16 status, string message)',
  'error ResolverError(bytes errorData)',
  'error UnreachableName(bytes name)',
  'error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)'
])
const profileAbi = parseAbi([
  'function contenthash(bytes32 node) view returns (bytes)',
  'function text(bytes32 node, string key) view returns (string)',
  'function multicall(bytes[] data) view returns (bytes[] results)'
])
const contenthashAbi = profileAbi
const batchGatewayAbi = parseAbi(['function query((address sender, string[] urls, bytes data)[]) returns (bool[] failures, bytes[] responses)'])

const HELIOS_CHAIN = { via: 'chain', block: 20_000_000, offchain: false, answeredBy: HELIOS } as const
const RESOLVER_ADDRESS = '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63'
const PROVEN = 20_000_000n
const cid = CID.createV1(0x70, await sha256.digest(new TextEncoder().encode('site')))
const IPFS_CONTENTHASH = toHex(new Uint8Array([0xe3, 0x01, ...cid.bytes]))

/** An execution revert, as a JSON-RPC provider reports one. */
function revert (data: Hex): Error {
  return Object.assign(new Error('execution reverted'), { code: 3, data })
}

interface Call { to: string, data: Hex, block: unknown }

function provider (answer: (call: Call) => Hex): Eip1193Provider & { calls: Call[], methods: string[] } {
  const calls: Call[] = []
  const methods: string[] = []
  return {
    calls,
    methods,
    async request ({ method, params }) {
      methods.push(method)
      if (method === 'eth_getBlockByNumber') {
        if ((params as unknown[])[0] !== 'latest') throw new Error('only the newest verified block is asked for')
        return { number: toHex(PROVEN), hash: '0x' + '1'.repeat(64) }
      }
      if (method === 'eth_call') {
        const [tx, block] = params as [{ to: string, data: Hex }, unknown]
        const call = { to: tx.to, data: tx.data, block }
        calls.push(call)
        return answer(call)
      }
      throw new Error(`unexpected ${method}`)
    }
  }
}

/** A record the resolver answers with an error instead of a value, as a multicall item or a single call does. */
interface ItemError { readonly error: 'UnsupportedResolverProfile' | 'ResolverError' | 'HttpError' }

interface Records {
  readonly contenthash?: Hex | ItemError
  readonly texts?: Readonly<Record<string, string | ItemError>>
}

type MulticallMode = 'answers' | 'reverts-resolver-error' | 'reverts-unsupported' | 'answers-garbage'

function itemAnswer (inner: Hex, records: Records): Hex {
  const decoded = decodeFunctionData({ abi: profileAbi, data: inner })
  const held = decoded.functionName === 'contenthash' ? records.contenthash : decoded.functionName === 'text' ? records.texts?.[decoded.args[1]] : undefined
  if (typeof held === 'object') {
    const args = held.error === 'UnsupportedResolverProfile' ? ['0x59d1d43c'] as const : held.error === 'HttpError' ? [500, 'down'] as const : ['0x'] as const
    return encodeErrorResult({ abi: universalResolverAbi, errorName: held.error, args } as Parameters<typeof encodeErrorResult>[0])
  }
  if (decoded.functionName === 'contenthash') return encodeFunctionResult({ abi: profileAbi, functionName: 'contenthash', result: (held ?? '0x') as Hex })
  if (decoded.functionName === 'text') return encodeFunctionResult({ abi: profileAbi, functionName: 'text', result: held ?? '' })
  throw new Error('a profile the resolver does not hold')
}

const RESOLVE_SELECTOR = encodeFunctionData({ abi: universalResolverAbi, functionName: 'resolveWithGateways', args: ['0x', '0x', []] }).slice(0, 10)
const TEXT_KEYS = ['content.ipfs', 'content.bzz', 'content.arw', 'content.magnet', 'content.ethfs', 'contentcontract', 'content.https', 'content.http', 'content.ddoc', 'url']

/** The ten calls of the multicall a name's records are read with, after the contenthash. */
function itemCalls (name: string): Hex[] {
  const node = namehash(name)
  return [
    encodeFunctionData({ abi: profileAbi, functionName: 'contenthash', args: [node] }),
    ...TEXT_KEYS.map((key) => encodeFunctionData({ abi: profileAbi, functionName: 'text', args: [node, key] }))
  ]
}

/** `callbackFor`: the name whose multicall a CCIP-Read callback answers, since a callback carries nothing of the call it continues. */
function resolving (records: Records, mode: MulticallMode = 'answers', callbackFor = 'name.eth'): (call: Call) => Hex {
  const wrap = (result: Hex): Hex => encodeFunctionResult({ abi: universalResolverAbi, functionName: 'resolveWithGateways', result: [result, RESOLVER_ADDRESS] })
  const multicall = (inners: readonly Hex[]): Hex => wrap(encodeFunctionResult({ abi: profileAbi, functionName: 'multicall', result: inners.map((inner) => itemAnswer(inner, records)) }))
  return (call) => {
    // A CCIP-Read callback is not a call of the Universal Resolver's own: it answers the multicall that began the lookup.
    if (!call.data.startsWith(RESOLVE_SELECTOR)) {
      return multicall(itemCalls(callbackFor))
    }
    const { args } = decodeFunctionData({ abi: universalResolverAbi, data: call.data })
    const inner = (args as readonly [Hex, Hex, readonly string[]])[1]
    const decoded = decodeFunctionData({ abi: profileAbi, data: inner })
    if (decoded.functionName !== 'multicall') return wrap(itemAnswer(inner, records))
    const inners = decoded.args[0] as readonly Hex[]
    if (mode === 'reverts-resolver-error') throw revert(encodeErrorResult({ abi: universalResolverAbi, errorName: 'ResolverError', args: ['0x'] }))
    if (mode === 'reverts-unsupported') throw revert(encodeErrorResult({ abi: universalResolverAbi, errorName: 'UnsupportedResolverProfile', args: ['0xac9650d8'] }))
    if (mode === 'answers-garbage') return wrap(encodeFunctionResult({ abi: profileAbi, functionName: 'contenthash', result: '0x1234' }))
    return multicall(inners)
  }
}

function answering (contenthash: Hex, callbackFor?: string): (call: Call) => Hex {
  return resolving({ contenthash }, 'answers', callbackFor)
}

const noCcip = async (): Promise<Hex> => { throw new Error('no offchain lookup expected') }

/** A resolver whose only Ethereum node is `provider`, proven the way Helios is. */
function resolverOf (options: { readonly provider: Eip1193Provider, readonly ccipRequest: CcipRequest, readonly log?: (message: string) => void }): ReturnType<typeof createEnsResolver> {
  const { provider, ccipRequest, ...rest } = options
  return createEnsResolver({ ...rest, ethNet: lightClientOnly(provider, ccipRequest) })
}

describe('the ENS resolver', () => {
  it('goes by the name of its row on the loading screen', () => {
    expect(createEnsResolver({ ethNet: () => [] }).title).toBe("Orivon's ENS resolver")
  })

  it('asks the Universal Resolver for the contenthash at the newest verified block, and decodes it', async () => {
    const p = provider(answering(IPFS_CONTENTHASH))
    const records = await resolverOf({ provider: p, ccipRequest: noCcip }).resolve('vitalik.eth')
    expect(records).toEqual([{ type: 'contenthash', pointer: ipfsContent(cid.toString()), provenance: HELIOS_CHAIN }])
    expect(p.calls).toHaveLength(1)
    expect(p.calls[0]?.to.toLowerCase()).toBe(UNIVERSAL_RESOLVER)
    expect(p.calls[0]?.block).toBe(toHex(PROVEN))
    const { args } = decodeFunctionData({ abi: universalResolverAbi, data: p.calls[0]!.data })
    expect(args[1]).toBe(encodeFunctionData({ abi: profileAbi, functionName: 'multicall', args: [itemCalls('vitalik.eth')] }))
  })

  it('returns no record for an empty contenthash', async () => {
    expect(await resolverOf({ provider: provider(answering('0x')), ccipRequest: noCcip }).resolve('vitalik.eth')).toEqual([])
  })

  it('refuses an invalid name before any request', async () => {
    const p = provider(answering(IPFS_CONTENTHASH))
    await expect(resolverOf({ provider: p, ccipRequest: noCcip }).resolve('Vitalik.eth')).rejects.toMatchObject({ failure: 'invalid-name' })
    expect(p.methods).toEqual([])
  })

  it('reports a name with no resolver as not found', async () => {
    const p = provider(() => { throw revert(encodeErrorResult({ abi: universalResolverAbi, errorName: 'ResolverNotFound', args: ['0x00'] })) })
    await expect(resolverOf({ provider: p, ccipRequest: noCcip }).resolve('nobody.eth')).rejects.toMatchObject({ failure: 'not-found' })
  })

  it("reports a name no resolver can reach as not found, whether the Universal Resolver or the name's resolver says so", async () => {
    // ENSv2's mirror of the v1 registry answers a v1 name with no resolver this way, wrapped in ResolverError.
    const unreachable = encodeErrorResult({ abi: universalResolverAbi, errorName: 'UnreachableName', args: ['0x00'] })
    for (const data of [unreachable, encodeErrorResult({ abi: universalResolverAbi, errorName: 'ResolverError', args: [unreachable] })]) {
      const p = provider(() => { throw revert(data) })
      await expect(resolverOf({ provider: p, ccipRequest: noCcip }).resolve('nobody.vitalik.eth')).rejects.toMatchObject({ failure: 'not-found' })
    }
  })

  it("reports any other revert of the name's resolver as unavailable", async () => {
    const p = provider(() => { throw revert(encodeErrorResult({ abi: universalResolverAbi, errorName: 'ResolverError', args: ['0x12345678'] })) })
    await expect(resolverOf({ provider: p, ccipRequest: noCcip }).resolve('broken.eth')).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('reports a failed offchain gateway as unavailable, never as a proven absence', async () => {
    const p = provider(() => { throw revert(encodeErrorResult({ abi: universalResolverAbi, errorName: 'HttpError', args: [500, 'down'] })) })
    await expect(resolverOf({ provider: p, ccipRequest: noCcip }).resolve('offchain.eth')).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it("keeps the provider's own failure, such as a light client not yet synced", async () => {
    const p = provider(() => { throw new ResolutionError('not-synced', 'light client syncing') })
    await expect(resolverOf({ provider: p, ccipRequest: noCcip }).resolve('vitalik.eth')).rejects.toMatchObject({ failure: 'not-synced' })
  })

  it('reports any other provider failure as unavailable', async () => {
    const p = provider(() => { throw new Error('socket hang up') })
    await expect(resolverOf({ provider: p, ccipRequest: noCcip }).resolve('vitalik.eth')).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('runs a CCIP-Read lookup through the injected request function, then marks the record offchain', async () => {
    const gateway = 'https://gateway.example/{sender}/{data}.json'
    const query = { sender: RESOLVER_ADDRESS, urls: [gateway], data: '0xabcdef' } as const
    const callData = encodeFunctionData({ abi: batchGatewayAbi, functionName: 'query', args: [[query]] })
    const offchain = revert(encodeErrorResult({
      abi: universalResolverAbi,
      errorName: 'OffchainLookup',
      args: [UNIVERSAL_RESOLVER, ['x-batch-gateway:true'], callData, '0x12345678', '0x99']
    }))
    const final = answering(IPFS_CONTENTHASH, 'name.offchain.eth')
    const p = provider((call) => {
      if (call.data.startsWith('0x12345678')) return final(call)
      throw offchain
    })
    const asked: CcipRequestParameters[] = []
    const ccipRequest = async (parameters: CcipRequestParameters): Promise<Hex> => {
      asked.push(parameters)
      return '0xfeed'
    }
    const records = await resolverOf({ provider: p, ccipRequest }).resolve('name.offchain.eth')
    expect(records[0]?.provenance).toEqual({ ...HELIOS_CHAIN, offchain: true })
    expect(asked).toHaveLength(1)
    expect(asked[0]?.urls).toEqual([gateway])
    expect(asked[0]?.data).toBe('0xabcdef')
    // The gateway's answer goes back through a call at the same block, so the resolver contract checks it on proven state.
    expect(p.calls.map((c) => c.block)).toEqual([toHex(PROVEN), toHex(PROVEN)])
    const [response] = decodeAbiParameters([{ type: 'bytes' }, { type: 'bytes' }], `0x${p.calls[1]!.data.slice(10)}`)
    expect(response).toContain('feed')
  })

  it('says which host an offchain lookup goes to, and returns to the block it reads at, without the lookup address', async () => {
    const gateway = 'https://gateway.example/{sender}/{data}.json?key=secret'
    const query = { sender: RESOLVER_ADDRESS, urls: [gateway], data: '0xabcdef' } as const
    const callData = encodeFunctionData({ abi: batchGatewayAbi, functionName: 'query', args: [[query]] })
    const offchain = revert(encodeErrorResult({ abi: universalResolverAbi, errorName: 'OffchainLookup', args: [UNIVERSAL_RESOLVER, ['x-batch-gateway:true'], callData, '0x12345678', '0x99'] }))
    const final = answering(IPFS_CONTENTHASH, 'name.offchain.eth')
    const p = provider((call) => {
      if (call.data.startsWith('0x12345678')) return final(call)
      throw offchain
    })
    const lines: string[] = []
    await resolverOf({ provider: p, ccipRequest: async () => '0xfeed' }).resolve('name.offchain.eth', undefined, (line) => { lines.push(line) })
    const reading = 'Reading the records at block 20,000,000 (proven by Helios)'
    expect(lines).toEqual(['Asking Helios for the latest Ethereum block', reading, 'Following an offchain lookup at gateway.example', reading])
  })

  it('does not let the offchain lookup of a node that was given up on write over the line of the node asked next', async () => {
    const sleep = async (ms: number): Promise<void> => await new Promise((resolve) => setTimeout(resolve, ms))
    const gateway = 'https://gateway.example/{sender}/{data}.json'
    const callData = encodeFunctionData({ abi: batchGatewayAbi, functionName: 'query', args: [[{ sender: RESOLVER_ADDRESS, urls: [gateway], data: '0xabcdef' }]] })
    const offchain = revert(encodeErrorResult({ abi: universalResolverAbi, errorName: 'OffchainLookup', args: [UNIVERSAL_RESOLVER, ['x-batch-gateway:true'], callData, '0x12345678', '0x99'] }))
    const first = provider(() => { throw offchain })
    const second = provider(answering(IPFS_CONTENTHASH))
    const lines: string[] = []
    // The first node's lookup ignores the abort and comes back after the second node has answered.
    const resolver = createEnsResolver({ ethNet: () => [lightClientEntry(first, async () => { await sleep(300); return '0xfeed' }), { id: 'n2', name: 'dRPC', proven: false, provider: second }], budgetMs: () => 400 })
    await resolver.resolve('name.offchain.eth', undefined, (line) => { lines.push(line) })
    await sleep(250)
    expect(lines).toEqual([
      'Asking Helios for the latest Ethereum block',
      'Reading the records at block 20,000,000 (proven by Helios)',
      'Following an offchain lookup at gateway.example',
      'Helios did not answer; asking the next Ethereum node',
      'Asking dRPC for the latest Ethereum block',
      'Reading the records at block 20,000,000 (dRPC does not prove it)'
    ])
  })

  it('makes at most its budget of offchain queries, however many a batch names', async () => {
    const queries = Array.from({ length: 40 }, (_, i) => ({ sender: RESOLVER_ADDRESS, urls: [`https://g${String(i)}.example/{data}`], data: '0xab' } as const))
    const callData = encodeFunctionData({ abi: batchGatewayAbi, functionName: 'query', args: [queries] })
    const offchain = revert(encodeErrorResult({ abi: universalResolverAbi, errorName: 'OffchainLookup', args: [UNIVERSAL_RESOLVER, ['x-batch-gateway:true'], callData, '0x12345678', '0x99'] }))
    const final = answering(IPFS_CONTENTHASH, 'many.offchain.eth')
    const p = provider((call) => {
      if (call.data.startsWith('0x12345678')) return final(call)
      throw offchain
    })
    let asked = 0
    await resolverOf({ provider: p, ccipRequest: async () => { asked++; return '0xfeed' } }).resolve('many.offchain.eth').catch(() => [])
    expect(asked).toBe(MAX_CCIP_QUERIES)
  })

  it('asks nothing once its resolution is cancelled', async () => {
    const p = provider(answering(IPFS_CONTENTHASH))
    const cancelled = new AbortController()
    cancelled.abort()
    await expect(resolverOf({ provider: p, ccipRequest: noCcip }).resolve('vitalik.eth', cancelled.signal)).rejects.toMatchObject({ failure: 'unavailable' })
    expect(p.methods).toEqual([])
  })

  it('keeps whatever kind the contenthash names', async () => {
    const arweave = toHex(new Uint8Array([0x90, 0xb2, 0xca, 0x05, 0x01]))
    const records = await resolverOf({ provider: provider(answering(arweave)), ccipRequest: noCcip }).resolve('permaweb.eth')
    expect(records[0]?.pointer).toEqual({ kind: 'unsupported', protocol: 'arweave (malformed)' })

    const swarm = await resolverOf({ provider: provider(answering(SWARM_ETH.contenthash as `0x${string}`)), ccipRequest: noCcip }).resolve('swarm.eth')
    expect(swarm[0]?.pointer).toEqual(swarmContent(referenceCid(SWARM_ETH.feedManifestRoot)))
  })

  describe('text records', () => {
    const ARWEAVE = 'ZnV0dXJlLW9mLXRoZS13ZWItMDEyMzQ1Njc4OWFiY2Q'
    const TEXTS = { 'content.ipfs': `ipfs://${cid.toString()}`, 'content.https': 'https://example.com/app', url: 'https://example.com/about?x=1', 'content.arw': `ar://${ARWEAVE}` }

    it('reads the contenthash and every text key in one call at the proven block, and gives each record its type and key', async () => {
      const p = provider(resolving({ contenthash: IPFS_CONTENTHASH, texts: TEXTS }))
      const records = await resolverOf({ provider: p, ccipRequest: noCcip }).resolve('vitalik.eth')
      const provenance = HELIOS_CHAIN
      expect(records).toEqual([
        { type: 'contenthash', pointer: ipfsContent(cid.toString()), provenance },
        { type: 'ipfs', key: 'content.ipfs', pointer: ipfsContent(cid.toString()), provenance },
        { type: 'arw', key: 'content.arw', pointer: arweaveContent(ARWEAVE), provenance },
        { type: 'https', key: 'content.https', pointer: { kind: 'url', scheme: 'https', url: 'https://example.com/app' }, provenance },
        { type: 'link', key: 'url', pointer: { kind: 'link', url: 'https://example.com/about?x=1' }, provenance }
      ])
      expect(p.calls).toHaveLength(1)
      expect(p.calls[0]?.block).toBe(toHex(PROVEN))
    })

    it('reads a name with text records and no contenthash', async () => {
      const records = await resolverOf({ provider: provider(resolving({ texts: TEXTS })), ccipRequest: noCcip }).resolve('vitalik.eth')
      expect(records.map((r) => r.type)).toEqual(['ipfs', 'arw', 'https', 'link'])
    })

    it('leaves the others when one key is absent, unsupported or empty', async () => {
      const records = await resolverOf({
        provider: provider(resolving({ contenthash: { error: 'UnsupportedResolverProfile' }, texts: { ...TEXTS, 'content.ipfs': { error: 'UnsupportedResolverProfile' }, 'content.arw': '' } })),
        ccipRequest: noCcip
      }).resolve('vitalik.eth')
      expect(records.map((r) => r.type)).toEqual(['https', 'link'])
    })

    it('leaves the others when the resolver or its gateway failed for one item', async () => {
      const records = await resolverOf({
        provider: provider(resolving({ contenthash: IPFS_CONTENTHASH, texts: { ...TEXTS, 'content.https': { error: 'HttpError' }, 'content.ipfs': { error: 'ResolverError' } } })),
        ccipRequest: noCcip
      }).resolve('vitalik.eth')
      expect(records.map((r) => r.type)).toEqual(['contenthash', 'arw', 'link'])
    })

    it('is unavailable, not a link alone, when every record failed but the url answered', async () => {
      const failing = Object.fromEntries(TEXT_KEYS.filter((key) => key !== 'url').map((key) => [key, { error: 'ResolverError' } as const]))
      await expect(resolverOf({ provider: provider(resolving({ contenthash: { error: 'HttpError' }, texts: { ...failing, url: 'https://example.com' } })), ccipRequest: noCcip }).resolve('vitalik.eth'))
        .rejects.toMatchObject({ failure: 'unavailable' })
    })

    it('is unavailable, never absent, when nothing could be read because items failed', async () => {
      const failing = Object.fromEntries(TEXT_KEYS.map((key) => [key, { error: 'ResolverError' } as const]))
      await expect(resolverOf({ provider: provider(resolving({ contenthash: { error: 'HttpError' }, texts: failing })), ccipRequest: noCcip }).resolve('vitalik.eth'))
        .rejects.toMatchObject({ failure: 'unavailable' })
    })

    it('drops a value that is not a well-formed record of its key, and the url of another scheme', async () => {
      const records = await resolverOf({
        provider: provider(resolving({ texts: { 'content.https': 'https://example.com/?q=1', 'content.ipfs': 'not a cid', 'content.ddoc': 'sha256:' + 'ab'.repeat(32), url: 'javascript:alert(1)' } })),
        ccipRequest: noCcip
      }).resolve('vitalik.eth')
      expect(records.map((r) => r.type)).toEqual(['ddoc'])
    })

    it('reports a name whose resolver is missing as not found, in one call', async () => {
      const p = provider(() => { throw revert(encodeErrorResult({ abi: universalResolverAbi, errorName: 'ResolverNotFound', args: ['0x00'] })) })
      await expect(resolverOf({ provider: p, ccipRequest: noCcip }).resolve('nobody.eth')).rejects.toMatchObject({ failure: 'not-found' })
      expect(p.calls).toHaveLength(1)
    })

    it.each(['reverts-resolver-error', 'reverts-unsupported', 'answers-garbage'] as const)('reads each record on its own, at the proven block, when the multicall %s', async (mode) => {
      const p = provider(resolving({ contenthash: IPFS_CONTENTHASH, texts: TEXTS }, mode))
      const log: string[] = []
      const records = await resolverOf({ provider: p, ccipRequest: noCcip, log: (m) => log.push(m) }).resolve('vitalik.eth')
      expect(records.map((r) => r.type)).toEqual(['contenthash', 'ipfs', 'arw', 'https', 'link'])
      expect(p.calls).toHaveLength(1 + 11)
      expect(new Set(p.calls.map((c) => c.block))).toEqual(new Set([toHex(PROVEN)]))
      expect(log).toHaveLength(1)
      expect(log[0]).toContain('did not answer the name as one multicall')
      expect(log[0]).not.toContain('vitalik')
    })

    it('does not fall back for a multicall that answers, and logs nothing', async () => {
      const log: string[] = []
      await resolverOf({ provider: provider(resolving({ texts: TEXTS })), ccipRequest: noCcip, log: (m) => log.push(m) }).resolve('vitalik.eth')
      expect(log).toEqual([])
    })

    it('treats an item the resolver reverts for, in the fallback, as absent, and keeps a whole-name revert whole', async () => {
      const answer = resolving({ contenthash: IPFS_CONTENTHASH, texts: { ...TEXTS, 'content.https': { error: 'UnsupportedResolverProfile' } } }, 'reverts-resolver-error')
      const p = provider((call) => {
        const decoded = decodeFunctionData({ abi: universalResolverAbi, data: call.data })
        const inner = decodeFunctionData({ abi: profileAbi, data: (decoded.args as readonly [Hex, Hex])[1] })
        if (inner.functionName === 'text' && inner.args[1] === 'content.http') throw revert(encodeErrorResult({ abi: universalResolverAbi, errorName: 'HttpError', args: [500, 'x'] }))
        return answer(call)
      })
      const records = await resolverOf({ provider: p, ccipRequest: noCcip }).resolve('vitalik.eth')
      expect(records.map((r) => r.type)).toEqual(['contenthash', 'ipfs', 'arw', 'link'])

      const whole = provider((call) => {
        const decoded = decodeFunctionData({ abi: universalResolverAbi, data: call.data })
        const inner = decodeFunctionData({ abi: profileAbi, data: (decoded.args as readonly [Hex, Hex])[1] })
        if (inner.functionName === 'multicall') throw revert(encodeErrorResult({ abi: universalResolverAbi, errorName: 'ResolverError', args: ['0x'] }))
        throw revert(encodeErrorResult({ abi: universalResolverAbi, errorName: 'ResolverNotFound', args: ['0x00'] }))
      })
      await expect(resolverOf({ provider: whole, ccipRequest: noCcip }).resolve('vitalik.eth')).rejects.toMatchObject({ failure: 'not-found' })
    })

    /** A resolver whose every call, but the multicall's, sends the reader to a batch gateway; the callback fails on a query that failed, as the Universal Resolver's does. */
    function offchainEach (queryCount: number, multicallOffchain: boolean): Eip1193Provider & { calls: Call[], methods: string[] } {
      const queries = Array.from({ length: queryCount }, (_, i) => ({ sender: RESOLVER_ADDRESS, urls: [`https://g${String(i)}.example/{data}`], data: '0xab' } as const))
      const callData = encodeFunctionData({ abi: batchGatewayAbi, functionName: 'query', args: [queries] })
      const offchain = revert(encodeErrorResult({ abi: universalResolverAbi, errorName: 'OffchainLookup', args: [UNIVERSAL_RESOLVER, ['x-batch-gateway:true'], callData, '0x12345678', '0x99'] }))
      const answer = resolving({ contenthash: IPFS_CONTENTHASH }, 'reverts-resolver-error', 'many.eth')
      return provider((call) => {
        if (call.data.startsWith('0x12345678')) {
          const [response] = decodeAbiParameters([{ type: 'bytes' }, { type: 'bytes' }], `0x${call.data.slice(10)}`)
          const [failures] = decodeFunctionResult({ abi: batchGatewayAbi, functionName: 'query', data: response })
          if (failures.some(Boolean)) throw revert(encodeErrorResult({ abi: universalResolverAbi, errorName: 'HttpError', args: [500, 'a query failed'] }))
          return resolving({ contenthash: IPFS_CONTENTHASH }, 'answers', 'many.eth')(call)
        }
        const decoded = decodeFunctionData({ abi: universalResolverAbi, data: call.data })
        const inner = decodeFunctionData({ abi: profileAbi, data: (decoded.args as readonly [Hex, Hex])[1] })
        if (inner.functionName === 'multicall' && !multicallOffchain) return answer(call)
        throw offchain
      })
    }

    it('shares one offchain budget across every item read on its own', async () => {
      expect(MAX_CCIP_QUERIES).toBe(22)
      let asked = 0
      // Eleven items of three queries each is 33; the budget is for the whole name.
      await resolverOf({ provider: offchainEach(3, false), ccipRequest: async () => { asked++; return '0xfeed' } }).resolve('many.eth').catch(() => [])
      expect(asked).toBe(MAX_CCIP_QUERIES)
    })

    it('gives unavailable, not an absence, when the budget runs out before the records could be read', async () => {
      let asked = 0
      await expect(resolverOf({ provider: offchainEach(40, true), ccipRequest: async () => { asked++; return '0xfeed' } }).resolve('many.eth')).rejects.toMatchObject({ failure: 'unavailable' })
      expect(asked).toBe(MAX_CCIP_QUERIES)
    })
  })
  describe('the Ethereum nodes the person chose', () => {
    const entry = (id: string, name: string, proven: boolean, p: Eip1193Provider): EthNetEntry => ({ id, name, proven, provider: p })
    const notSynced = (): Eip1193Provider => ({ request: async () => { throw new ResolutionError('not-synced', 'still syncing') } })

    it('names Helios, proven, as the node that answered', async () => {
      const [record] = await resolverOf({ provider: provider(answering(IPFS_CONTENTHASH)), ccipRequest: noCcip }).resolve('vitalik.eth')
      expect(record?.provenance).toEqual({ via: 'chain', block: 20_000_000, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } })
    })

    it('uses the first node that answers, and names it with its level', async () => {
      const second = provider(answering(IPFS_CONTENTHASH))
      const log: string[] = []
      const resolver = createEnsResolver({ ethNet: () => [entry('helios', 'Helios', true, notSynced()), entry('drpc', 'dRPC', false, second)], log: (m) => log.push(m) })
      const [record] = await resolver.resolve('vitalik.eth')
      expect(record?.provenance).toEqual({ via: 'chain', block: 20_000_000, offchain: false, answeredBy: { id: 'drpc', provider: 'dRPC', proven: false } })
      expect(log.join()).toContain('Helios could not answer for the name')
      expect(log.join()).not.toContain('vitalik')
    })

    it('does not ask the next node after an answer about the name itself', async () => {
      const first = provider(() => { throw revert(encodeErrorResult({ abi: universalResolverAbi, errorName: 'ResolverNotFound', args: ['0x00'] })) })
      const second = provider(answering(IPFS_CONTENTHASH))
      const resolver = createEnsResolver({ ethNet: () => [entry('helios', 'Helios', true, first), entry('drpc', 'dRPC', false, second)] })
      await expect(resolver.resolve('nobody.eth')).rejects.toMatchObject({ failure: 'not-found' })
      expect(second.methods).toEqual([])
    })

    it('passes a name that needs an offchain lookup from a node that follows none to the next, after one call', async () => {
      const callData = encodeFunctionData({ abi: batchGatewayAbi, functionName: 'query', args: [[{ sender: RESOLVER_ADDRESS, urls: ['https://gateway.example/{sender}/{data}.json'], data: '0xabcdef' }]] })
      const offchain = revert(encodeErrorResult({ abi: universalResolverAbi, errorName: 'OffchainLookup', args: [UNIVERSAL_RESOLVER, ['x-batch-gateway:true'], callData, '0x12345678', '0x99'] }))
      const first = provider(() => { throw offchain })
      const second = provider(answering(IPFS_CONTENTHASH))
      const resolver = createEnsResolver({ ethNet: () => [entry('plain', 'Plain', true, first), entry('drpc', 'dRPC', false, second)] })
      const [record] = await resolver.resolve('vitalik.eth')
      expect(record?.provenance).toMatchObject({ answeredBy: { id: 'drpc' } })
      expect(first.calls).toHaveLength(1)
    })

    it('ends the walk on a failed proof, so the next node cannot hide it with an unproven answer', async () => {
      const lying: Eip1193Provider = { request: async () => { throw new ResolutionError('unverifiable', 'a proof failed') } }
      const second = provider(answering(IPFS_CONTENTHASH))
      const resolver = createEnsResolver({ ethNet: () => [entry('helios', 'Helios', true, lying), entry('drpc', 'dRPC', false, second)] })
      await expect(resolver.resolve('vitalik.eth')).rejects.toMatchObject({ failure: 'unverifiable' })
      expect(second.methods).toEqual([])
    })

    it('fails with the most specific failure when no node could answer', async () => {
      const lying: Eip1193Provider = { request: async () => { throw new ResolutionError('unverifiable', 'a proof failed') } }
      const resolver = createEnsResolver({ ethNet: () => [entry('a', 'A', true, notSynced()), entry('b', 'B', true, lying)] })
      await expect(resolver.resolve('vitalik.eth')).rejects.toMatchObject({ failure: 'unverifiable' })
    })

    it('is unavailable when the person has chosen no node', async () => {
      await expect(createEnsResolver({ ethNet: () => [] }).resolve('vitalik.eth')).rejects.toMatchObject({ failure: 'unavailable' })
    })

    it('reads the order at each resolution, so a change applies to the next name', async () => {
      const helios = provider(answering(IPFS_CONTENTHASH))
      const drpc = provider(answering(IPFS_CONTENTHASH))
      let order = [entry('helios', 'Helios', true, helios), entry('drpc', 'dRPC', false, drpc)]
      const resolver = createEnsResolver({ ethNet: () => order })
      expect((await resolver.resolve('one.eth'))[0]?.provenance).toMatchObject({ answeredBy: { provider: 'Helios' } })
      order = [order[1]!, order[0]!]
      expect((await resolver.resolve('two.eth'))[0]?.provenance).toMatchObject({ answeredBy: { id: 'drpc', provider: 'dRPC', proven: false } })
    })

    it('stops walking the nodes once the load is cancelled', async () => {
      const cancelled = new AbortController()
      const first: Eip1193Provider = { request: async () => { cancelled.abort(); throw new ResolutionError('unavailable', 'gone') } }
      const second = provider(answering(IPFS_CONTENTHASH))
      const resolver = createEnsResolver({ ethNet: () => [entry('a', 'A', true, first), entry('b', 'B', false, second)] })
      await expect(resolver.resolve('vitalik.eth', cancelled.signal)).rejects.toMatchObject({ failure: 'unavailable' })
      expect(second.methods).toEqual([])
    })
  })
})
