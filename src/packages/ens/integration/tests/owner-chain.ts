// An Ethereum node for the owner reads: ENS's v1 registry and NameWrapper, the ENSv2 registries a name is walked through from the root,
// and ENS's mirror resolver. Every address and answer marked "read" below was read from mainnet; a contract the node holds nothing for
// answers with no data, as an address with no code does, and a registry listed as `reverts` reverts every call.

import { decodeFunctionData, encodeFunctionResult, keccak256, parseAbi, stringToBytes, toHex } from 'viem'
import type { Hex } from 'viem'
import { namehash } from 'viem/ens'
import type { Eip1193Provider } from '../../../../protocols/resolution/eth-net-selection.js'
import { BASE_REGISTRAR, ENS_REGISTRY, NAME_WRAPPER } from '../owner.js'

export const v1Abi = parseAbi(['function owner(bytes32 node) view returns (address)'])
export const wrapperAbi = parseAbi(['function ownerOf(uint256 id) view returns (address)'])
export const v2Abi = parseAbi([
  'function findOwner(string label) view returns (address)',
  'function getSubregistry(string label) view returns (address)',
  'function getResolver(string label) view returns (address)'
])
const mirrorAbi = parseAbi(['function REGISTRY_V1() view returns (address)'])

export const PROVEN = 20_000_000n
export const ZERO = `0x${'00'.repeat(20)}` as Hex
export const ALICE = `0x${'a1'.repeat(20)}` as Hex
export const BOB = `0x${'b2'.repeat(20)}` as Hex
export const CAROL = `0x${'c3'.repeat(20)}` as Hex

/** Read: ENSv2's root registry, its registry of `.eth` names, the account that holds the `eth` entry of the root, the registry of `orivonstack.eth`, and the account that owns `orivonstack.eth` there. */
export const ROOT_REGISTRY = '0x2553c09be6447beffdb86fa622ad41fb8f77a91e' as Hex
export const ETH_REGISTRY = '0xf60aba43e1f7f3dab1186ff03b561401c9df85e2' as Hex
export const ETH_TLD_OWNER = '0x5b716d6587d241166bc8914858640f8684f3a2f3' as Hex
export const ORIVONSTACK_REGISTRY = '0xd733cedf49064ad9b378ce3d76da351ecf6cc42b' as Hex
export const ORIVONSTACK_OWNER = '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' as Hex
/** Read: the resolver of `orivonstack.eth`, and ENS's mirror resolver, the one every name reserved for its ENSv1 owner is given. */
export const ORIVONSTACK_RESOLVER = '0x43d9049557e28e1b115d86f94ebc4b88e425557b' as Hex
export const MIRROR = '0x394d8eb4a4fdf599384deab25f31d111d755c398' as Hex
/** Read: what ENSv1 names as the owner of `orivonstack.eth` and of its subnames since they moved to ENSv2. */
export const GRAVEYARD = '0xda021a2c1c2f99574d861ef8c6fa745851beb7f6' as Hex

export interface Registry {
  /** The owner each label of the registry names, by label. */
  readonly owners?: Readonly<Record<string, string>>
  /** The registry each label names, by label. */
  readonly subregistries?: Readonly<Record<string, string>>
  /** The resolver each label sets, by label. */
  readonly resolvers?: Readonly<Record<string, string>>
  /** Labels whose entry has expired, with the owner each held: every call answers zero for them, as the registry does. */
  readonly expired?: Readonly<Record<string, string>>
  /** The registry reverts every call. */
  readonly reverts?: true
}

export interface OwnerChain {
  /** What ENSv1's registry names as the owner of a name, by name. */
  readonly v1?: Readonly<Record<string, string>>
  /** What the NameWrapper holds as the owner of a wrapped name, by name. */
  readonly wrapper?: Readonly<Record<string, string>>
  /** What the `.eth` registrar names as the holder of each name's token, by name; a name it holds none for reverts, as an expired or unregistered one does. */
  readonly registrar?: Readonly<Record<string, string>>
  /** Addresses that say they answer from ENSv1's registry and are not ENS's mirror. */
  readonly claimants?: readonly string[]
  /** The ENSv2 registries by address, the root's included at `ROOT_REGISTRY`. */
  readonly registries?: Readonly<Record<string, Registry>>
}

export interface Call {
  readonly to: string
  readonly fn: string
  /** The name or label asked about. */
  readonly about: string
  readonly block: unknown
}

/** The registries of a mainnet in which `.eth` names are registered in ENSv2: the root names the `.eth` registry, which names `orivonstack.eth`'s owner and registry, which holds entries for some of its subnames and none for others (`app`). */
export function mainnetRegistries (below: Readonly<Record<string, Registry>> = {}): Readonly<Record<string, Registry>> {
  return {
    [ROOT_REGISTRY]: { owners: { eth: ETH_TLD_OWNER }, subregistries: { eth: ETH_REGISTRY } },
    [ETH_REGISTRY]: { owners: { orivonstack: ORIVONSTACK_OWNER }, subregistries: { orivonstack: ORIVONSTACK_REGISTRY }, resolvers: { orivonstack: ORIVONSTACK_RESOLVER } },
    [ORIVONSTACK_REGISTRY]: { owners: { status: ORIVONSTACK_OWNER, docs: ORIVONSTACK_OWNER, www: ORIVONSTACK_OWNER } },
    ...below
  }
}

/** A node that answers the reads of an owner from `chain`, at the one block it has verified. */
export function ownerNode (chain: OwnerChain): Eip1193Provider & { readonly calls: Call[] } {
  const calls: Call[] = []
  const names = (table: Readonly<Record<string, string>> | undefined): Map<string, string> => new Map(Object.entries(table ?? {}).map(([name, value]) => [namehash(name), value]))
  const v1 = names(chain.v1)
  const wrapped = new Map(Object.entries(chain.wrapper ?? {}).map(([name, value]) => [BigInt(namehash(name)), value]))
  return {
    calls,
    async request ({ method, params }) {
      if (method === 'eth_getBlockByNumber') return { number: toHex(PROVEN) }
      if (method !== 'eth_call') throw new Error(`unexpected ${method}`)
      const [tx, block] = params as [{ to: string, data: Hex }, unknown]
      const to = tx.to.toLowerCase()
      if (to === ENS_REGISTRY) {
        const { args } = decodeFunctionData({ abi: v1Abi, data: tx.data })
        calls.push({ to, fn: 'owner', about: String(args[0]), block })
        return encodeFunctionResult({ abi: v1Abi, functionName: 'owner', result: (v1.get(args[0]) ?? ZERO) as Hex })
      }
      if (to === NAME_WRAPPER) {
        const { args } = decodeFunctionData({ abi: wrapperAbi, data: tx.data })
        calls.push({ to, fn: 'ownerOf', about: toHex(args[0], { size: 32 }), block })
        return encodeFunctionResult({ abi: wrapperAbi, functionName: 'ownerOf', result: (wrapped.get(args[0]) ?? ZERO) as Hex })
      }
      if (to === BASE_REGISTRAR && chain.registrar !== undefined) {
        const { args } = decodeFunctionData({ abi: wrapperAbi, data: tx.data })
        const holder = Object.entries(chain.registrar).find(([name]) => BigInt(keccak256(stringToBytes(name.replace(/\.eth$/, '')))) === args[0])?.[1]
        calls.push({ to, fn: 'registrant', about: '', block })
        if (holder === undefined) throw Object.assign(new Error('execution reverted'), { code: 3, data: '0x' })
        return encodeFunctionResult({ abi: wrapperAbi, functionName: 'ownerOf', result: holder as Hex })
      }
      if (to === MIRROR || chain.claimants?.includes(to) === true) {
        decodeFunctionData({ abi: mirrorAbi, data: tx.data })
        calls.push({ to, fn: 'REGISTRY_V1', about: '', block })
        return encodeFunctionResult({ abi: mirrorAbi, functionName: 'REGISTRY_V1', result: ENS_REGISTRY })
      }
      const registry = chain.registries?.[to]
      if (registry === undefined) {
        calls.push({ to, fn: 'no code', about: '', block })
        return '0x'
      }
      const decoded = decodeFunctionData({ abi: v2Abi, data: tx.data })
      const label = decoded.args[0]
      calls.push({ to, fn: decoded.functionName, about: label, block })
      if (registry.reverts === true) throw Object.assign(new Error('execution reverted'), { code: 3, data: '0x' })
      const table = { findOwner: registry.owners, getSubregistry: registry.subregistries, getResolver: registry.resolvers }[decoded.functionName]
      const answer = registry.expired?.[label] === undefined ? table?.[label] : undefined
      return encodeFunctionResult({ abi: v2Abi, functionName: decoded.functionName, result: (answer ?? ZERO) as Hex })
    }
  }
}
