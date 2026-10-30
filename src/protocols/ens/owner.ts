// Who controls a .eth name, read from the registry at the newest block the light client has verified. The registry's owner of a
// wrapped name is the NameWrapper contract, which never changes when the name is sold, so for those the wrapper is asked for the
// owner it holds. Every call runs at the one block, through the same nodes and in the same order as the name's records.

import { createPublicClient, custom, parseAbi } from 'viem'
import type { Address, Hex } from 'viem'
import { namehash } from 'viem/ens'
import { mostSpecificFailure, ResolutionError } from '../resolution/records.js'
import type { AnsweredBy } from '../resolution/records.js'
import { answeredBy } from './eth-net-selection.js'
import type { EthNetEntry, EthNetSelection } from './eth-net-selection.js'
import { ensNameFromHost } from './name.js'
import { PASSES_TO_NEXT, failureOf, pinnedTo, provenBlock } from './resolver.js'

/** ENS's registry and the NameWrapper on mainnet. */
export const ENS_REGISTRY: Address = '0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e'
export const NAME_WRAPPER: Address = '0xd4416b13d2b3a9abae7acd5d6c2bbdbe25686401'

const ZERO = '0x0000000000000000000000000000000000000000'

const registryAbi = parseAbi(['function owner(bytes32 node) view returns (address)'])
const wrapperAbi = parseAbi(['function ownerOf(uint256 id) view returns (address)'])

/** The account that controls a name, where it was read and who said so. `owner` is lower case. */
export interface NameOwner {
  readonly owner: string
  /** The registry named the NameWrapper, and `owner` is the owner the wrapper holds for the name. */
  readonly wrapped: boolean
  readonly block: number
  readonly answeredBy: AnsweredBy
}

async function ownerVia (entry: EthNetEntry, name: string, signal: AbortSignal): Promise<NameOwner> {
  signal.throwIfAborted()
  const block = await provenBlock(entry.provider, { signal })
  const client = createPublicClient({ transport: custom(pinnedTo(entry.provider, block, signal), { retryCount: 0 }) })
  const node: Hex = namehash(name)
  const held = (await client.readContract({ address: ENS_REGISTRY, abi: registryAbi, functionName: 'owner', args: [node] })).toLowerCase()
  if (held === ZERO) throw new ResolutionError('not-found', `${name} has no owner`)
  const wrapped = held === NAME_WRAPPER
  const owner = wrapped
    ? (await client.readContract({ address: NAME_WRAPPER, abi: wrapperAbi, functionName: 'ownerOf', args: [BigInt(node)] })).toLowerCase()
    : held
  if (owner === ZERO) throw new ResolutionError('not-found', `${name} has no owner`)
  return { owner, wrapped, block: Number(block), answeredBy: answeredBy(entry) }
}

/**
 * The owner of `host`, asked of the person's Ethereum nodes in their order. A node that did not answer passes the name to the next;
 * an answer about the name itself and a failed proof are final, as in the name's own resolution. Throws a `ResolutionError`.
 */
export async function readNameOwner (host: string, ethNet: EthNetSelection, signal: AbortSignal = new AbortController().signal): Promise<NameOwner> {
  const name = ensNameFromHost(host)
  const nodes = ethNet({ host })
  if (nodes.length === 0) throw new ResolutionError('unavailable', 'no Ethereum node is set to answer')
  const failures: ResolutionError[] = []
  for (const entry of nodes) {
    try {
      return await ownerVia(entry, name, signal)
    } catch (error) {
      const failure = failureOf(error)
      if (signal.aborted || !PASSES_TO_NEXT.has(failure.failure)) throw failure
      failures.push(failure)
    }
  }
  const kind = mostSpecificFailure(failures.map((failure) => failure.failure))
  throw failures.find((failure) => failure.failure === kind) ?? failures[0]!
}
