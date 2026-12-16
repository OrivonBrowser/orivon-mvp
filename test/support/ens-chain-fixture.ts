// A fixed Ethereum chain that holds `.eth` names, answered as ENS's contracts do through the shared model of them
// (src/packages/ens/integration/tests/ens-chain-model.test-helpers.ts): a name held in ENSv1 has a registry that names its owner and its resolver, which
// ENSv2 reaches through the mirror; a name on ENSv2 has an entry that names its owner and the permissioned resolver, whose roles say who may
// change it and which may serve a default record to a name with none of its own. A node takes a signed change and mines it at once. It is the
// JSON-RPC fixture (eth-rpc-fixture.ts) with the calls of the registries and the resolvers answered from a table that a change updates.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { decodeFunctionData, encodeErrorResult, keccak256, parseAbi, parseTransaction, toHex } from 'viem'
import type { Hex } from 'viem'
import { namehash, packetToBytes } from 'viem/ens'
import { answer, ethEntries, labelOf, MIRROR } from '../../src/packages/ens/integration/tests/ens-chain-model.test-helpers.js'
import type { World } from '../../src/packages/ens/integration/tests/ens-chain-model.test-helpers.js'
import { startEthRpcFixture } from './eth-rpc-fixture.js'
import type { Reply, RpcCall, RunningEthRpcFixture } from './eth-rpc-fixture.js'

/**
 * The resolver of the names held in ENSv1: the address of one of the public resolvers the ENS package declares, and the chain serves the code mainnet holds there (the
 * signing sheet words a change only for a declared contract whose code the node shows to be the declared code).
 */
export const RESOLVER = '0xf29100983e058b709f3d539b0c765937b804ac15'
const RESOLVER_CODE = (JSON.parse(readFileSync(join(import.meta.dirname, '../../src/packages/ens/integration/tests/mainnet-public-resolver.json'), 'utf8')) as { readonly address: string, readonly code: Hex }).code
/** The permissioned resolver of the names on ENSv2. */
export const V2_RESOLVER = '0x00000000000000000000000000000000000000c8'
/** ENSv2's public resolver, which takes a change only for a name the name wrapper has seen: none of the fixture's. */
export const PUBLIC_V2_RESOLVER = '0x00000000000000000000000000000000000000c9'
export const ZERO = '0x0000000000000000000000000000000000000000'
/** The block the fixture mines a change in. */
export const MINED_BLOCK = '0x101'

const setByNodeAbi = parseAbi(['function setContenthash(bytes32 node, bytes hash)'])
const setByNameAbi = parseAbi(['function setContenthash(bytes dnsName, bytes hash)'])
const SET_BY_NODE = '0x304e6ade'
const SET_BY_NAME = '0xc5d7badd'
const revertAbi = parseAbi(['error Error(string message)'])

export interface FixtureName {
  readonly owner: string
  /** The resolver's address, or the zero address for a name with none. A name on ENSv2 has the permissioned resolver whatever this says. */
  readonly resolver: string
  /** The contenthash it holds of its own: `0x` for none. */
  contenthash: Hex
  /** Accounts the owner approved to change the name. */
  readonly approved?: readonly string[]
  /** The resolver refuses the change from everyone, as one without `setContenthash` does. */
  readonly refuses?: boolean
  /**
   * The name is on ENSv2, where `owner` is the owner of its entry. `roles` are the accounts the resolver lets change any name on it; `fallback` is the
   * contenthash the resolver serves to a name with no record of its own, which is a name whose `contenthash` is `0x`. `public` puts the name on ENSv2's
   * public resolver instead, which refuses its owner.
   */
  readonly v2?: { readonly roles: readonly string[], readonly fallback?: Hex, readonly resolver?: 'public' }
}

export interface RunningEnsChain extends RunningEthRpcFixture {
  /** The contenthash the chain serves for `name` now. */
  contenthashOf: (name: string) => Hex
  /** The hash of every transaction taken, in order. */
  readonly mined: string[]
  /** The accounts `eth_call` was made from for a change of a record, in order. */
  readonly simulatedFrom: string[]
  /** The selector of every change taken, in order: the node form or the name form. */
  readonly settersTaken: string[]
}

const lower = (address: string): `0x${string}` => address.toLowerCase() as `0x${string}`

/** The chain as the contracts of ENS would answer it, from the table of names. */
function worldOf (names: Readonly<Record<string, FixtureName>>): World {
  const v1: NonNullable<World['v1']> = {}
  const entries: Parameters<typeof ethEntries>[0] = {}
  const hashes: Record<string, Hex> = {}
  const records: Record<string, Hex> = {}
  const approved = new Set<`0x${string}`>()
  let fallback: Hex | undefined
  let roles: `0x${string}`[] = []
  for (const [name, one] of Object.entries(names)) {
    if (one.v2 === undefined) {
      v1[name] = { owner: lower(one.owner), resolver: lower(one.resolver) }
      entries[labelOf(name)] = { resolver: MIRROR }
      hashes[name] = one.contenthash
      for (const account of one.approved ?? []) approved.add(lower(account))
    } else {
      entries[labelOf(name)] = { owner: lower(one.owner), resolver: one.v2.resolver === 'public' ? PUBLIC_V2_RESOLVER : V2_RESOLVER }
      if (one.contenthash !== '0x') records[name] = one.contenthash
      if (one.v2.fallback !== undefined) fallback = one.v2.fallback
      roles = [...roles, ...one.v2.roles.map(lower)]
    }
  }
  return {
    v1,
    registries: ethEntries(entries),
    resolvers: {
      [MIRROR]: { kind: 'mirror' },
      [RESOLVER]: { kind: 'legacy', hashes, approved: [...approved] },
      [V2_RESOLVER]: { kind: 'permissioned', roles, records, ...(fallback === undefined ? {} : { fallback }) },
      [PUBLIC_V2_RESOLVER]: { kind: 'public-v2', hashes: {}, wrapped: [] }
    },
    interfere: ({ fn, data }) => {
      if (fn !== SET_BY_NODE) return undefined
      const [node] = decodeFunctionData({ abi: setByNodeAbi, data }).args
      const found = Object.entries(names).find(([name]) => namehash(name) === node)?.[1]
      return found?.refuses === true ? 'revert' : undefined
    }
  }
}

export async function startEnsChain (names: Readonly<Record<string, FixtureName>>): Promise<RunningEnsChain> {
  const mined: string[] = []
  const simulatedFrom: string[] = []
  const settersTaken: string[] = []
  const hashes = new Set<string>()
  const reverted = (): Reply => ({ error: { code: 3, message: 'execution reverted', data: encodeErrorResult({ abi: revertAbi, errorName: 'Error', args: ['not authorised'] }) } })
  const isSetter = (input: string): boolean => input.startsWith(SET_BY_NODE) || input.startsWith(SET_BY_NAME)

  function call (tx: { to?: string, data?: string, from?: string }): Reply | undefined {
    const input = (tx.data ?? '0x') as Hex
    if (tx.to === undefined) return undefined
    if (isSetter(input) && tx.from !== undefined) simulatedFrom.push(tx.from)
    try {
      const reply = answer(worldOf(names), { to: tx.to as Hex, data: input, ...(tx.from === undefined ? {} : { from: tx.from as Hex }) })
      return reply.kind === 'data' ? { result: reply.data } : reverted()
    } catch {
      return reverted()
    }
  }

  function nameOf (data: Hex): { name: string, hash: Hex } | undefined {
    if (data.startsWith(SET_BY_NODE)) {
      const [node, hash] = decodeFunctionData({ abi: setByNodeAbi, data }).args
      const name = Object.keys(names).find((one) => namehash(one) === node)
      return name === undefined ? undefined : { name, hash }
    }
    const [dns, hash] = decodeFunctionData({ abi: setByNameAbi, data }).args
    const name = Object.keys(names).find((one) => toHex(packetToBytes(one)) === dns)
    return name === undefined ? undefined : { name, hash }
  }

  function take (raw: string): Reply {
    const hash = keccak256(raw as Hex)
    const parsed = parseTransaction(raw as Hex)
    const to = parsed.to?.toLowerCase()
    if ((to === RESOLVER || to === V2_RESOLVER) && parsed.data !== undefined && isSetter(parsed.data)) {
      const changed = nameOf(parsed.data)
      const found = changed === undefined ? undefined : names[changed.name]
      if (changed !== undefined && found !== undefined) {
        found.contenthash = changed.hash
        settersTaken.push(parsed.data.slice(0, 10))
      }
    }
    mined.push(hash)
    hashes.add(hash)
    return { result: hash }
  }

  const fixture = await startEthRpcFixture({
    handle (rpc: RpcCall): Reply | undefined {
      // As mainnet holds that resolver: its code, and both ERC-1967 slots empty, since it is no proxy.
      if (String(rpc.params[0]).toLowerCase() === RESOLVER && rpc.method === 'eth_getCode') return { result: RESOLVER_CODE }
      if (String(rpc.params[0]).toLowerCase() === RESOLVER && rpc.method === 'eth_getStorageAt') return { result: `0x${'00'.repeat(32)}` }
      if (rpc.method === 'eth_call') return call(rpc.params[0] as { to?: string, data?: string, from?: string })
      if (rpc.method === 'eth_sendRawTransaction') return take(String(rpc.params[0]))
      if (rpc.method === 'eth_getTransactionReceipt' && hashes.has(String(rpc.params[0]))) {
        return { result: { transactionHash: rpc.params[0], blockHash: `0x${'cd'.repeat(32)}`, blockNumber: MINED_BLOCK, status: '0x1', gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', contractAddress: null, logs: [] } }
      }
      return undefined
    }
  })
  return Object.assign(fixture, {
    contenthashOf: (name: string): Hex => {
      const found = names[name]
      if (found === undefined) return '0x'
      return found.v2 !== undefined && found.contenthash === '0x' ? found.v2.fallback ?? '0x' : found.contenthash
    },
    mined,
    simulatedFrom,
    settersTaken
  })
}
