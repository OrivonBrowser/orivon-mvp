// The two shapes a resolver's contenthash setter and getter take. ENSv1's public resolver takes the node (`setContenthash(bytes32,bytes)`,
// `contenthash(bytes32)`). ENSv2's permissioned resolver takes the DNS-encoded name (`setContenthash(bytes,bytes)`, interface 0xc5d7badd),
// keeps its records by name, and answers a read only through `resolve(name, call)`. A resolver says which it is by the interface it claims,
// and the call tried as the account is the very call that is sent.

import { decodeAbiParameters, decodeFunctionResult, encodeFunctionData, parseAbi, toHex } from 'viem'
import type { Address, Hex } from 'viem'
import { namehash, packetToBytes } from 'viem/ens'
import type { ChainCall, ChainRead, ChainReply } from './chain-read.js'

export type Setter = 'name' | 'node'

/** The record types whose addresses the package writes as a contenthash, and names when it reads one back: a name is moved only to an address of these. */
export const CONTENTHASH_TYPES: readonly string[] = ['ipfs', 'bzz']

/** The interface id of ENSv2's `IContenthashSetter`, which is the selector of its one function. */
export const NAME_SETTER_ID = '0xc5d7badd'

const abi = parseAbi([
  'function supportsInterface(bytes4 id) view returns (bool)',
  'function contenthash(bytes32 node) view returns (bytes)',
  'function setContenthash(bytes32 node, bytes hash)',
  'function resolve(bytes name, bytes data) view returns (bytes)'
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

const call = (to: Address, args: readonly [Hex]): ChainCall => ({ to, data: encodeFunctionData({ abi, functionName: 'supportsInterface', args } as never) })

/** The shape the resolver takes, and the reply that said so. A resolver that does not claim the interface, or does not answer, is the old shape. */
export async function setterOf (read: ChainRead, resolver: Address): Promise<{ readonly setter: Setter, readonly reply: ChainReply }> {
  const reply = await read(call(resolver, [NAME_SETTER_ID]))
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
