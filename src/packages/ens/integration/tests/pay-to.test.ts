import { describe, expect, it } from 'vitest'
import { decodeFunctionData, encodeErrorResult, encodeFunctionData, encodeFunctionResult, getAddress, parseAbi, toHex } from 'viem'
import type { Address, Hex } from 'viem'
import { namehash, packetToBytes } from 'viem/ens'
import { HELIOS, ResolutionError } from '../../../../protocols/resolution/records.js'
import { heliosEntry, heliosOnly } from '../../../../protocols/verifier-host/helios-entry.js'
import type { Eip1193Provider, EthNetEntry } from '../../../../protocols/resolution/eth-net-selection.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../../../../protocols/resolution/offchain-words.js'
import { MAX_PAY_TO_CCIP_QUERIES, RECORD_NOT_AN_ACCOUNT, readNamePayTo } from '../pay-to.js'
import { UNIVERSAL_RESOLVER } from '../resolver.js'
import { BLOCK, chainNode, ethEntries, LEGACY, ME, PERMISSIONED } from './ens-chain-model.test-helpers.js'
import type { ResolverSpec, World } from './ens-chain-model.test-helpers.js'

// The account a .eth name is paid to, read through the Universal Resolver at the block the light client verified: the chain is the shared model of
// ENS (`ens-chain-model.test-helpers.ts`), a node that answers offchain wraps it, and every call a node receives is listed.

const NAME = 'pay.eth'
const ACCOUNT = `0x${'a1'.repeat(20)}` as Hex
/** BIP-173's example: the P2WPKH output for the hash 751e76e8199196d454941c45d1b3a323f1433bd6, and the address it is written as. */
const BITCOIN_SCRIPT = '0x0014751e76e8199196d454941c45d1b3a323f1433bd6' as Hex
const BITCOIN_ADDRESS = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const GNOSIS = 0x80000064

const addrAbi = parseAbi(['function addr(bytes32 node) view returns (address)', 'function addr(bytes32 node, uint256 coinType) view returns (bytes)'])
const urAbi = parseAbi([
  'function resolveWithGateways(bytes name, bytes data, string[] gateways) view returns (bytes result, address resolver)',
  'error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)',
  'error ResolverNotFound(bytes name)'
])
const ADDR_BY_COIN = '0xf1cb7e06'
const ADDR_ONLY = '0x3b3b57de'

const worldOf = (spec: Omit<Extract<ResolverSpec, { kind: 'legacy' }>, 'kind'>): World => ({ registries: ethEntries({ pay: { owner: ME, resolver: LEGACY } }), resolvers: { [LEGACY]: { kind: 'legacy', ...spec } } })
const holding = (coins: Record<number, Hex>, more: { multiCoin?: false } = {}): World => worldOf({ addrs: { [NAME]: coins }, ...more })

const revert = (data: Hex): Error => Object.assign(new Error('execution reverted'), { code: 3, data })

interface Asked { readonly method: string, readonly block?: unknown, readonly name?: Hex, readonly inner?: Hex, readonly ccipRead?: boolean }

/** `inner`, with every request it receives listed: the method, the block a call is pinned to, the name and the profile call the Universal Resolver is handed. */
function spy (inner: Eip1193Provider): Eip1193Provider & { readonly asked: Asked[] } {
  const asked: Asked[] = []
  return {
    asked,
    async request (args) {
      if (args.method !== 'eth_call') {
        asked.push({ method: args.method })
        return await inner.request(args)
      }
      const [tx, block] = args.params as [{ data: Hex }, unknown]
      const [name, profile] = decodeFunctionData({ abi: urAbi, data: tx.data }).args as unknown as readonly [Hex, Hex]
      asked.push({ method: args.method, block, name, inner: profile, ...(args.ccipRead === undefined ? {} : { ccipRead: args.ccipRead }) })
      return await inner.request(args)
    }
  }
}

const innerSelectors = (provider: { readonly asked: readonly Asked[] }): (string | undefined)[] => provider.asked.filter((each) => each.method === 'eth_call').map((each) => each.inner?.slice(0, 10))

const LOOKUP = encodeErrorResult({ abi: urAbi, errorName: 'OffchainLookup', args: [UNIVERSAL_RESOLVER, ['x-batch-gateway:true'], '0x1234', '0x12345678', '0x99'] })

/**
 * A node whose name's resolver answers offchain. Told not to follow, an `eth_call` reverts with the lookup. Told to follow, it reports `lookups` gateway queries to the call's
 * `onLookup`, as the light client does for each it follows, and then answers.
 */
function offchain (inner: Eip1193Provider, lookups = 1): Eip1193Provider {
  return {
    request: async (args) => {
      if (args.method !== 'eth_call') return await inner.request(args)
      if (args.ccipRead !== true) throw revert(LOOKUP)
      const done = Array.from({ length: lookups }, () => args.onLookup?.(['https://gateway.example/{sender}.json']))
      try {
        return await inner.request(args)
      } finally {
        for (const end of done) end?.()
      }
    }
  }
}

/** A node whose every `eth_call` is answered with the raw result of the Universal Resolver. */
const answering = (result: Hex): Eip1193Provider => ({
  request: async ({ method }) => method === 'eth_getBlockByNumber' ? { number: toHex(BLOCK) } : encodeFunctionResult({ abi: urAbi, functionName: 'resolveWithGateways', result: [result, LEGACY] })
})

/** A node whose resolution of every name reverts with `data`. */
const reverting = (data: Hex): Eip1193Provider => ({
  request: async ({ method }) => {
    if (method === 'eth_getBlockByNumber') return { number: toHex(BLOCK) }
    throw revert(data)
  }
})

const light = (provider: Eip1193Provider): EthNetEntry => ({ ...heliosEntry(provider), followsOffchain: 'whole-call' })
const installed = (provider: Eip1193Provider): EthNetEntry => ({ id: 'n1', name: 'dRPC', proven: false, followsOffchain: 'each-record', provider })
const down: Eip1193Provider = { request: async () => { throw new ResolutionError('unavailable', 'the node is down') } }

describe('the account a .eth name is paid to', () => {
  it('reads addr(node, coinType) through the Universal Resolver at the block the light client verified, and says so', async () => {
    const node = spy(chainNode(holding({ 60: ACCOUNT })))
    const paid = await readNamePayTo(NAME, 60, heliosOnly(node))
    expect(paid).toEqual({ recipient: getAddress(ACCOUNT), block: BLOCK, answeredBy: HELIOS, offchain: false })
    // Nothing but the block and the one call: the name and the coin asked, at that block.
    expect(node.asked).toEqual([
      { method: 'eth_getBlockByNumber' },
      { method: 'eth_call', block: toHex(BLOCK), name: toHex(packetToBytes(NAME)), inner: encodeFunctionData({ abi: addrAbi, functionName: 'addr', args: [namehash(NAME), 60n] }) }
    ])
  })

  it('reads the account of a coin other than Ethereum', async () => {
    const node = chainNode(holding({ [GNOSIS]: ACCOUNT, 0: BITCOIN_SCRIPT }))
    expect((await readNamePayTo(NAME, GNOSIS, heliosOnly(node))).recipient).toBe(getAddress(ACCOUNT))
    expect((await readNamePayTo(NAME, 0, heliosOnly(node))).recipient).toBe(BITCOIN_ADDRESS)
  })

  it('answers null for a record that is unset, empty or the zero account', async () => {
    const node = chainNode(holding({ 60: `0x${'00'.repeat(20)}` }))
    expect((await readNamePayTo(NAME, 60, heliosOnly(node))).recipient).toBeNull()
    expect((await readNamePayTo(NAME, 0, heliosOnly(node))).recipient).toBeNull()
    expect((await readNamePayTo(NAME, GNOSIS, heliosOnly(node))).recipient).toBeNull()
  })

  it('answers null for a name that has no resolver, with the block and the node that said so', async () => {
    const notFound = encodeErrorResult({ abi: urAbi, errorName: 'ResolverNotFound', args: [toHex(packetToBytes(NAME))] })
    expect(await readNamePayTo(NAME, 60, heliosOnly(reverting(notFound)))).toEqual({ recipient: null, block: BLOCK, answeredBy: HELIOS, offchain: false })
  })

  it('reads coin type 60 through addr(bytes32) when the resolver lacks the ENSIP-9 interface, and reads nothing else', async () => {
    const node = spy(chainNode(holding({ 60: ACCOUNT }, { multiCoin: false })))
    expect((await readNamePayTo(NAME, 60, heliosOnly(node))).recipient).toBe(getAddress(ACCOUNT))
    expect(innerSelectors(node)).toEqual([ADDR_BY_COIN, ADDR_ONLY])
  })

  it('reads another coin of such a resolver as no account, and never through addr(bytes32)', async () => {
    const node = spy(chainNode(holding({ 60: ACCOUNT, 0: BITCOIN_SCRIPT }, { multiCoin: false })))
    expect((await readNamePayTo(NAME, 0, heliosOnly(node))).recipient).toBeNull()
    expect(innerSelectors(node)).toEqual([ADDR_BY_COIN])
  })

  it('reads coin type 60 through addr(bytes32) alone only where the resolver lacks the interface: with it, an unset record is null', async () => {
    const node = spy(chainNode(holding({})))
    expect((await readNamePayTo(NAME, 60, heliosOnly(node))).recipient).toBeNull()
    expect(innerSelectors(node)).toEqual([ADDR_BY_COIN])
    const none = spy(chainNode(holding({}, { multiCoin: false })))
    expect((await readNamePayTo(NAME, 60, heliosOnly(none))).recipient).toBeNull()
    expect(innerSelectors(none)).toEqual([ADDR_BY_COIN, ADDR_ONLY])
  })

  it('writes a Bitcoin scriptPubkey as its address', async () => {
    expect((await readNamePayTo(NAME, 0, heliosOnly(chainNode(holding({ 0: BITCOIN_SCRIPT }))))).recipient).toBe(BITCOIN_ADDRESS)
  })

  it.each([
    ['an Ethereum record of 19 bytes', 60, `0x${'a1'.repeat(19)}`],
    ['an Ethereum record of 21 bytes', 60, `0x${'a1'.repeat(21)}`],
    ['a Bitcoin record that is no output script', 0, '0xdeadbeef'],
    ['a record of an EVM chain of 32 bytes', GNOSIS, `0x${'a1'.repeat(32)}`]
  ] as const)('answers unavailable in fixed words, never null, for %s', async (_what, coin, bytes) => {
    await expect(readNamePayTo(NAME, coin, heliosOnly(chainNode(holding({ [coin]: bytes }))))).rejects.toMatchObject({ failure: 'unavailable', message: RECORD_NOT_AN_ACCOUNT })
  })

  it('answers unavailable in the same words for an answer that is not an ABI-encoded record, and asks no other node for it', async () => {
    const next = spy(chainNode(holding({ 60: ACCOUNT })))
    await expect(readNamePayTo(NAME, 60, () => [heliosEntry(answering('0x1234')), installed(next)])).rejects.toMatchObject({ failure: 'unavailable', message: RECORD_NOT_AN_ACCOUNT })
    expect(next.asked).toEqual([])
    const bytes = spy(chainNode(holding({ 60: `0x${'a1'.repeat(19)}` })))
    await expect(readNamePayTo(NAME, 60, () => [heliosEntry(bytes), installed(next)])).rejects.toMatchObject({ message: RECORD_NOT_AN_ACCOUNT })
    expect(next.asked).toEqual([])
  })

  it('refuses a coin type this build cannot check an account of, and a name that is not a .eth name, before any call', async () => {
    const node = spy(chainNode(holding({ 60: ACCOUNT })))
    for (const coin of [0x80000000, 0x80000001, 1, 501, -1, 1.5, 2 ** 32, Number.NaN]) {
      await expect(readNamePayTo(NAME, coin, heliosOnly(node)), String(coin)).rejects.toMatchObject({ failure: 'unsupported' })
    }
    await expect(readNamePayTo('example.com', 60, heliosOnly(node))).rejects.toMatchObject({ failure: 'invalid-name' })
    await expect(readNamePayTo('Pay.eth', 60, heliosOnly(node))).rejects.toMatchObject({ failure: 'invalid-name' })
    expect(node.asked).toEqual([])
  })
})

describe('whose word the account is', () => {
  it('is proven only when the light client read it, and names the node otherwise', async () => {
    const world = holding({ 60: ACCOUNT })
    expect(await readNamePayTo(NAME, 60, () => [installed(chainNode(world))])).toEqual({ recipient: getAddress(ACCOUNT), block: BLOCK, answeredBy: { id: 'n1', provider: 'dRPC', proven: false }, offchain: false })
    expect((await readNamePayTo(NAME, 60, () => [light(chainNode(world))])).answeredBy).toEqual(HELIOS)
  })

  it('asks the next node of the person\'s order when one does not answer, and credits the node that did', async () => {
    const paid = await readNamePayTo(NAME, 60, () => [heliosEntry(down), installed(chainNode(holding({ 60: ACCOUNT })))])
    expect(paid.answeredBy).toEqual({ id: 'n1', provider: 'dRPC', proven: false })
    expect(paid.recipient).toBe(getAddress(ACCOUNT))
  })

  it('says in its log that a node could not answer, and never which name was asked, since the log is part of a report', async () => {
    const log: string[] = []
    await readNamePayTo(NAME, 60, () => [heliosEntry(down), installed(chainNode(holding({ 60: ACCOUNT })))], { log: (line) => { log.push(line) } })
    expect(log).toHaveLength(1)
    expect(log[0]).toContain('could not answer')
    expect(log.join()).not.toContain(NAME)
  })

  it('ends at a failed proof, and at an answer about the name, without asking another node', async () => {
    const next = spy(chainNode(holding({ 60: ACCOUNT })))
    const lied: Eip1193Provider = { request: async () => { throw new ResolutionError('unverifiable', 'the proof failed') } }
    await expect(readNamePayTo(NAME, 60, () => [heliosEntry(lied), installed(next)])).rejects.toMatchObject({ failure: 'unverifiable' })
    const notFound = encodeErrorResult({ abi: urAbi, errorName: 'ResolverNotFound', args: [toHex(packetToBytes(NAME))] })
    expect((await readNamePayTo(NAME, 60, () => [heliosEntry(reverting(notFound)), installed(next)])).recipient).toBeNull()
    expect(next.asked).toEqual([])
  })

  it('gives the most specific failure when no node answers, and says when none is set', async () => {
    await expect(readNamePayTo(NAME, 60, () => [heliosEntry(down), installed(down)])).rejects.toMatchObject({ failure: 'unavailable', message: 'the node is down' })
    await expect(readNamePayTo(NAME, 60, () => [])).rejects.toMatchObject({ failure: 'unavailable', message: expect.stringContaining('no Ethereum node') })
  })

  it('passes a node that does not answer in its share of the time to the next, which has what is left', async () => {
    const hangs: Eip1193Provider = { request: async ({ signal }) => await new Promise<never>((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(signal.reason) }, { once: true }) }) }
    const paid = await readNamePayTo(NAME, 60, () => [heliosEntry(hangs), installed(chainNode(holding({ 60: ACCOUNT })))], { budgetMs: () => 400 })
    expect(paid.answeredBy.provider).toBe('dRPC')
  })

  it('stops when the caller cancels', async () => {
    const cancelled = AbortSignal.abort(new Error('cancelled'))
    const node = spy(chainNode(holding({ 60: ACCOUNT })))
    await expect(readNamePayTo(NAME, 60, heliosOnly(node), { signal: cancelled })).rejects.toThrow('cancelled')
    expect(node.asked).toEqual([])
  })
})

describe('a name whose resolver answers offchain', () => {
  const world = holding({ 60: ACCOUNT })

  it('is followed by the light client in one call told to follow, which counts the lookups against the read\'s budget', async () => {
    const node = spy(offchain(chainNode(world)))
    const paid = await readNamePayTo(NAME, 60, () => [light(node)])
    expect(paid).toEqual({ recipient: getAddress(ACCOUNT), block: BLOCK, answeredBy: HELIOS, offchain: true })
    expect(node.asked.filter((each) => each.method === 'eth_call').map((each) => each.ccipRead)).toEqual([true])
  })

  it('is followed through a node main reaches in two steps: told not to follow, then, because that needed a lookup, told to', async () => {
    const node = spy(offchain(chainNode(world)))
    const paid = await readNamePayTo(NAME, 60, () => [installed(node)])
    expect(paid).toEqual({ recipient: getAddress(ACCOUNT), block: BLOCK, answeredBy: { id: 'n1', provider: 'dRPC', proven: false }, offchain: true })
    expect(node.asked.filter((each) => each.method === 'eth_call').map((each) => each.ccipRead)).toEqual([false, true])
  })

  it('takes one call told not to follow from a node main reaches when the record is onchain', async () => {
    const node = spy(chainNode(world))
    const paid = await readNamePayTo(NAME, 60, () => [installed(node)])
    expect(paid.offchain).toBe(false)
    expect(node.asked.filter((each) => each.method === 'eth_call').map((each) => each.ccipRead)).toEqual([false])
  })

  it('refuses a gateway that names more queries than one record may need', async () => {
    const node = offchain(chainNode(world), MAX_PAY_TO_CCIP_QUERIES + 1)
    await expect(readNamePayTo(NAME, 60, () => [light(node)])).rejects.toMatchObject({ failure: 'unavailable', message: expect.stringContaining(`more than ${String(MAX_PAY_TO_CCIP_QUERIES)} offchain queries`) })
    await expect(readNamePayTo(NAME, 60, () => [light(offchain(chainNode(world), MAX_PAY_TO_CCIP_QUERIES))])).resolves.toMatchObject({ offchain: true })
  })

  it.each([
    ['the light client', light],
    ['a node main reaches', installed]
  ])('ends unavailable in the words of a lookup that is not followed, told so, and tells %s to follow nothing', async (_who, entry) => {
    const node = spy(offchain(chainNode(world)))
    const next = spy(chainNode(world))
    await expect(readNamePayTo(NAME, 60, () => [entry(node), installed(next)], { ccipRead: false })).rejects.toMatchObject({ failure: 'unavailable', message: OFFCHAIN_NOT_FOLLOWED })
    expect(node.asked.filter((each) => each.method === 'eth_call').map((each) => each.ccipRead)).toEqual([false])
    // Every node would read the name the same way: the next is not asked.
    expect(next.asked).toEqual([])
  })

  it('answers a name that is onchain as always when told to follow no lookup', async () => {
    const paid = await readNamePayTo(NAME, 60, () => [light(chainNode(world))], { ccipRead: false })
    expect(paid.recipient).toBe(getAddress(ACCOUNT))
  })

  it('passes a node that follows no lookup to the next node', async () => {
    const plain = heliosEntry(offchain(chainNode(world)))
    const paid = await readNamePayTo(NAME, 60, () => [plain, installed(chainNode(world))])
    expect(paid.answeredBy.provider).toBe('dRPC')
  })
})
