// Who controls a .eth name, read at the newest block the light client has verified, from the registry that governs it: ENSv2's, or ENSv1's
// where ENSv2 is absent or hands the name to ENSv1. Every call runs at the one block, through the same nodes and in the same order as the
// name's records. README.md's Design notes say how each registry names the owner and what the ENSv2 rule for a name with no entry assumes.

import { BaseError, ContractFunctionRevertedError, ContractFunctionZeroDataError, createPublicClient, custom, keccak256, parseAbi, stringToBytes } from 'viem'
import type { Address, Hex, PublicClient } from 'viem'
import { namehash } from 'viem/ens'
import { mostSpecificFailure, ResolutionError } from '../../../protocols/resolution/records.js'
import type { AnsweredBy } from '../../../protocols/resolution/records.js'
import { answeredBy } from '../../../protocols/resolution/eth-net-selection.js'
import type { EthNetEntry, EthNetSelection } from '../../../protocols/resolution/eth-net-selection.js'
import { ensNameFromHost } from './name.js'
import { PASSES_TO_NEXT, failureOf, provenBlock } from './resolver.js'
import { causes, pinnedTo } from '../../../protocols/resolution/eth-call.js'

/** ENS's registry and the NameWrapper on mainnet. */
export const ENS_REGISTRY: Address = '0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e'
export const NAME_WRAPPER: Address = '0xd4416b13d2b3a9abae7acd5d6c2bbdbe25686401'
/** ENSv2's root registry on mainnet, where the walk to a name's owner begins. */
export const ENSV2_ROOT_REGISTRY: Address = '0x2553c09be6447beffdb86fa622ad41fb8f77a91e'
/** ENS's Graveyard on mainnet: the owner ENSv1 keeps for a name, and for the subnames cleared below it, once the name has moved to ENSv2. */
export const ENSV1_GRAVEYARD: Address = '0xda021a2c1c2f99574d861ef8c6fa745851beb7f6'
/** ENS's `ENSV1Resolver` on mainnet, the one resolver that hands a name to ENSv1: any contract can claim to be it, so it is known by this address alone. */
export const ENSV1_RESOLVER: Address = '0x394d8eb4a4fdf599384deab25f31d111d755c398'
/** The `.eth` registrar of ENSv1, whose token holder controls a second-level name: the registry's owner is a manager the holder can replace. */
export const BASE_REGISTRAR: Address = '0x57f1887a8bf19b14fc0df6fd9b2acc9af147ea85'

const ZERO = '0x0000000000000000000000000000000000000000'

const registryAbi = parseAbi(['function owner(bytes32 node) view returns (address)'])
const wrapperAbi = parseAbi(['function ownerOf(uint256 id) view returns (address)'])
/** The calls of an ENSv2 registry (`IOwnedRegistry` and `IRegistry`) the walk makes: the token owner of a label, the registry below it and the resolver it sets. */
const registryV2Abi = parseAbi([
  'function findOwner(string label) view returns (address)',
  'function getSubregistry(string label) view returns (address)',
  'function getResolver(string label) view returns (address)'
])
/** The account that controls a name and which registry entry says so. `owner` is lower case. */
export interface OwnerAt {
  readonly owner: string
  /** The registry named the NameWrapper, and `owner` is the owner the wrapper holds for the name. Never so for a name read from ENSv2. */
  readonly wrapped: boolean
  /** Which registries named the owner. */
  readonly registry: 'v1' | 'v2'
  /** The name whose registry entry names the owner: the name itself, or, on ENSv2, the deepest ancestor that has an entry. */
  readonly entry: string
}

/** The account that controls a name, where it was read and who said so. */
export interface NameOwner extends OwnerAt {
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
async function readRegistry (client: Client, registry: Address, functionName: 'findOwner' | 'getSubregistry' | 'getResolver', label: string): Promise<string | undefined> {
  try {
    const answer = (await client.readContract({ address: registry, abi: registryV2Abi, functionName, args: [label] })).toLowerCase()
    return answer === ZERO ? undefined : answer
  } catch (error) {
    if (answeredNothing(error)) return undefined
    throw error
  }
}

export interface V2Owner { readonly owner: string, readonly entry: string }

/**
 * What the ENSv2 registries say of the name, walked from the root as the Universal Resolver walks them: `present`, whether the root names
 * a registry for `eth`; `found`, the token owner of the deepest entry on the way; `viaV1`, whether the deepest resolver set on the way is
 * the ENSv1 mirror, which hands the name (and what is below it) to ENSv1's registry, and no entry from there down has an owner in ENSv2: one that
 * has may set the mirror and take it back, so ENSv1's word for the name is not its owner's. `viaV1` costs a read of the resolvers and is left false unless `withResolver`.
 */
async function walkV2 (client: Client, name: string, withResolver: boolean): Promise<{ readonly present: boolean, readonly found: V2Owner | undefined, readonly viaV1: boolean }> {
  const labels = name.split('.').reverse()
  let registry: Address = ENSV2_ROOT_REGISTRY
  let found: V2Owner | undefined
  let resolver: string | undefined
  /** Whether the entry that set `resolver`, or one below it, has an owner. */
  let owned = false
  let present = false
  for (const [depth, label] of labels.entries()) {
    const set = withResolver ? await readRegistry(client, registry, 'getResolver', label) : undefined
    if (set !== undefined) {
      resolver = set
      owned = false
    }
    if (depth > 0) {
      const owner = await readRegistry(client, registry, 'findOwner', label)
      if (owner !== undefined) {
        found = { owner, entry: labels.slice(0, depth + 1).reverse().join('.') }
        owned = true
      }
    }
    if (depth === labels.length - 1) break
    const below = await readRegistry(client, registry, 'getSubregistry', label)
    if (depth === 0) present = below !== undefined
    if (below === undefined) break
    registry = below as Address
  }
  return { present, found, viaV1: present && resolver === ENSV1_RESOLVER && !owned }
}

/**
 * The owner of the name in the ENSv2 registries, walked from the root: the token owner of the deepest entry on the way. PROVISIONAL: a
 * name with no entry of its own is controlled by the deepest ancestor that has one, as ENS's `findNearestOwner` finds it, because that
 * owner sets the resolver that answers for it; the `.eth` entry of the root is nobody's to publish under, so a floor of two labels
 * holds. A registry that reverts or holds no code ends the walk where it stands. An entry that has expired names no owner (`findOwner`
 * answers zero), whatever owner it held. It does not ask ENSv1; `ownerVia` says when ENSv1 governs. README.md's Design notes say what would settle the rule.
 */
export async function ownerInV2 (client: Client, name: string): Promise<V2Owner | undefined> {
  return (await walkV2(client, name, false)).found
}

/**
 * The owner of the name through `client`, which is pinned to one verified block; undefined when nobody controls it. Where ENSv2 is not
 * there, or hands the name to ENSv1 (a name reserved for its ENSv1 owner, an emancipated child not yet migrated), ENSv1 governs and no
 * ENSv2 owner stands in for its answer. Everywhere else ENSv2 does, and no ENSv1 entry below an ENSv2 name counts.
 */
export async function ownerAt (client: Client, name: string): Promise<OwnerAt | undefined> {
  const v2 = await walkV2(client, name, true)
  if (!v2.present || v2.viaV1) {
    const v1 = await ownerInV1(client, namehash(name))
    return v1 === undefined ? undefined : { ...v1, registry: 'v1', entry: name }
  }
  return v2.found === undefined ? undefined : { owner: v2.found.owner, wrapped: false, registry: 'v2', entry: v2.found.entry }
}

/** The holder of the registrar token of a second-level `.eth` name; undefined for one that has none now (never registered, expired) or that is the NameWrapper's to say. */
async function registrantOf (client: Client, name: string): Promise<string | undefined> {
  const [label, tld, more] = name.split('.')
  if (label === undefined || tld !== 'eth' || more !== undefined) return undefined
  try {
    const holder = (await client.readContract({ address: BASE_REGISTRAR, abi: wrapperAbi, functionName: 'ownerOf', args: [BigInt(keccak256(stringToBytes(label)))] })).toLowerCase()
    return holder === ZERO || holder === NAME_WRAPPER || holder === ENSV1_GRAVEYARD ? undefined : holder
  } catch (error) {
    if (answeredNothing(error)) return undefined
    throw error
  }
}

/** The owner the standard answers: for a name ENSv1 governs, the holder of its registrar token over the manager the registry names, since the holder may take control back. */
async function ownerOfName (client: Client, name: string): Promise<OwnerAt | undefined> {
  const at = await ownerAt(client, name)
  if (at === undefined || at.registry !== 'v1') return at
  const holder = await registrantOf(client, name)
  return holder === undefined ? at : { ...at, owner: holder, wrapped: false }
}

async function ownerVia (entry: EthNetEntry, name: string, signal: AbortSignal): Promise<NameOwner> {
  signal.throwIfAborted()
  const block = await provenBlock(entry.provider, { signal })
  // Ownership is read onchain only: an offchain lookup a contract of the walk asks for is not followed, so this walk fetches no gateway.
  const client = createPublicClient({ transport: custom(pinnedTo(entry.provider, block, signal), { retryCount: 0 }), ccipRead: false })
  const at = await ownerOfName(client, name)
  if (at === undefined) throw new ResolutionError('not-found', `${name} has no owner`)
  return { ...at, block: Number(block), answeredBy: answeredBy(entry) }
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
