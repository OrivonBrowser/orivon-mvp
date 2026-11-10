// Who controls a .eth name, read at the newest block the light client has verified: from ENSv1's registry, and from the ENSv2 registries
// for a name ENSv1 holds no owner of. Every call runs at the one block, through the same nodes and in the same order as the name's
// records. README.md's Design notes say how each registry names the owner and what the ENSv2 rule for a name with no entry assumes.

import { BaseError, ContractFunctionRevertedError, ContractFunctionZeroDataError, createPublicClient, custom, parseAbi } from 'viem'
import type { Address, Hex, PublicClient } from 'viem'
import { namehash } from 'viem/ens'
import { mostSpecificFailure, ResolutionError } from '../resolution/records.js'
import type { AnsweredBy } from '../resolution/records.js'
import { answeredBy } from './eth-net-selection.js'
import type { EthNetEntry, EthNetSelection } from './eth-net-selection.js'
import { ensNameFromHost } from './name.js'
import { PASSES_TO_NEXT, causes, failureOf, pinnedTo, provenBlock } from './resolver.js'

/** ENS's registry and the NameWrapper on mainnet. */
export const ENS_REGISTRY: Address = '0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e'
export const NAME_WRAPPER: Address = '0xd4416b13d2b3a9abae7acd5d6c2bbdbe25686401'
/** ENSv2's root registry on mainnet, where the walk to a name's owner begins. */
export const ENSV2_ROOT_REGISTRY: Address = '0x2553c09be6447beffdb86fa622ad41fb8f77a91e'
/** ENS's Graveyard on mainnet: the owner ENSv1 keeps for a name, and for the subnames cleared below it, once the name has moved to ENSv2. */
export const ENSV1_GRAVEYARD: Address = '0xda021a2c1c2f99574d861ef8c6fa745851beb7f6'

const ZERO = '0x0000000000000000000000000000000000000000'

const registryAbi = parseAbi(['function owner(bytes32 node) view returns (address)'])
const wrapperAbi = parseAbi(['function ownerOf(uint256 id) view returns (address)'])
/** The two calls of an ENSv2 registry (`IOwnedRegistry` and `IRegistry`) the walk makes: the token owner of a label, and the registry below it. */
const registryV2Abi = parseAbi(['function findOwner(string label) view returns (address)', 'function getSubregistry(string label) view returns (address)'])

/** The account that controls a name, where it was read and who said so. `owner` is lower case. */
export interface NameOwner {
  readonly owner: string
  /** The registry named the NameWrapper, and `owner` is the owner the wrapper holds for the name. Never so for a name read from ENSv2. */
  readonly wrapped: boolean
  /** Which registries named the owner. */
  readonly registry: 'v1' | 'v2'
  /** The name whose registry entry names the owner: the name itself, or, on ENSv2, the deepest ancestor that has an entry. */
  readonly entry: string
  readonly block: number
  readonly answeredBy: AnsweredBy
}

type Client = PublicClient

/** The owner ENSv1 holds for the name, or undefined when it holds none or only the placeholder of a name that moved to ENSv2. */
async function ownerInV1 (client: Client, node: Hex): Promise<{ readonly owner: string, readonly wrapped: boolean } | undefined> {
  const held = (await client.readContract({ address: ENS_REGISTRY, abi: registryAbi, functionName: 'owner', args: [node] })).toLowerCase()
  const wrapped = held === NAME_WRAPPER
  const owner = wrapped
    ? (await client.readContract({ address: NAME_WRAPPER, abi: wrapperAbi, functionName: 'ownerOf', args: [BigInt(node)] })).toLowerCase()
    : held
  return owner === ZERO || owner === ENSV1_GRAVEYARD ? undefined : { owner, wrapped }
}

/**
 * Whether a call failed because of what the contract answered (it reverted, or returned nothing, as an address with no code does), and
 * not because the node could not answer or its answer failed a proof; the second kind ends the read at this node.
 */
function answeredNothing (error: unknown): boolean {
  if (causes(error).some((e) => e instanceof ResolutionError) || !(error instanceof BaseError)) return false
  return error.walk((e) => e instanceof ContractFunctionRevertedError || e instanceof ContractFunctionZeroDataError) !== null
}

/** What a registry says of a label, lower case; undefined when the contract answered nothing (it is no registry, or reverted) or named the zero address. */
async function readRegistry (client: Client, registry: Address, functionName: 'findOwner' | 'getSubregistry', label: string): Promise<string | undefined> {
  try {
    const answer = (await client.readContract({ address: registry, abi: registryV2Abi, functionName, args: [label] })).toLowerCase()
    return answer === ZERO ? undefined : answer
  } catch (error) {
    if (answeredNothing(error)) return undefined
    throw error
  }
}

/**
 * The owner of the name in the ENSv2 registries, walked from the root: the token owner of the deepest entry on the way. PROVISIONAL: a
 * name with no entry of its own is controlled by the deepest ancestor that has one, as ENS's `findNearestOwner` finds it, because that
 * owner sets the resolver that answers for it; the `.eth` entry of the root is nobody's to publish under, so a floor of two labels
 * holds. A registry that reverts or holds no code ends the walk where it stands. README.md's Design notes say what would settle the rule.
 */
async function ownerInV2 (client: Client, name: string): Promise<{ readonly owner: string, readonly entry: string } | undefined> {
  const labels = name.split('.').reverse()
  let registry: Address = ENSV2_ROOT_REGISTRY
  let found: { readonly owner: string, readonly entry: string } | undefined
  for (const [depth, label] of labels.entries()) {
    if (depth > 0) {
      const owner = await readRegistry(client, registry, 'findOwner', label)
      if (owner !== undefined) found = { owner, entry: labels.slice(0, depth + 1).reverse().join('.') }
    }
    if (depth === labels.length - 1) break
    const below = await readRegistry(client, registry, 'getSubregistry', label)
    if (below === undefined) break
    registry = below as Address
  }
  return found
}

async function ownerVia (entry: EthNetEntry, name: string, signal: AbortSignal): Promise<NameOwner> {
  signal.throwIfAborted()
  const block = await provenBlock(entry.provider, { signal })
  const client = createPublicClient({ transport: custom(pinnedTo(entry.provider, block, signal), { retryCount: 0 }) })
  const v1 = await ownerInV1(client, namehash(name))
  if (v1 !== undefined) return { ...v1, registry: 'v1', entry: name, block: Number(block), answeredBy: answeredBy(entry) }
  const v2 = await ownerInV2(client, name)
  if (v2 === undefined) throw new ResolutionError('not-found', `${name} has no owner`)
  return { owner: v2.owner, wrapped: false, registry: 'v2', entry: v2.entry, block: Number(block), answeredBy: answeredBy(entry) }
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
