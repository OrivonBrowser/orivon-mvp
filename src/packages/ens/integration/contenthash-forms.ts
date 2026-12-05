// The two shapes a resolver's contenthash setter and getter take. ENSv1's public resolver takes the node (`setContenthash(bytes32,bytes)`,
// `contenthash(bytes32)`). ENSv2's permissioned resolver takes the DNS-encoded name (`setContenthash(bytes,bytes)`, interface 0xc5d7badd),
// keeps its records by name, and answers a read only through `resolve(name, call)`. A resolver says which it is by the interface it claims,
// and the call tried as the account is the very call that is sent.

import { decodeAbiParameters, decodeFunctionResult, encodeFunctionData, parseAbi, toHex } from 'viem'
import type { Address, Hex } from 'viem'
import { namehash, packetToBytes } from 'viem/ens'
import type { ChainCall, ChainRead, ChainReply } from './chain-read.js'

export type Setter = 'name' | 'node'

/** The interface id of ENSv2's `IContenthashSetter`, which is the selector of its one function. */
export const NAME_SETTER_ID = '0xc5d7badd'

const ZERO_NODE = `0x${'00'.repeat(32)}` as Hex
const abi = parseAbi([
  'function supportsInterface(bytes4 id) view returns (bool)',
  'function contenthash(bytes32 node) view returns (bytes)',
  'function setContenthash(bytes32 node, bytes hash)',
  'function resolve(bytes name, bytes data) view returns (bytes)',
  'function getRecordId(bytes32 node) view returns (uint256)'
])
const nameSetterAbi = parseAbi(['function setContenthash(bytes name, bytes hash)'])

export const dnsOf = (name: string): Hex => toHex(packetToBytes(name))

/** The call that makes `hash` the contenthash of `name` in the shape `setter` names, and the node it is for. */
export function setContenthashCall (name: string, hash: Hex, setter: Setter = 'node'): { readonly node: Hex, readonly data: Hex } {
  const node = namehash(name)
  const data = setter === 'node'
    ? encodeFunctionData({ abi, functionName: 'setContenthash', args: [node, hash] })
    : encodeFunctionData({ abi: nameSetterAbi, functionName: 'setContenthash', args: [dnsOf(name), hash] })
  return { node, data }
}

const call = (to: Address, functionName: 'supportsInterface' | 'getRecordId', args: readonly [Hex]): ChainCall => ({ to, data: encodeFunctionData({ abi, functionName, args } as never) })

/** The shape the resolver takes, and the reply that said so. A resolver that does not claim the interface, or does not answer, is the old shape. */
export async function setterOf (read: ChainRead, resolver: Address): Promise<{ readonly setter: Setter, readonly reply: ChainReply }> {
  const reply = await read(call(resolver, 'supportsInterface', [NAME_SETTER_ID]))
  try {
    return { setter: reply.kind === 'data' && decodeFunctionResult({ abi, functionName: 'supportsInterface', data: reply.data }) ? 'name' : 'node', reply }
  } catch {
    return { setter: 'node', reply }
  }
}

/** The call that reads the contenthash `resolver` holds for `name`, in the shape it takes. */
export function contenthashCall (resolver: Address, name: string, setter: Setter): ChainCall {
  const node = namehash(name)
  const inner = encodeFunctionData({ abi, functionName: 'contenthash', args: [node] })
  return { to: resolver, data: setter === 'node' ? inner : encodeFunctionData({ abi, functionName: 'resolve', args: [dnsOf(name), inner] }) }
}

/** The contenthash a reply holds, or null when it is not an answer. */
export function contenthashIn (reply: ChainReply, setter: Setter): Hex | null {
  if (reply.kind !== 'data') return null
  try {
    if (setter === 'node') return decodeFunctionResult({ abi, functionName: 'contenthash', data: reply.data })
    return decodeAbiParameters([{ type: 'bytes' }], decodeFunctionResult({ abi, functionName: 'resolve', data: reply.data }))[0]
  } catch {
    return null
  }
}

/**
 * What a write of `name` on a name-shaped resolver does to the records the name has. A name with no record of its own reads the resolver's
 * default record, and a write gives it a record of its own that holds the contenthash alone. `inherited`: the resolver says the name has none
 * and a default record exists; `unknown`: the resolver does not say; undefined: the name has a record of its own, or there is no default.
 */
export async function recordsOf (read: ChainRead, resolver: Address, name: string): Promise<{ readonly records: 'inherited' | 'unknown' | undefined, readonly replies: readonly ChainReply[] }> {
  const idOf = (reply: ChainReply): bigint | null => {
    if (reply.kind !== 'data') return null
    try {
      return decodeFunctionResult({ abi, functionName: 'getRecordId', data: reply.data })
    } catch {
      return null
    }
  }
  const own = await read(call(resolver, 'getRecordId', [namehash(name)]))
  const ownId = idOf(own)
  if (ownId === null) return { records: 'unknown', replies: [own] }
  if (ownId > 0n) return { records: undefined, replies: [own] }
  const fallback = await read(call(resolver, 'getRecordId', [ZERO_NODE]))
  const fallbackId = idOf(fallback)
  return { records: fallbackId === null ? 'unknown' : fallbackId > 0n ? 'inherited' : undefined, replies: [own, fallback] }
}
