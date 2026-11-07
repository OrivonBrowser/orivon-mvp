// A fixed Ethereum chain that holds `.eth` names: a registry that names each name's owner and resolver, a resolver that holds its contenthash and
// accepts a change from the owner and from the accounts the owner approved, and a node that takes a signed change and mines it at once. It
// is the JSON-RPC fixture (eth-rpc-fixture.ts) with the calls of the registry and the resolver answered from a table that a change updates.
import { decodeFunctionData, encodeErrorResult, encodeFunctionResult, keccak256, parseAbi, parseTransaction } from 'viem'
import type { Hex } from 'viem'
import { namehash } from 'viem/ens'
import { ENS_REGISTRY } from '../../src/protocols/ens/owner.js'
import { startEthRpcFixture } from './eth-rpc-fixture.js'
import type { Reply, RpcCall, RunningEthRpcFixture } from './eth-rpc-fixture.js'

export const RESOLVER = '0x00000000000000000000000000000000000000c3'
export const ZERO = '0x0000000000000000000000000000000000000000'
/** The block the fixture mines a change in. */
export const MINED_BLOCK = '0x101'

const registryAbi = parseAbi(['function owner(bytes32 node) view returns (address)', 'function resolver(bytes32 node) view returns (address)'])
const resolverAbi = parseAbi(['function contenthash(bytes32 node) view returns (bytes)', 'function setContenthash(bytes32 node, bytes hash)'])
const revertAbi = parseAbi(['error Error(string message)'])

export interface FixtureName {
  readonly owner: string
  /** The resolver's address, or the zero address for a name with none. */
  readonly resolver: string
  /** The contenthash it holds: `0x` for none. */
  contenthash: Hex
  /** Accounts the owner approved to change the name. */
  readonly approved?: readonly string[]
  /** The resolver refuses the change from everyone, as one without `setContenthash` does. */
  readonly refuses?: boolean
}

export interface RunningEnsChain extends RunningEthRpcFixture {
  /** The contenthash the chain holds for `name` now. */
  contenthashOf: (name: string) => Hex
  /** The hash of every transaction taken, in order. */
  readonly mined: string[]
  /** The accounts `eth_call` was made from for a change of a record, in order. */
  readonly simulatedFrom: string[]
}

const same = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase()

export async function startEnsChain (names: Readonly<Record<string, FixtureName>>): Promise<RunningEnsChain> {
  const byNode = new Map(Object.entries(names).map(([name, entry]) => [namehash(name), { name, entry }]))
  const mined: string[] = []
  const simulatedFrom: string[] = []
  const hashes = new Set<string>()
  const data = (result: Hex): Reply => ({ result })
  const reverted = (): Reply => ({ error: { code: 3, message: 'execution reverted', data: encodeErrorResult({ abi: revertAbi, errorName: 'Error', args: ['not authorised'] }) } })

  function call (tx: { to?: string, data?: string, from?: string }): Reply | undefined {
    const to = tx.to?.toLowerCase()
    const input = (tx.data ?? '0x') as Hex
    if (to === ENS_REGISTRY) {
      const { functionName, args } = decodeFunctionData({ abi: registryAbi, data: input })
      const found = byNode.get(args[0] as Hex)?.entry
      const result = functionName === 'owner' ? found?.owner ?? ZERO : found?.resolver ?? ZERO
      return data(encodeFunctionResult({ abi: registryAbi, functionName, result: result as Hex }))
    }
    if (to !== RESOLVER) return undefined
    const decoded = decodeFunctionData({ abi: resolverAbi, data: input })
    const found = byNode.get(decoded.args[0] as Hex)?.entry
    if (decoded.functionName === 'contenthash') return data(encodeFunctionResult({ abi: resolverAbi, functionName: 'contenthash', result: found?.contenthash ?? '0x' }))
    if (tx.from !== undefined) simulatedFrom.push(tx.from)
    const allowed = found !== undefined && found.refuses !== true && tx.from !== undefined && (same(found.owner, tx.from) || (found.approved ?? []).some((account) => same(account, tx.from as string)))
    return allowed ? data('0x') : reverted()
  }

  function take (raw: string): Reply {
    const hash = keccak256(raw as Hex)
    const parsed = parseTransaction(raw as Hex)
    if (parsed.to?.toLowerCase() === RESOLVER && parsed.data !== undefined) {
      const decoded = decodeFunctionData({ abi: resolverAbi, data: parsed.data })
      if (decoded.functionName === 'setContenthash') {
        const found = byNode.get(decoded.args[0] as Hex)?.entry
        if (found !== undefined) found.contenthash = decoded.args[1] as Hex
      }
    }
    mined.push(hash)
    hashes.add(hash)
    return { result: hash }
  }

  const fixture = await startEthRpcFixture({
    handle (rpc: RpcCall): Reply | undefined {
      if (rpc.method === 'eth_call') return call(rpc.params[0] as { to?: string, data?: string, from?: string })
      if (rpc.method === 'eth_sendRawTransaction') return take(String(rpc.params[0]))
      if (rpc.method === 'eth_getTransactionReceipt' && hashes.has(String(rpc.params[0]))) {
        return { result: { transactionHash: rpc.params[0], blockHash: `0x${'cd'.repeat(32)}`, blockNumber: MINED_BLOCK, status: '0x1', gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', contractAddress: null, logs: [] } }
      }
      return undefined
    }
  })
  return Object.assign(fixture, {
    contenthashOf: (name: string): Hex => byNode.get(namehash(name))?.entry.contenthash ?? '0x',
    mined,
    simulatedFrom
  })
}
