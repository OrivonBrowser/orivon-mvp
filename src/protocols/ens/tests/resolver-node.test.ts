import { describe, expect, it } from 'vitest'
import { decodeFunctionData, encodeErrorResult, encodeFunctionResult, parseAbi, toHex } from 'viem'
import type { Hex } from 'viem'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { HELIOS, ResolutionError } from '../../resolution/records.js'
import { createEnsResolver, UNIVERSAL_RESOLVER } from '../resolver.js'
import type { CcipRequest, Eip1193Provider } from '../resolver.js'
import { heliosEntry } from '../eth-net-selection.js'
import { ethNodeProvider } from '../../verifier-host/eth-node-provider.js'
import { createNodeAsker } from '../../verifier-host/node-asker.js'
import type { FromHost } from '../../verifier-host/protocol.js'
import { USE_LIMITS } from '../../../contracts/index.js'
import type { EthNetEntry } from '../eth-net-selection.js'

// The path of a node that follows offchain lookups itself (an installed node, reached through main): the resolver asks it not to for
// all the records at once, and for each record on its own, told to follow, only when the one call needed a lookup.

const universalResolverAbi = parseAbi([
  'function resolveWithGateways(bytes name, bytes data, string[] gateways) view returns (bytes result, address resolver)',
  'error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)',
  'error HttpError(uint16 status, string message)',
  'error ResolverNotFound(bytes name)'
])
const profileAbi = parseAbi([
  'function contenthash(bytes32 node) view returns (bytes)',
  'function text(bytes32 node, string key) view returns (string)',
  'function multicall(bytes[] data) view returns (bytes[] results)'
])

const RESOLVER_ADDRESS = '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63'
const BLOCK = 19_000_000n
const cid = CID.createV1(0x70, await sha256.digest(new TextEncoder().encode('site')))
const IPFS_CONTENTHASH = toHex(new Uint8Array([0xe3, 0x01, ...cid.bytes]))
const LOOKUP = encodeErrorResult({ abi: universalResolverAbi, errorName: 'OffchainLookup', args: [UNIVERSAL_RESOLVER, ['x-batch-gateway:true'], '0x1234', '0x12345678', '0x99'] })

function revert (data: Hex): Error {
  return Object.assign(new Error('execution reverted'), { code: 3, data })
}

interface Asked { readonly method: string, readonly params: unknown, readonly ccipRead: boolean | undefined, readonly deadlineAt: number | undefined, readonly block?: unknown }

const wrap = (result: Hex): Hex => encodeFunctionResult({ abi: universalResolverAbi, functionName: 'resolveWithGateways', result: [result, RESOLVER_ADDRESS] })

/** What the name's resolver answers for one item: the contenthash it holds, and no text record. */
function item (inner: Hex): Hex {
  const decoded = decodeFunctionData({ abi: profileAbi, data: inner })
  return decoded.functionName === 'contenthash'
    ? encodeFunctionResult({ abi: profileAbi, functionName: 'contenthash', result: IPFS_CONTENTHASH })
    : encodeFunctionResult({ abi: profileAbi, functionName: 'text', result: '' })
}

/** A node as the host reaches one: the newest block it has, and `eth_call`, which `answer` serves knowing whether the call told it to follow lookups. */
function node (answer: (innerOf: Hex, ccipRead: boolean | undefined) => Hex): Eip1193Provider & { readonly asked: Asked[] } {
  const asked: Asked[] = []
  return {
    asked,
    async request ({ method, params, ccipRead, deadlineAt, signal }) {
      signal?.throwIfAborted()
      const [tx, block] = (Array.isArray(params) ? params : []) as [{ data: Hex }?, unknown?]
      asked.push({ method, params, ccipRead, deadlineAt, ...(block === undefined ? {} : { block }) })
      if (method === 'eth_getBlockByNumber') return { number: toHex(BLOCK) }
      if (method === 'eth_call' && tx !== undefined) {
        const { args } = decodeFunctionData({ abi: universalResolverAbi, data: tx.data })
        return answer((args as readonly [Hex, Hex, readonly string[]])[1], ccipRead)
      }
      throw new Error(`unexpected ${method}`)
    }
  }
}

/** The answer of a node whose resolver reads the records offchain: told to follow nothing, a multicall reverts with the lookup; each item on its own is answered. */
function offchainAnswers (inner: Hex, ccipRead: boolean | undefined): Hex {
  const decoded = decodeFunctionData({ abi: profileAbi, data: inner })
  if (decoded.functionName === 'multicall') {
    if (ccipRead !== true) throw revert(LOOKUP)
    return wrap(encodeFunctionResult({ abi: profileAbi, functionName: 'multicall', result: (decoded.args[0] as readonly Hex[]).map(item) }))
  }
  if (ccipRead !== true) throw revert(LOOKUP)
  return wrap(item(inner))
}

/** The same node when its resolver holds the records onchain: one call answers all of them. */
function onchainAnswers (inner: Hex): Hex {
  const decoded = decodeFunctionData({ abi: profileAbi, data: inner })
  if (decoded.functionName !== 'multicall') throw new Error('an onchain name is read in one call')
  return wrap(encodeFunctionResult({ abi: profileAbi, functionName: 'multicall', result: (decoded.args[0] as readonly Hex[]).map(item) }))
}

const installed = (provider: Eip1193Provider): EthNetEntry => ({ id: 'n1', name: 'dRPC', proven: false, followsOffchain: true, provider })
const noCcip: CcipRequest = async () => { throw new Error('the resolver follows no lookup for a node that follows them itself') }
const UNPROVEN = { id: 'n1', provider: 'dRPC', proven: false }

describe('the ENS resolver, reading through a node that follows offchain lookups itself', () => {
  it('reads every record in one call that tells the node not to follow a lookup, and says the node answered, unproven', async () => {
    const dRPC = node(onchainAnswers)
    const records = await createEnsResolver({ ethNet: () => [installed(dRPC)], ccipRequest: noCcip }).resolve('plain.eth')
    expect(records).toEqual([{ type: 'contenthash', pointer: { kind: 'ipfs', cid: cid.toString() }, provenance: { via: 'chain', block: Number(BLOCK), offchain: false, answeredBy: UNPROVEN } }])
    const calls = dRPC.asked.filter((each) => each.method === 'eth_call')
    expect(calls).toHaveLength(1)
    expect(calls[0]?.ccipRead).toBe(false)
  })

  it('reads each record in a call of its own, told to follow, when the one call needed a lookup, and marks the records offchain', async () => {
    const dRPC = node(offchainAnswers)
    const records = await createEnsResolver({ ethNet: () => [installed(dRPC)], ccipRequest: noCcip }).resolve('offchain.eth')
    expect(records).toEqual([{ type: 'contenthash', pointer: { kind: 'ipfs', cid: cid.toString() }, provenance: { via: 'chain', block: Number(BLOCK), offchain: true, answeredBy: UNPROVEN } }])
    const calls = dRPC.asked.filter((each) => each.method === 'eth_call')
    // One call for all, then one for the contenthash and each of the eight text keys: a node follows at most 4 lookups in one call.
    expect(calls.map((each) => each.ccipRead)).toEqual([false, ...Array.from({ length: 9 }, () => true)])
  })

  it('never calls the resolver\'s own function for a lookup, whatever the node reverts with', async () => {
    let own = 0
    const dRPC = node(offchainAnswers)
    await createEnsResolver({ ethNet: () => [installed(dRPC)], ccipRequest: async () => { own++; return '0x' } }).resolve('offchain.eth')
    expect(own).toBe(0)
  })

  it('pins every call to the newest block the node reports, and gives each the time it has left', async () => {
    const dRPC = node(offchainAnswers)
    const before = Date.now()
    await createEnsResolver({ ethNet: () => [installed(dRPC)], ccipRequest: noCcip }).resolve('offchain.eth')
    const calls = dRPC.asked.filter((each) => each.method === 'eth_call')
    expect(calls.every((each) => each.block === toHex(BLOCK))).toBe(true)
    const deadlines = dRPC.asked.map((each) => each.deadlineAt)
    expect(deadlines.every((at) => typeof at === 'number' && at > before)).toBe(true)
  })

  it('sends the light client no flag about lookups: it follows them in this process', async () => {
    const helios = node(onchainAnswers)
    await createEnsResolver({ ethNet: () => [heliosEntry(helios)], ccipRequest: noCcip }).resolve('plain.eth')
    expect(helios.asked.every((each) => each.ccipRead === undefined)).toBe(true)
  })

  it('passes the name to the next node when the first could not answer, and the record then says the light client proved it', async () => {
    const down = node(() => { throw new ResolutionError('unavailable', 'your Ethereum node, dRPC, could not answer') })
    const helios = node(onchainAnswers)
    const records = await createEnsResolver({ ethNet: () => [installed(down), heliosEntry(helios)], ccipRequest: noCcip }).resolve('plain.eth')
    expect(records[0]?.provenance).toMatchObject({ answeredBy: HELIOS })
  })

  it('gives the first node a share of the time only, so a node that never answers leaves the light client time', async () => {
    const silent: Eip1193Provider = {
      request: async ({ signal }) => await new Promise<never>((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(new ResolutionError('unavailable', 'stopped')) }, { once: true }) })
    }
    const helios = node(onchainAnswers)
    const records = await createEnsResolver({ ethNet: () => [installed(silent), heliosEntry(helios)], ccipRequest: noCcip, budgetMs: () => 400 }).resolve('plain.eth')
    expect(records[0]?.provenance).toMatchObject({ answeredBy: HELIOS })
  })

  it('ends on a node\'s failed proof as on any, rather than ask a node that would hide it', async () => {
    const lies = node(() => { throw new ResolutionError('unverifiable', 'the proof failed') })
    const helios = node(onchainAnswers)
    await expect(createEnsResolver({ ethNet: () => [installed(lies), heliosEntry(helios)], ccipRequest: noCcip }).resolve('plain.eth')).rejects.toMatchObject({ failure: 'unverifiable' })
    expect(helios.asked).toEqual([])
  })

  it('reads a failed gateway behind the node as unavailable, never as a name with no records', async () => {
    const failing = node((inner, ccipRead) => {
      const decoded = decodeFunctionData({ abi: profileAbi, data: inner })
      if (decoded.functionName === 'multicall' && ccipRead !== true) throw revert(LOOKUP)
      throw revert(encodeErrorResult({ abi: universalResolverAbi, errorName: 'HttpError', args: [500, 'down'] }))
    })
    await expect(createEnsResolver({ ethNet: () => [installed(failing)], ccipRequest: noCcip }).resolve('offchain.eth')).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('is cancelled with the load: no call is made for a load that was cancelled before it began', async () => {
    const dRPC = node(onchainAnswers)
    const stopped = new AbortController()
    stopped.abort()
    await expect(createEnsResolver({ ethNet: () => [installed(dRPC)], ccipRequest: noCcip }).resolve('plain.eth', stopped.signal)).rejects.toBeDefined()
    expect(dRPC.asked).toEqual([])
  })

  it('keeps the calls two offchain names put to one node under the limit main holds a code to, and both read the node\'s records', async () => {
    let open = 0
    let most = 0
    const hexBytes = (hex: Hex): Uint8Array => Uint8Array.from(Buffer.from(hex.slice(2), 'hex'))
    const asker = createNodeAsker((message: FromHost) => {
      if (message.type !== 'code-call') return
      open++
      most = Math.max(most, open)
      setTimeout(() => {
        open--
        if (message.fn === 'getBlock') { asker.reply({ type: 'code-reply', id: message.id, ok: true, value: { number: Number(BLOCK) } }); return }
        const [transaction, , options] = message.args as [{ data: Uint8Array }, string, { ccipRead: boolean }]
        const data = `0x${Buffer.from(transaction.data).toString('hex')}` as Hex
        const { args } = decodeFunctionData({ abi: universalResolverAbi, data })
        try {
          asker.reply({ type: 'code-reply', id: message.id, ok: true, value: { data: hexBytes(offchainAnswers((args as readonly [Hex, Hex, readonly string[]])[1], options.ccipRead)) } })
        } catch (error) {
          asker.reply({ type: 'code-reply', id: message.id, ok: true, value: { offchainLookup: hexBytes((error as { data: Hex }).data) } })
        }
      }, 5)
    })
    const entry = installed(ethNodeProvider({ handle: 'n1', name: 'dRPC', onBehalfOf: 'load of a.eth' }, asker))
    const resolver = createEnsResolver({ ethNet: () => [entry], ccipRequest: noCcip })
    const names = await Promise.all(['a.eth', 'b.eth', 'c.eth', 'd.eth'].map(async (name) => await resolver.resolve(name)))
    expect(names.every((records) => records[0]?.type === 'contenthash')).toBe(true)
    expect(most).toBeLessThanOrEqual(USE_LIMITS.inFlightPerCode)
    expect(most).toBeGreaterThan(4)
  })
})

describe('the ENS resolver, saying whose word an answer of no records is', () => {
  /** The answer of a node for a name whose resolver holds no record: every item is empty. */
  function emptyAnswers (inner: Hex): Hex {
    const decoded = decodeFunctionData({ abi: profileAbi, data: inner })
    if (decoded.functionName !== 'multicall') throw new Error('an onchain name is read in one call')
    const empty = (each: Hex): Hex => decodeFunctionData({ abi: profileAbi, data: each }).functionName === 'contenthash'
      ? encodeFunctionResult({ abi: profileAbi, functionName: 'contenthash', result: '0x' })
      : encodeFunctionResult({ abi: profileAbi, functionName: 'text', result: '' })
    return wrap(encodeFunctionResult({ abi: profileAbi, functionName: 'multicall', result: (decoded.args[0] as readonly Hex[]).map(empty) }))
  }
  const noResolver = (): never => { throw revert(encodeErrorResult({ abi: universalResolverAbi, errorName: 'ResolverNotFound', args: [toHex(new Uint8Array([0]))] })) }

  it('names an installed node for an empty list and for a name it found no resolver for, which are its word alone', async () => {
    const empty = createEnsResolver({ ethNet: () => [installed(node(emptyAnswers))], ccipRequest: noCcip })
    const records = await empty.resolve('empty.eth')
    expect(records).toEqual([])
    expect(empty.unprovenAnswerBy?.(records)).toBe('dRPC')
    const missing = createEnsResolver({ ethNet: () => [installed(node(noResolver))], ccipRequest: noCcip })
    const error = await missing.resolve('missing.eth').catch((caught: unknown) => caught)
    expect(error).toMatchObject({ failure: 'not-found' })
    expect(missing.unprovenAnswerBy?.(error as ResolutionError)).toBe('dRPC')
  })

  it('names nobody for what the light client proved, for a list another node filled, and for a list it did not make', async () => {
    const proven = createEnsResolver({ ethNet: () => [heliosEntry(node(emptyAnswers))], ccipRequest: noCcip })
    const records = await proven.resolve('empty.eth')
    expect(records).toEqual([])
    expect(proven.unprovenAnswerBy?.(records)).toBeUndefined()
    const missing = createEnsResolver({ ethNet: () => [heliosEntry(node(noResolver))], ccipRequest: noCcip })
    const error = await missing.resolve('missing.eth').catch((caught: unknown) => caught)
    expect(missing.unprovenAnswerBy?.(error as ResolutionError)).toBeUndefined()
    const filled = createEnsResolver({ ethNet: () => [installed(node(onchainAnswers))], ccipRequest: noCcip })
    expect(filled.unprovenAnswerBy?.(await filled.resolve('plain.eth'))).toBeUndefined()
    expect(filled.unprovenAnswerBy?.([])).toBeUndefined()
  })

  it('names nobody when the light client answered after a node that could not', async () => {
    const down = node(() => { throw new ResolutionError('unavailable', 'your Ethereum node, dRPC, could not answer') })
    const resolver = createEnsResolver({ ethNet: () => [installed(down), heliosEntry(node(emptyAnswers))], ccipRequest: noCcip })
    const records = await resolver.resolve('empty.eth')
    expect(resolver.unprovenAnswerBy?.(records)).toBeUndefined()
  })
})
