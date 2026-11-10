import { describe, expect, it } from 'vitest'
import { decodeFunctionData, encodeErrorResult, encodeFunctionData, encodeFunctionResult, parseAbi, toHex } from 'viem'
import type { Hex } from 'viem'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { UNIVERSAL_RESOLVER, createEnsResolver } from '../resolver.js'
import type { CcipRequest, CcipRequestParameters, Eip1193Provider } from '../resolver.js'
import { heliosOnly } from '../eth-net-selection.js'
import type { EthNetEntry } from '../eth-net-selection.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../offchain-words.js'
import { TEXT_RECORD_TYPES } from '../record-keys.js'
import { ResolutionError } from '../../resolution/records.js'

const universalResolverAbi = parseAbi([
  'function resolveWithGateways(bytes name, bytes data, string[] gateways) view returns (bytes result, address resolver)',
  'error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)'
])
const profileAbi = parseAbi([
  'function contenthash(bytes32 node) view returns (bytes)',
  'function text(bytes32 node, string key) view returns (string)',
  'function multicall(bytes[] data) view returns (bytes[] results)'
])

const RESOLVER_ADDRESS = '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63'
const BLOCK = 19_000_000n
const CALLBACK = '0x12345678'
const cid = CID.createV1(0x70, await sha256.digest(new TextEncoder().encode('site')))
const IPFS_CONTENTHASH = toHex(new Uint8Array([0xe3, 0x01, ...cid.bytes]))
const batchGatewayAbi = parseAbi(['function query((address sender, string[] urls, bytes data)[]) returns (bool[] failures, bytes[] responses)'])
/** The batch the Universal Resolver asks the client to run: one query, to a gateway the name's resolver chose. */
const BATCH = encodeFunctionData({ abi: batchGatewayAbi, functionName: 'query', args: [[{ sender: RESOLVER_ADDRESS, urls: ['https://gateway.example/{sender}/{data}.json'], data: '0xabcdef' }]] })
const LOOKUP = encodeErrorResult({ abi: universalResolverAbi, errorName: 'OffchainLookup', args: [UNIVERSAL_RESOLVER, ['x-batch-gateway:true'], BATCH, CALLBACK, '0x99'] })

const revert = (data: Hex): Error => Object.assign(new Error('execution reverted'), { code: 3, data })
const wrap = (result: Hex): Hex => encodeFunctionResult({ abi: universalResolverAbi, functionName: 'resolveWithGateways', result: [result, RESOLVER_ADDRESS] })
const contenthashAnswer = (): Hex => encodeFunctionResult({ abi: profileAbi, functionName: 'contenthash', result: IPFS_CONTENTHASH })
const emptyTextAnswer = (): Hex => encodeFunctionResult({ abi: profileAbi, functionName: 'text', result: '' })

/** What the name's resolver answers once its records are read: the contenthash it holds and no text record, for a multicall of every item or for one item. */
function recordsFor (inner: Hex): Hex {
  const decoded = decodeFunctionData({ abi: profileAbi, data: inner })
  if (decoded.functionName === 'multicall') {
    const items = (decoded.args[0] as readonly Hex[]).map((each) => decodeFunctionData({ abi: profileAbi, data: each }).functionName === 'contenthash' ? contenthashAnswer() : emptyTextAnswer())
    return wrap(encodeFunctionResult({ abi: profileAbi, functionName: 'multicall', result: items }))
  }
  return wrap(decoded.functionName === 'contenthash' ? contenthashAnswer() : emptyTextAnswer())
}

/** What a callback answers: the multicall of the contenthash and every text record the resolver asks for. */
const answerAll = (): Hex => wrap(encodeFunctionResult({ abi: profileAbi, functionName: 'multicall', result: [contenthashAnswer(), ...TEXT_RECORD_TYPES.map(emptyTextAnswer)] }))

interface Asked { readonly method: string, readonly ccipRead: boolean | undefined }

/**
 * A chain whose names in `offchain` keep their records behind an offchain lookup: a call of the Universal Resolver for one reverts with the lookup
 * unless the node is told to follow it (`ccipRead` true). The light client is never told, so a lookup reaches the resolver as a revert and its
 * callback as a call of its own.
 */
function chainOf (offchain: readonly string[]): Eip1193Provider & { readonly asked: Asked[] } {
  const asked: Asked[] = []
  return {
    asked,
    async request ({ method, params, ccipRead }) {
      asked.push({ method, ccipRead })
      if (method === 'eth_getBlockByNumber') return { number: toHex(BLOCK) }
      const [tx] = params as [{ data: Hex }]
      if (tx.data.startsWith(CALLBACK)) return answerAll()
      const { args } = decodeFunctionData({ abi: universalResolverAbi, data: tx.data })
      const [dnsName, inner] = args as readonly [Hex, Hex, readonly string[]]
      const label = Buffer.from(dnsName.slice(2), 'hex').toString('latin1')
      if (offchain.some((name) => label.includes(name)) && ccipRead !== true) throw revert(LOOKUP)
      return recordsFor(inner)
    }
  }
}

const callsOf = (chain: { readonly asked: readonly Asked[] }): Asked[] => chain.asked.filter((each) => each.method === 'eth_call')

const counting = (): { readonly request: CcipRequest, readonly asked: CcipRequestParameters[] } => {
  const asked: CcipRequestParameters[] = []
  return { asked, request: async (parameters) => { asked.push(parameters); return '0xfeed' } }
}

describe('a lookup told to follow no offchain gateway, through the light client', () => {
  it('never calls the gateway request for a name whose records are offchain, and says the name is answered off the chain', async () => {
    const { asked, request } = counting()
    const chain = chainOf(['offchain'])
    const failure = await createEnsResolver({ ethNet: heliosOnly(chain), ccipRequest: request }).resolve('offchain.eth', undefined, undefined, { ccipRead: false }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ResolutionError)
    expect(failure).toMatchObject({ failure: 'unavailable', message: OFFCHAIN_NOT_FOLLOWED })
    expect(asked).toEqual([])
    // The one call that reverted with the lookup is all it asked: it does not read each record on its own after it.
    expect(callsOf(chain)).toHaveLength(1)
  })

  it('follows the same lookup when it is not told otherwise, so the refusal is the option\'s and not the fixture\'s', async () => {
    const { asked, request } = counting()
    const records = await createEnsResolver({ ethNet: heliosOnly(chainOf(['offchain'])), ccipRequest: request }).resolve('offchain.eth')
    expect(asked).toHaveLength(1)
    expect(records[0]?.provenance).toMatchObject({ via: 'chain', offchain: true })
  })

  it('answers a name whose records are onchain as it always does', async () => {
    const { asked, request } = counting()
    const answered = await createEnsResolver({ ethNet: heliosOnly(chainOf(['offchain'])), ccipRequest: request }).resolve('plain.eth', undefined, undefined, { ccipRead: false })
    expect(answered).toEqual([{ type: 'contenthash', pointer: { kind: 'ipfs', cid: cid.toString() }, provenance: { via: 'chain', block: Number(BLOCK), offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }])
    expect(asked).toEqual([])
  })
})

const installed = (provider: Eip1193Provider, name = 'dRPC'): EthNetEntry => ({ id: name, name, proven: false, followsOffchain: true, provider })

describe('a lookup told to follow no offchain gateway, through a node that follows them itself', () => {
  it('never tells the node to follow one, asks it once, and says the name is answered off the chain', async () => {
    const node = chainOf(['offchain'])
    const { asked, request } = counting()
    const failure = await createEnsResolver({ ethNet: () => [installed(node)], ccipRequest: request }).resolve('offchain.eth', undefined, undefined, { ccipRead: false }).catch((error: unknown) => error)
    expect(failure).toMatchObject({ failure: 'unavailable', message: OFFCHAIN_NOT_FOLLOWED })
    expect(callsOf(node).map((each) => each.ccipRead)).toEqual([false])
    expect(asked).toEqual([])
  })

  it('tells the node to follow them when it is not told otherwise, so the refusal is the option\'s', async () => {
    const node = chainOf(['offchain'])
    await createEnsResolver({ ethNet: () => [installed(node)], ccipRequest: counting().request }).resolve('offchain.eth')
    expect(callsOf(node).some((each) => each.ccipRead === true)).toBe(true)
  })

  it('reads a name whose records are onchain in one call, told to follow nothing', async () => {
    const node = chainOf(['offchain'])
    const answered = await createEnsResolver({ ethNet: () => [installed(node)], ccipRequest: counting().request }).resolve('plain.eth', undefined, undefined, { ccipRead: false })
    expect(answered).toHaveLength(1)
    expect(callsOf(node).map((each) => each.ccipRead)).toEqual([false])
  })

  it('does not pass a refused lookup to the next node: the name is answered off the chain whichever node is asked', async () => {
    const first = chainOf(['offchain'])
    const second = chainOf(['offchain'])
    const failure = await createEnsResolver({ ethNet: () => [installed(first, 'first'), installed(second, 'second')], ccipRequest: counting().request }).resolve('offchain.eth', undefined, undefined, { ccipRead: false }).catch((error: unknown) => error)
    expect(failure).toMatchObject({ failure: 'unavailable', message: OFFCHAIN_NOT_FOLLOWED })
    expect(second.asked).toEqual([])
  })
})

/**
 * A chain whose multicall answer is not one entry per record, so that each record is read on its own, and whose names in `offchain` keep each
 * record behind an offchain lookup unless the node is told to follow it (`ccipRead` true).
 */
function chainOfSingleReads (offchain: readonly string[]): Eip1193Provider & { readonly asked: Asked[] } {
  const asked: Asked[] = []
  return {
    asked,
    async request ({ method, params, ccipRead }) {
      asked.push({ method, ccipRead })
      if (method === 'eth_getBlockByNumber') return { number: toHex(BLOCK) }
      const [tx] = params as [{ data: Hex }]
      if (tx.data.startsWith(CALLBACK)) return wrap(contenthashAnswer())
      const { args } = decodeFunctionData({ abi: universalResolverAbi, data: tx.data })
      const [dnsName, inner] = args as readonly [Hex, Hex, readonly string[]]
      const label = Buffer.from(dnsName.slice(2), 'hex').toString('latin1')
      const together = decodeFunctionData({ abi: profileAbi, data: inner }).functionName === 'multicall'
      if (together) return wrap(encodeFunctionResult({ abi: profileAbi, functionName: 'multicall', result: [] }))
      if (offchain.some((name) => label.includes(name)) && ccipRead !== true) throw revert(LOOKUP)
      return recordsFor(inner)
    }
  }
}

describe('a lookup told to follow no offchain gateway, when the records are read one at a time', () => {
  it('tells the node to follow none for any record and says the name is answered off the chain', async () => {
    const node = chainOfSingleReads(['offchain'])
    const { asked, request } = counting()
    const failure = await createEnsResolver({ ethNet: () => [installed(node)], ccipRequest: request }).resolve('offchain.eth', undefined, undefined, { ccipRead: false }).catch((error: unknown) => error)
    expect(failure).toMatchObject({ failure: 'unavailable', message: OFFCHAIN_NOT_FOLLOWED })
    expect(callsOf(node).length).toBeGreaterThan(1)
    expect(callsOf(node).every((each) => each.ccipRead === false)).toBe(true)
    expect(asked).toEqual([])
  })

  it('tells the node to follow them for a record when it is not told otherwise, so the fallback is what the refusal covers', async () => {
    const node = chainOfSingleReads(['offchain'])
    await createEnsResolver({ ethNet: () => [installed(node)], ccipRequest: counting().request }).resolve('offchain.eth')
    expect(callsOf(node).some((each) => each.ccipRead === true)).toBe(true)
  })

  it('reads each record of the light client on its own without a gateway request', async () => {
    const { asked, request } = counting()
    const chain = chainOfSingleReads(['offchain'])
    const failure = await createEnsResolver({ ethNet: heliosOnly(chain), ccipRequest: request }).resolve('offchain.eth', undefined, undefined, { ccipRead: false }).catch((error: unknown) => error)
    expect(failure).toMatchObject({ failure: 'unavailable', message: OFFCHAIN_NOT_FOLLOWED })
    expect(asked).toEqual([])
  })
})
