// A chain that holds `.eth` names under both registries, answered once and served two ways: as an Eip1193 node (what the name's resolution
// reads through) and as a `ChainRead` (what the manager judges with). It applies the rules of ENS's Universal Resolver V2 in one place: the
// deepest resolver in the ENSv2 registries wins, a resolver above the leaf counts only if it is extended, and ENSv1 is reached only through
// a mirror resolver. Four resolver kinds stand for the ones on mainnet: the permissioned resolver of ENSv2 (roles on the whole resolver,
// setters that take the DNS-encoded name), the ENSv1 public resolver (judges by the ENSv1 owner), the ENSv2 public resolver (needs the name
// wrapper to have seen the name) and the ENSv1 mirror.

import { decodeFunctionData, encodeAbiParameters, encodeErrorResult, encodeFunctionResult, hexToBytes, parseAbi, toFunctionSelector, toHex } from 'viem'
import type { Address, Hex } from 'viem'
import { namehash } from 'viem/ens'
import type { ChainCall, ChainRead, ChainReply } from '../chain-read.js'
import type { Eip1193Provider } from '../../../../protocols/resolution/eth-net-selection.js'
import { ENS_REGISTRY, ENSV1_GRAVEYARD, ENSV2_ROOT_REGISTRY, NAME_WRAPPER } from '../owner.js'
import { UNIVERSAL_RESOLVER } from '../resolver.js'

export const ZERO = `0x${'00'.repeat(20)}` as Address
export const ME = `0x${'a1'.repeat(20)}` as Address
export const OTHER = `0x${'b2'.repeat(20)}` as Address
export const THIRD = `0x${'d4'.repeat(20)}` as Address
/** ENSv2's root registry and the owner ENSv1 keeps for a name that moved to ENSv2, as the owner module pins them. */
export const ROOT_REGISTRY: Address = ENSV2_ROOT_REGISTRY
export const GRAVEYARD: Address = ENSV1_GRAVEYARD
export const ETH_REGISTRY = `0x${'e1'.repeat(20)}` as Address
export const PERMISSIONED = `0x${'c3'.repeat(20)}` as Address
export const LEGACY = `0x${'c4'.repeat(20)}` as Address
export const PUBLIC_V2 = `0x${'c5'.repeat(20)}` as Address
export const MIRROR = `0x${'c6'.repeat(20)}` as Address
export const BLOCK = 100

const IDS = { erc165: '0x01ffc9a7', extended: '0x9061b923', setter: '0xc5d7badd', composite: '0xeea330f9', contenthash: '0xbc1c58d1' }

/**
 * What a resolver of any kind may hold beside its contenthash: the accounts of a name by coin type, as the ENSIP-9 bytes a resolver stores (`addrs`), and whether it lacks
 * ENSIP-9's `addr(bytes32,uint256)` (`multiCoin: false`), which the Universal Resolver then refuses with `UnsupportedResolverProfile` and leaves `addr(bytes32)` for coin type 60.
 */
interface Accounts { addrs?: Record<string, Record<number, Hex>>, multiCoin?: false }

export type ResolverSpec = (
  /** ENSv2's resolver: `roles` may set any record of any name on it (the root resource); `records` are the names with a record of their own, `fallback` the default record's contenthash. */
  | { readonly kind: 'permissioned', roles?: readonly Address[], records?: Record<string, Hex>, fallback?: Hex }
  /** ENSv1's public resolver: it lets the ENSv1 owner of a name change it, read from the ENSv1 registry. */
  | { readonly kind: 'legacy', hashes?: Record<string, Hex>, approved?: readonly Address[] }
  /** ENSv2's public resolver: it lets the ENSv2 owner change a name the NameWrapper has a preimage for. */
  | { readonly kind: 'public-v2', hashes?: Record<string, Hex>, wrapped?: readonly string[] }
  /** The resolver of a reserved or unmigrated name: it answers as the ENSv1 registry's resolver of the name does. */
  | { readonly kind: 'mirror' }
) & Accounts

export interface V2Registry {
  owners?: Record<string, Address>
  subregistries?: Record<string, Address>
  resolvers?: Record<string, Address>
  /** Labels whose registration has run out: they have no owner, resolver or registry. */
  expired?: readonly string[]
}

export interface World {
  /** ENSv1's registry by name. */
  v1?: Record<string, { owner?: Address, resolver?: Address }>
  /** The owner the NameWrapper holds, by name. */
  wrapper?: Record<string, Address>
  /** The ENSv2 registries by address; the root's is at `ROOT_REGISTRY`. */
  registries?: Record<string, V2Registry>
  resolvers?: Record<string, ResolverSpec>
  /** The leaf resolvers that answered a resolution, in order. */
  served?: Address[]
  /** Makes one call fail as it is named (`fn` is the function, `to` the contract), for the cases a chain does not produce by itself. */
  interfere?: (call: { readonly to: string, readonly fn: string, readonly data: Hex, readonly from?: Address }) => 'revert' | 'lookup' | 'empty' | undefined
}

export type Answer = { readonly kind: 'data', readonly data: Hex } | { readonly kind: 'revert', readonly data?: Hex } | { readonly kind: 'lookup' }

const abi = parseAbi([
  'function requireResolver(bytes name) view returns ((bytes name, uint256 offset, bytes32 node, address resolver, bool extended) info)',
  'function findResolver(bytes name) view returns (address, bytes32, uint256)',
  'function resolveWithGateways(bytes name, bytes data, string[] gateways) view returns (bytes result, address resolver)',
  'function owner(bytes32 node) view returns (address)',
  'function resolver(bytes32 node) view returns (address)',
  'function ownerOf(uint256 id) view returns (address)',
  'function findOwner(string label) view returns (address)',
  'function getSubregistry(string label) view returns (address)',
  'function getResolver(string label) view returns (address)',
  'function supportsInterface(bytes4 id) view returns (bool)',
  'function contenthash(bytes32 node) view returns (bytes)',
  'function text(bytes32 node, string key) view returns (string)',
  'function multicall(bytes[] data) view returns (bytes[] results)',
  'function addr(bytes32 node) view returns (address)',
  'function addr(bytes32 node, uint256 coinType) view returns (bytes)',
  'error UnsupportedResolverProfile(bytes4 selector)',
  'function resolve(bytes name, bytes data) view returns (bytes)',
  'function getRecordId(bytes32 node) view returns (uint256)',
  'function REGISTRY_V1() view returns (address)'
])
const addrAbi = parseAbi(['function addr(bytes32 node) view returns (address)'])
const addrByCoinAbi = parseAbi(['function addr(bytes32 node, uint256 coinType) view returns (bytes)'])
const compositeAbi = parseAbi(['function getResolver(bytes name) view returns (address, bool)'])
const setNodeAbi = parseAbi(['function setContenthash(bytes32 node, bytes hash)'])
const setNameAbi = parseAbi(['function setContenthash(bytes name, bytes hash)'])
const SET_NODE = toFunctionSelector('setContenthash(bytes32,bytes)')
const SET_NAME = toFunctionSelector('setContenthash(bytes,bytes)')
const GET_COMPOSITE = toFunctionSelector('getResolver(bytes)')

const same = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase()
const data = (value: Hex): Answer => ({ kind: 'data', data: value })
const REVERT: Answer = { kind: 'revert' }

/** The labels of a DNS-encoded name, leaf first. */
export function labelsOfDns (dns: Hex): string[] {
  const bytes = Buffer.from(dns.slice(2), 'hex')
  const labels: string[] = []
  for (let at = 0; bytes[at] !== undefined && bytes[at] !== 0; at += bytes[at]! + 1) labels.push(bytes.subarray(at + 1, at + 1 + bytes[at]!).toString('utf8'))
  return labels
}

/** What a world's Universal Resolver finds for a name: the resolver, how many bytes of the DNS name lie before the label that set it. */
function walk (world: World, labels: readonly string[]): { resolver: Address, offset: number } {
  let registry: Address | undefined = ROOT_REGISTRY
  let found: { resolver: Address, offset: number } = { resolver: ZERO, offset: 0 }
  const rootFirst = [...labels].reverse()
  for (const [index, label] of rootFirst.entries()) {
    const here: V2Registry | undefined = registry === undefined ? undefined : world.registries?.[registry]
    if (here === undefined) break
    const live: boolean = here.expired?.includes(label) !== true
    const resolver = live ? here.resolvers?.[label] : undefined
    if (resolver !== undefined && !same(resolver, ZERO)) {
      found = { resolver, offset: labels.slice(0, labels.length - 1 - index).reduce((sum, one) => sum + one.length + 1, 0) }
    }
    registry = live ? here.subregistries?.[label] : undefined
  }
  return found
}

const extendedKind = (spec: ResolverSpec | undefined): boolean => spec?.kind === 'permissioned' || spec?.kind === 'mirror'

/** ENSv1's own resolver search for a name, validated as ENSIP-10 asks: a parent's resolver counts only if it is extended. */
function v1Resolver (world: World, labels: readonly string[]): Address {
  for (let from = 0; from < labels.length; from += 1) {
    const found = world.v1?.[labels.slice(from).join('.')]?.resolver
    if (found !== undefined && !same(found, ZERO)) return from === 0 || extendedKind(world.resolvers?.[found]) ? found : ZERO
  }
  return ZERO
}

/** The leaf a resolution ends at: a mirror hands the name to ENSv1's resolver of it. */
function leafOf (world: World, resolver: Address, labels: readonly string[]): Address {
  let at = resolver
  for (let hops = 0; hops < 3 && world.resolvers?.[at]?.kind === 'mirror'; hops += 1) at = v1Resolver(world, labels)
  return at
}

function exactOwnerV2 (world: World, labels: readonly string[]): Address {
  let registry: Address | undefined = ROOT_REGISTRY
  let owner: Address = ZERO
  for (const [index, label] of [...labels].reverse().entries()) {
    const here: V2Registry | undefined = registry === undefined ? undefined : world.registries?.[registry]
    if (here === undefined) return ZERO
    const live: boolean = here.expired?.includes(label) !== true
    owner = live ? here.owners?.[label] ?? ZERO : ZERO
    if (index === labels.length - 1) return owner
    registry = live ? here.subregistries?.[label] : undefined
  }
  return owner
}

function v1OwnerOf (world: World, name: string): Address {
  const held = world.v1?.[name]?.owner ?? ZERO
  return same(held, NAME_WRAPPER) ? world.wrapper?.[name] ?? ZERO : held
}

const contenthashOf = (spec: ResolverSpec, name: string): Hex => {
  if (spec.kind === 'permissioned') return spec.records?.[name] ?? spec.fallback ?? '0x'
  if (spec.kind === 'legacy' || spec.kind === 'public-v2') return spec.hashes?.[name] ?? '0x'
  return '0x'
}

/** The account `name` holds for a coin type, as the bytes ENSIP-9 stores; empty when it holds none. */
const accountOf = (spec: ResolverSpec, name: string, coinType: number): Hex => spec.addrs?.[name]?.[coinType] ?? '0x'

/** The answer of a resolver profile call (the contenthash, a text record, an account, or several in a multicall) about `name`; undefined for a profile the resolver does not support. */
function profile (spec: ResolverSpec, name: string, call: Hex): Hex | undefined {
  const decoded = decodeFunctionData({ abi, data: call })
  if (decoded.functionName === 'multicall') {
    return encodeFunctionResult({ abi, functionName: 'multicall', result: (decoded.args[0] as readonly Hex[]).map((inner) => profile(spec, name, inner) ?? '0x') })
  }
  if (decoded.functionName === 'addr') {
    const [, coinType] = decoded.args
    if (coinType !== undefined) {
      return spec.multiCoin === false ? undefined : encodeFunctionResult({ abi: addrByCoinAbi, functionName: 'addr', result: accountOf(spec, name, Number(coinType)) })
    }
    const held = accountOf(spec, name, 60)
    return encodeFunctionResult({ abi: addrAbi, functionName: 'addr', result: held === '0x' ? ZERO : toHex(hexToBytes(held)) })
  }
  if (decoded.functionName === 'contenthash') return encodeFunctionResult({ abi, functionName: 'contenthash', result: contenthashOf(spec, name) })
  return encodeFunctionResult({ abi, functionName: 'text', result: '' })
}

function resolverCall (world: World, spec: ResolverSpec, input: Hex, from: Address | undefined): Answer {
  const selector = input.slice(0, 10)
  if (selector === toFunctionSelector('supportsInterface(bytes4)')) {
    const { args } = decodeFunctionData({ abi, data: input })
    const id = String(args[0])
    const yes = id === IDS.erc165 || (spec.kind === 'permissioned' && (id === IDS.extended || id === IDS.setter)) || (spec.kind === 'mirror' && (id === IDS.extended || id === IDS.composite)) || ((spec.kind === 'legacy' || spec.kind === 'public-v2') && id === IDS.contenthash)
    return data(encodeFunctionResult({ abi, functionName: 'supportsInterface', result: yes }))
  }
  if (spec.kind === 'mirror') {
    if (selector === toFunctionSelector('REGISTRY_V1()')) return data(encodeFunctionResult({ abi, functionName: 'REGISTRY_V1', result: ENS_REGISTRY }))
    if (selector !== GET_COMPOSITE) return REVERT
    const [dns] = decodeFunctionData({ abi: compositeAbi, data: input }).args
    return data(encodeAbiParameters([{ type: 'address' }, { type: 'bool' }], [v1Resolver(world, labelsOfDns(dns as Hex)), false]))
  }
  if (spec.kind === 'permissioned') {
    if (selector === SET_NAME) {
      decodeFunctionData({ abi: setNameAbi, data: input })
      return from !== undefined && (spec.roles ?? []).some((role) => same(role, from)) ? data('0x') : REVERT
    }
    if (selector === toFunctionSelector('resolve(bytes,bytes)')) {
      const [dns, inner] = decodeFunctionData({ abi, data: input }).args as [Hex, Hex]
      return data(encodeAbiParameters([{ type: 'bytes' }], [profile(spec, labelsOfDns(dns).join('.'), inner) ?? '0x']))
    }
    if (selector === toFunctionSelector('getRecordId(bytes32)')) {
      const [node] = decodeFunctionData({ abi, data: input }).args as [Hex]
      const names = Object.keys(spec.records ?? {})
      const own = names.findIndex((one) => namehash(one) === node)
      const id = BigInt(/^0x0+$/.test(node) ? (spec.fallback === undefined ? 0 : 1000) : own < 0 ? 0 : own + 1)
      return data(encodeFunctionResult({ abi, functionName: 'getRecordId', result: id }))
    }
    return REVERT
  }
  if (selector === toFunctionSelector('contenthash(bytes32)')) {
    const [node] = decodeFunctionData({ abi, data: input }).args as [Hex]
    const names = Object.keys(spec.hashes ?? {})
    const found = names.find((one) => namehash(one) === node)
    return data(encodeFunctionResult({ abi, functionName: 'contenthash', result: found === undefined ? '0x' : spec.hashes![found]! }))
  }
  if (selector !== SET_NODE) return REVERT
  const node = decodeFunctionData({ abi: setNodeAbi, data: input }).args[0]
  const candidates = [...Object.keys(world.v1 ?? {}), ...(spec.kind === 'public-v2' ? spec.wrapped ?? [] : [])]
  const named = candidates.find((one) => namehash(one) === node)
  if (named === undefined || from === undefined) return REVERT
  if (spec.kind === 'legacy') return same(v1OwnerOf(world, named), from) || (spec.approved ?? []).some((one) => same(one, from)) ? data('0x') : REVERT
  const wrapped = (spec.wrapped ?? []).includes(named)
  return wrapped && same(exactOwnerV2(world, named.split('.')), from) ? data('0x') : REVERT
}

/** One call to the world's chain, answered as the contracts of it would. */
export function answer (world: World, call: ChainCall): Answer {
  const to = call.to.toLowerCase() as Address
  const input = call.data
  const fn = (() => {
    try { return decodeFunctionData({ abi, data: input }).functionName } catch { return input.slice(0, 10) }
  })()
  const interference = world.interfere?.({ to, fn, data: input, ...(call.from === undefined ? {} : { from: call.from }) })
  if (interference !== undefined) return interference === 'revert' ? REVERT : interference === 'empty' ? data('0x') : { kind: 'lookup' }
  if (to === ENS_REGISTRY) {
    const { functionName, args } = decodeFunctionData({ abi, data: input })
    const found = Object.entries(world.v1 ?? {}).find(([name]) => namehash(name) === args?.[0])
    const entry = found?.[1]
    return data(encodeFunctionResult({ abi, functionName: functionName as 'owner', result: (functionName === 'owner' ? entry?.owner : entry?.resolver) ?? ZERO }))
  }
  if (to === NAME_WRAPPER) {
    const { args } = decodeFunctionData({ abi, data: input })
    const found = Object.entries(world.wrapper ?? {}).find(([name]) => BigInt(namehash(name)) === args?.[0])
    return data(encodeFunctionResult({ abi, functionName: 'ownerOf', result: found?.[1] ?? ZERO }))
  }
  if (to === UNIVERSAL_RESOLVER) {
    const { functionName, args } = decodeFunctionData({ abi, data: input })
    const dns = args?.[0] as Hex
    const labels = labelsOfDns(dns)
    const found = walk(world, labels)
    const spec = world.resolvers?.[found.resolver]
    if (functionName === 'findResolver') return data(encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }, { type: 'uint256' }], [found.resolver, namehash(labels.join('.')), BigInt(found.offset)]))
    const usable = !same(found.resolver, ZERO) && (extendedKind(spec) || (found.offset === 0 && spec !== undefined))
    if (!usable) return REVERT
    if (functionName === 'requireResolver') {
      return data(encodeFunctionResult({ abi, functionName: 'requireResolver', result: { name: dns, offset: BigInt(found.offset), node: namehash(labels.join('.')), resolver: found.resolver, extended: extendedKind(spec) } }))
    }
    if (functionName !== 'resolveWithGateways') return REVERT
    const leaf = leafOf(world, found.resolver, labels)
    const leafSpec = world.resolvers?.[leaf]
    if (leafSpec === undefined) return REVERT
    world.served?.push(leaf)
    const reply = profile(leafSpec, labels.join('.'), args?.[1] as Hex)
    if (reply === undefined) return { kind: 'revert', data: encodeErrorResult({ abi, errorName: 'UnsupportedResolverProfile', args: [(args?.[1] as Hex).slice(0, 10) as Hex] }) }
    return data(encodeFunctionResult({ abi, functionName: 'resolveWithGateways', result: [reply, found.resolver] }))
  }
  if (to === ROOT_REGISTRY.toLowerCase() || world.registries?.[to] !== undefined) {
    const registry = world.registries?.[to] ?? {}
    const { functionName, args } = decodeFunctionData({ abi, data: input })
    const label = String(args?.[0])
    const live = registry.expired?.includes(label) !== true
    const table = functionName === 'findOwner' ? registry.owners : functionName === 'getResolver' ? registry.resolvers : registry.subregistries
    return data(encodeFunctionResult({ abi, functionName: functionName as 'findOwner', result: (live ? table?.[label] : undefined) ?? ZERO }))
  }
  const spec = world.resolvers?.[to] ?? Object.entries(world.resolvers ?? {}).find(([address]) => same(address, to))?.[1]
  if (spec === undefined) return data('0x')
  return resolverCall(world, spec, input, call.from)
}

const SEEN = { proven: true, block: BLOCK } as const

/** The world as the manager reads it: one call at the newest verified block. */
export function chainRead (world: World | (() => World), over: Partial<{ proven: boolean, block: number }> = {}): ChainRead & { readonly calls: ChainCall[] } {
  const calls: ChainCall[] = []
  const read = async (call: ChainCall): Promise<ChainReply> => {
    calls.push(call)
    return { ...answer(typeof world === 'function' ? world() : world, call), ...SEEN, ...over } as ChainReply
  }
  return Object.assign(read, { calls })
}

/** The world as an Ethereum node the name's resolution reads through. */
export function chainNode (world: World): Eip1193Provider & { readonly calls: ChainCall[] } {
  const calls: ChainCall[] = []
  return {
    calls,
    async request ({ method, params }) {
      if (method === 'eth_getBlockByNumber') return { number: toHex(BLOCK) }
      if (method !== 'eth_call') throw new Error(`unexpected ${method}`)
      const [tx] = params as [{ to: Address, data: Hex }]
      calls.push({ to: tx.to, data: tx.data })
      const reply = answer(world, { to: tx.to, data: tx.data })
      if (reply.kind === 'data') return reply.data
      throw Object.assign(new Error('execution reverted'), { code: 3, data: reply.kind === 'revert' ? reply.data ?? '0x' : '0x' })
    }
  }
}


export interface Entry {
  owner?: Address
  resolver?: Address
  subregistry?: Address
  /** The registration has run out. */
  expired?: true
}

/** The ENSv2 registries of a chain on which `.eth` names are registered: the root names the `.eth` registry, which holds `entries` by label; `below` are the registries under those. */
export function ethEntries (entries: Record<string, Entry>, below: Record<string, V2Registry> = {}): Record<string, V2Registry> {
  const registry: V2Registry = { owners: {}, resolvers: {}, subregistries: {}, expired: [] }
  for (const [label, entry] of Object.entries(entries)) {
    if (entry.owner !== undefined) registry.owners![label] = entry.owner
    if (entry.resolver !== undefined) registry.resolvers![label] = entry.resolver
    if (entry.subregistry !== undefined) registry.subregistries![label] = entry.subregistry
    if (entry.expired === true) (registry.expired as string[]).push(label)
  }
  return { [ROOT_REGISTRY]: { owners: { eth: THIRD }, subregistries: { eth: ETH_REGISTRY } }, [ETH_REGISTRY]: registry, ...below }
}

export const labelOf = (name: string): string => name.split('.')[0]!
