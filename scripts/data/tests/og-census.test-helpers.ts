import { concat, encodeAbiParameters, encodeFunctionData, parseAbi } from 'viem'
import type { Hex } from 'viem'
import { keyOf, nodeOf } from '../../../src/packages/og/integration/name.js'
import { LIMO_RESOLVER, LIMO_WRAPPER, REGISTRY, TOPICS, WRAPPER } from '../../../src/packages/og/integration/pins.js'
import { fakeProvider } from '../../../src/packages/og/integration/tests/world.js'
import type { NameState, World, WorldLog } from '../../../src/packages/og/integration/tests/world.js'
import { agreeingChain } from '../og-census/agree.js'
import { chunkedChain } from '../og-census/logs.js'
import { nodeChain } from '../og-census/rpc.js'
import type { Clock, CutChain } from '../og-census/rpc.js'

// A JSON-RPC node over a fake world, for the census tool's tests: the world's own provider, taught what the tool asks of a node and the
// world's provider never is (a block by number or as finalized, a topic that is a list of keys).

type Params = unknown[]

const hex = (value: number): string => `0x${value.toString(16)}`

/** A clock that never waits: `sleeps` holds each pause asked for. */
export function instantClock (): Clock & { readonly sleeps: number[] } {
  let now = 0
  const sleeps: number[] = []
  return { sleeps, now: () => now, sleep: (ms) => { sleeps.push(ms); now += ms; return Promise.resolve() } }
}

/** The `fetch` of a node whose chain is `world`; `tamper` may change an answer, to make a node that is wrong. */
export function fakeNode (world: World, tamper: (method: string, result: unknown) => unknown = (_method, result) => result): typeof globalThis.fetch {
  const provider = fakeProvider(world, { maxSpan: Infinity })
  const logsOf = async (filter: { topics?: unknown[] }): Promise<{ blockNumber: string, logIndex: string }[]> => {
    const topics = filter.topics ?? []
    const listAt = topics.findIndex((topic) => Array.isArray(topic))
    if (listAt < 0) return await provider.request({ method: 'eth_getLogs', params: [filter] }) as never
    const merged = new Map<string, { blockNumber: string, logIndex: string }>()
    for (const one of topics[listAt] as string[]) {
      for (const log of await provider.request({ method: 'eth_getLogs', params: [{ ...filter, topics: topics.map((topic, index) => index === listAt ? one : topic) }] }) as { blockNumber: string, logIndex: string }[]) merged.set(`${log.blockNumber}:${log.logIndex}`, log)
    }
    return [...merged.values()].sort((a, b) => Number(BigInt(a.blockNumber)) - Number(BigInt(b.blockNumber)) || Number(BigInt(a.logIndex)) - Number(BigInt(b.logIndex)))
  }
  const answer = async (method: string, params: Params): Promise<unknown> => {
    if (method === 'eth_getLogs') return await logsOf(params[0] as { topics?: unknown[] })
    if (method === 'eth_getBlockByNumber' && params[0] !== 'latest') {
      const number = params[0] === 'finalized' ? world.head : Number(BigInt(String(params[0])))
      return { number: hex(number), hash: `0x${number.toString(16).padStart(64, '0')}`, parentHash: `0x${(number - 1).toString(16).padStart(64, '0')}`, timestamp: hex(1_700_000_000 + number) }
    }
    return await provider.request({ method, params })
  }
  return async (_url, init) => {
    const { method, params, id } = JSON.parse(String(init?.body)) as { method: string, params: Params, id: number }
    try {
      return new Response(JSON.stringify({ jsonrpc: '2.0', id, result: tamper(method, await answer(method, params)) }))
    } catch (error) {
      const failure = error as { code?: number, message?: string, data?: unknown }
      return new Response(JSON.stringify({ jsonrpc: '2.0', id, error: { code: failure.code ?? -32000, message: failure.message ?? 'failed', data: failure.data } }))
    }
  }
}

/** Two fake nodes that must agree, a log query of any width asked whole: for a cut at a late block, whose ranges would take seconds. */
export function wideCutChain (first: World, second: World = first, tamperSecond?: (method: string, result: unknown) => unknown): CutChain {
  const clock = instantClock()
  const nodes = [nodeChain('http://first.invalid', { fetch: fakeNode(first), clock, gapMs: 0 }), nodeChain('http://second.invalid', { fetch: fakeNode(second, tamperSecond), clock, gapMs: 0 })] as const
  return agreeingChain(nodes[0], nodes[1], ['the first node', 'the second node'])
}

/** The chain the tool cuts through, over two fake nodes: each of the worlds given, or both the first. */
export const fakeCutChain = (first: World, second: World = first, tamperSecond?: (method: string, result: unknown) => unknown): CutChain => chunkedChain(wideCutChain(first, second, tamperSecond))

// The logs and states of the other ways a name is resolved, as a world holds them.

const registryAbi = parseAbi(['function setContent(bytes32,bytes32)'])
const addressWord = (address: string): Hex => `0x${'0'.repeat(24)}${address.slice(2).toLowerCase()}`
export const ZERO_BYTES32: Hex = `0x${'0'.repeat(64)}`
export const ZERO_ACCOUNT = `0x${'0'.repeat(40)}`

export const account = (owner: string, content: string = ZERO_BYTES32): NameState => ({ registryOwner: owner, nameToId: '0', idToName: ZERO_BYTES32, ownerOf: null, controller: ZERO_ACCOUNT, registryContent: content, values: {} })
export const wrapped2022 = (label: string, holder: string, id: bigint, content: string = ZERO_BYTES32, register?: string): NameState => ({ registryOwner: WRAPPER, nameToId: String(id), idToName: keyOf(label), ownerOf: holder, controller: ZERO_ACCOUNT, registryContent: content, values: {}, ...(register === undefined ? {} : { register }) })

/** A direct `setContent` of the registry by `from`, or one a contract made (`to`). */
export const setContent = (label: string, blockNumber: number, value: Hex, from: string, to: string = REGISTRY): WorldLog => ({
  address: REGISTRY, blockNumber, logIndex: 0, topics: [TOPICS.changed, keyOf(label)], call: { from, to, input: encodeFunctionData({ abi: registryAbi, functionName: 'setContent', args: [keyOf(label), value] }) }
})
export const nameWrapped = (name: string, blockNumber: number, node: Hex = nodeOf(name.slice(0, -'.og'.length)), logIndex = 0): WorldLog => ({ address: LIMO_WRAPPER, blockNumber, logIndex, topics: [TOPICS.nameWrapped, node, addressWord(ZERO_ACCOUNT)], data: encodeAbiParameters([{ type: 'string' }], [name]) })
export const generationLog = (path: string, blockNumber: number, logIndex = 1): WorldLog => ({ address: LIMO_WRAPPER, blockNumber, logIndex, topics: [TOPICS.ownershipGeneration, nodeOf(path)], data: encodeAbiParameters([{ type: 'uint256' }], [1n]) })
export const legacyLog = (path: string, blockNumber: number, value: Hex, logIndex = 2): WorldLog => ({ address: LIMO_WRAPPER, blockNumber, logIndex, topics: [TOPICS.legacyContentChanged, nodeOf(path)], data: value })
export const textLog = (path: string, blockNumber: number, key: string, value: string, logIndex = 3): WorldLog => ({ address: LIMO_RESOLVER, blockNumber, logIndex, topics: [TOPICS.textChanged, nodeOf(path)], data: encodeAbiParameters([{ type: 'string' }, { type: 'string' }], [key, value]) })
export const transferLog = (id: bigint, to: string, blockNumber: number, logIndex = 0): WorldLog => ({ address: WRAPPER, blockNumber, logIndex, topics: [TOPICS.transfer, ZERO_BYTES32, addressWord(to), `0x${id.toString(16).padStart(64, '0')}`] })
export const recordLog = (registrar: string, label: string, blockNumber: number, value: Hex, logIndex = 0): WorldLog => ({ address: registrar, blockNumber, logIndex, topics: [TOPICS.recordChanged, keyOf(label)], data: concat([addressWord(ZERO_ACCOUNT), value]) })
