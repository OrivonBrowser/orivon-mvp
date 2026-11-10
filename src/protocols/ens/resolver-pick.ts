// The resolver whose records a name's resolution reads, found as resolution finds it: the Universal Resolver's own `requireResolver`
// (the deepest resolver in the ENSv2 registries, and one above the leaf only if it is extended), then each composite resolver handed
// the name, which is how a name still held in ENSv1 reaches ENSv1's resolver. Nothing here knows which registry holds the name, so
// whatever the Universal Resolver does with ENSv1 and ENSv2 is what this finds.

import { decodeAbiParameters, decodeFunctionResult, encodeFunctionData, parseAbi } from 'viem'
import type { Address } from 'viem'
import type { ChainReply, ChainRead } from './chain-read.js'
import { dnsOf } from './contenthash-forms.js'
import { UNIVERSAL_RESOLVER } from './resolver.js'

/** `ICompositeResolver`'s interface id: a resolver that calls other resolvers, and says which for a name. */
export const COMPOSITE_ID = '0xeea330f9'
/** How many composite resolvers are followed before the search is given up. */
const MAX_HOPS = 3
const ZERO = '0x0000000000000000000000000000000000000000'

const abi = parseAbi([
  'function requireResolver(bytes name) view returns ((bytes name, uint256 offset, bytes32 node, address resolver, bool extended) info)',
  'function supportsInterface(bytes4 id) view returns (bool)',
  'function getResolver(bytes name) view returns (address resolver, bool offchain)'
])

export type Picked =
  /** `mirrored`: a composite resolver handed the name on, as the ENSv1 mirror does. */
  | { readonly kind: 'resolver', readonly resolver: Address, readonly mirrored: boolean, readonly replies: readonly ChainReply[] }
  /** Resolution has no resolver for the name. */
  | { readonly kind: 'none', readonly replies: readonly ChainReply[] }
  /** The search could not be made: a lookup, a composite that does not answer, or one that points back. */
  | { readonly kind: 'cannot', readonly replies: readonly ChainReply[] }

export async function pickResolver (read: ChainRead, name: string): Promise<Picked> {
  const replies: ChainReply[] = []
  const dns = dnsOf(name)
  const first = await read({ to: UNIVERSAL_RESOLVER, data: encodeFunctionData({ abi, functionName: 'requireResolver', args: [dns] }) })
  replies.push(first)
  // A revert is resolution's own: it has no resolver for this name.
  if (first.kind === 'revert') return { kind: 'none', replies }
  if (first.kind !== 'data') return { kind: 'cannot', replies }
  let resolver: Address
  try {
    resolver = decodeFunctionResult({ abi, functionName: 'requireResolver', data: first.data }).resolver.toLowerCase() as Address
  } catch {
    return { kind: 'cannot', replies }
  }
  if (resolver === ZERO) return { kind: 'none', replies }
  const seen = new Set<string>([resolver])
  let mirrored = false
  for (let hop = 0; hop <= MAX_HOPS; hop += 1) {
    const claims = await read({ to: resolver, data: encodeFunctionData({ abi, functionName: 'supportsInterface', args: [COMPOSITE_ID] }) })
    replies.push(claims)
    if (claims.kind === 'lookup') return { kind: 'cannot', replies }
    if (claims.kind !== 'data' || !claimed(claims.data)) return { kind: 'resolver', resolver, mirrored, replies }
    if (hop === MAX_HOPS) return { kind: 'cannot', replies }
    const next = await read({ to: resolver, data: encodeFunctionData({ abi, functionName: 'getResolver', args: [dns] }) })
    replies.push(next)
    if (next.kind !== 'data') return { kind: 'cannot', replies }
    let delegate: Address
    let offchain: boolean
    try {
      ;[delegate, offchain] = decodeAbiParameters([{ type: 'address' }, { type: 'bool' }], next.data) as [Address, boolean]
    } catch {
      return { kind: 'cannot', replies }
    }
    delegate = delegate.toLowerCase() as Address
    if (offchain) return { kind: 'cannot', replies }
    if (delegate === ZERO) return { kind: 'none', replies }
    if (seen.has(delegate)) return { kind: 'cannot', replies }
    seen.add(delegate)
    resolver = delegate
    mirrored = true
  }
  return { kind: 'cannot', replies }
}

function claimed (data: `0x${string}`): boolean {
  try {
    return decodeFunctionResult({ abi, functionName: 'supportsInterface', data })
  } catch {
    return false
  }
}
