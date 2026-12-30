// What the specs of the `.og` package's resolvers share: the calls the fixture page node answers for one name, and a loopback stand-in for og.limo. The node's table is
// recorded from the resolver's own reader, so the calldata in it is what the resolver sends.
import { createServer } from 'node:https'
import type { Server } from 'node:https'
import type { IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { decodeFunctionData, encodeFunctionData, encodeFunctionResult, parseAbi } from 'viem'
import type { Address, Hex } from 'viem'
import { keyOf, nodeOf } from '../integration/name.js'
import { CENSUS_KEYS, LIMO_RESOLVER, LIMO_WRAPPER, OG_CONTENT_KEY, REGISTRY } from '../integration/pins.js'
import { readName } from '../integration/state.js'
import type { Chain } from '../integration/chain.js'
import { serverIdentity } from '../../../../test/support/integration-servers.js'
import type { ServerIdentity } from '../../../../test/support/integration-servers.js'

const multicallAbi = parseAbi(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)'])

/** The calls a table answers, by their calldata. */
export type NodeCalls = Record<string, { data: Hex }>

/**
 * The batch the first resolver asks about a name, answered call by call by `answer`; a call it gives null for reverts, as a contract with nothing to say.
 * @param head the block the node calls its newest, which the reads are asked at
 */
export async function batchOf (head: number, root: string, subs: readonly string[], answer: (target: Address, callData: Hex) => Hex | null): Promise<NodeCalls> {
  const calls: NodeCalls = {}
  const recording = {
    call: async (_to: string, data: Hex) => {
      const [batch] = decodeFunctionData({ abi: multicallAbi, data }).args
      const results = batch.map(({ target, callData }) => {
        const returned = answer(target, callData)
        return returned === null ? { success: false, returnData: '0x' as const } : { success: true, returnData: returned }
      })
      const answered = encodeFunctionResult({ abi: multicallAbi, functionName: 'aggregate3', result: results })
      calls[data] = { data: answered }
      return { data: answered, revert: null }
    }
  } as unknown as Chain
  await readName(recording, keyOf(root), head, CENSUS_KEYS, subs)
  return calls
}

const wrapperAbi = parseAbi(['function ownerOf(bytes32) view returns (address)', 'function generation(bytes32) view returns (uint256)'])
const resolverAbi = parseAbi(['function recordVersion(bytes32) view returns (uint256)', 'function text(bytes32, string) view returns (string)'])

/** The calls the first resolver makes at `head` of `<sub>.<parent>.og`, whose parent is in the OG.LIMO wrapper: held by `holder`, never transferred, with `content` as its `contentHash`. */
export async function subNameCalls (head: number, parent: string, sub: string, holder: Address, content: string): Promise<NodeCalls> {
  const node = nodeOf(`${sub}.${parent}`)
  const known = new Map<string, Hex>([
    [`${REGISTRY}${ownerCall(parent)}`, ownerResult(LIMO_WRAPPER)],
    [`${LIMO_WRAPPER}${encodeFunctionData({ abi: wrapperAbi, functionName: 'ownerOf', args: [node] })}`, encodeFunctionResult({ abi: wrapperAbi, functionName: 'ownerOf', result: holder })],
    [`${LIMO_WRAPPER}${encodeFunctionData({ abi: wrapperAbi, functionName: 'generation', args: [node] })}`, encodeFunctionResult({ abi: wrapperAbi, functionName: 'generation', result: 1n })],
    [`${LIMO_RESOLVER}${encodeFunctionData({ abi: resolverAbi, functionName: 'recordVersion', args: [node] })}`, encodeFunctionResult({ abi: resolverAbi, functionName: 'recordVersion', result: 1n })],
    [`${LIMO_RESOLVER}${encodeFunctionData({ abi: resolverAbi, functionName: 'text', args: [node, OG_CONTENT_KEY] })}`, encodeFunctionResult({ abi: resolverAbi, functionName: 'text', result: content })]
  ].map(([call, returned]) => [(call as string).toLowerCase(), returned as Hex]))
  return await batchOf(head, parent, [sub], (target, callData) => known.get(`${target}${callData}`.toLowerCase()) ?? null)
}

const registryAbi = parseAbi(['function owner(bytes32) view returns (address)'])

/** The registry's `owner` of a label, the second resolver's one read, and what answers it. */
export const ownerCall = (label: string): Hex => encodeFunctionData({ abi: registryAbi, functionName: 'owner', args: [keyOf(label)] })
export const ownerResult = (owner: Address): Hex => encodeFunctionResult({ abi: registryAbi, functionName: 'owner', result: owner })

export interface Asked { readonly url: string, readonly headers: IncomingHttpHeaders }

export interface LimoStandIn {
  readonly server: Server
  readonly identity: ServerIdentity
  /** Every request heard. */
  readonly asked: Asked[]
  /** What `ServerIdentity.env` takes to send `og.limo:443` here. */
  readonly ports: Record<string, number>
  readonly close: () => void
}

/** og.limo on loopback, under a certificate of its own name, answering every name with `managed`. */
export async function startLimo (managed: string): Promise<LimoStandIn> {
  const asked: Asked[] = []
  const identity = serverIdentity(['og.limo'])
  const server = createServer({ cert: identity.cert, key: identity.key }, (request, response) => {
    asked.push({ url: request.url ?? '', headers: request.headers })
    const name = new URL(request.url ?? '/', 'https://og.limo').searchParams.get('name')
    response.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
    response.end(JSON.stringify({ name, primary: false, active: true, premium: true, managed }))
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { server, identity, asked, ports: { 'og.limo:443': (server.address() as AddressInfo).port }, close: () => { server.close(); identity.close() } }
}
