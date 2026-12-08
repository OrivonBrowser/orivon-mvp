// Gnosis Chain's light client: the Helios package Orivon builds from its own fork (a `wasm-bindgen` package for the web). The Helios package's page loads its glue
// and WebAssembly (`src/packages/helios/integration/gnosis-build.ts`) and starts the client through `startGnosisClient`; this file holds what it shares with the host:
// `GnosisProvider`, the few lines of Helios's own that turn an EIP-1193 request into a call of the client, so no dependency of the npm package is needed.

import { PinMismatch } from '../../local-node/pinned-file.js'
import type { ClientOptions, Helios } from './client-factories.js'
import { inRpcForm } from './rpc-form.js'

export const GNOSIS_GLUE = 'index.js'

/** The Helios client of the package, as its glue exports it: methods named in snake case, each taking and giving what Helios's TypeScript wrapper hands it. */
type Client = Readonly<Record<string, (...args: unknown[]) => unknown>>

export interface Glue {
  readonly initSync: (input: { readonly module: WebAssembly.Module }) => unknown
  readonly EthereumClient: new (executionRpc: string, verifiableApi: undefined, consensusRpc: string, network: string, checkpoint: string, dbType: string) => Client
}

/** How a request is turned into a call of the client: the method of the glue, how many parameters it takes, and whether its answer is a `Map` (or a list of them) to turn into objects. */
type Shape = 'plain' | 'map' | 'maps'
const CALLS: Readonly<Record<string, readonly [method: string, parameters: number, shape: Shape]>> = {
  eth_getBalance: ['get_balance', 2, 'plain'],
  eth_blockNumber: ['get_block_number', 0, 'plain'],
  eth_getTransactionByHash: ['get_transaction_by_hash', 1, 'map'],
  eth_getTransactionCount: ['get_transaction_count', 2, 'plain'],
  eth_getCode: ['get_code', 2, 'plain'],
  eth_getStorageAt: ['get_storage_at', 3, 'plain'],
  eth_getProof: ['get_proof', 3, 'plain'],
  eth_call: ['call', 3, 'plain'],
  eth_estimateGas: ['estimate_gas', 3, 'plain'],
  eth_gasPrice: ['gas_price', 0, 'plain'],
  eth_maxPriorityFeePerGas: ['max_priority_fee_per_gas', 0, 'plain'],
  eth_getTransactionReceipt: ['get_transaction_receipt', 1, 'map'],
  eth_getLogs: ['get_logs', 1, 'maps'],
  eth_getBlockByNumber: ['get_block_by_number', 2, 'map'],
  eth_getBlockByHash: ['get_block_by_hash', 2, 'map'],
  helios_getCurrentCheckpoint: ['get_current_checkpoint', 0, 'plain']
}

/** A `Map` the WebAssembly returned as a plain object, nested maps and lists of them included. */
function objectOf (map: unknown): unknown {
  if (!(map instanceof Map)) return map
  const result: Record<string, unknown> = {}
  for (const [key, value] of map as Map<string, unknown>) {
    if (value === undefined) continue
    result[key] = value instanceof Map ? objectOf(value) : Array.isArray(value) ? value.map(objectOf) : value
  }
  return result
}

function answerOf (shape: Shape, answer: unknown): unknown {
  if (shape === 'map') return answer === undefined ? undefined : objectOf(answer)
  return shape === 'maps' ? (answer as readonly unknown[]).map(objectOf) : answer
}

/** The client, behind the request shape the light client uses. Every answer is written as the JSON-RPC writes it (`inRpcForm`), and every failure is an `Error` whose text is the client's. */
export class GnosisProvider implements Helios {
  readonly #client: Client
  readonly #chainId: string
  #closed = false

  constructor (client: Client) {
    this.#client = client
    this.#chainId = `0x${Number(client['chain_id']?.() ?? 100).toString(16)}`
  }

  async request ({ method, params }: { readonly method: string, readonly params?: unknown }): Promise<unknown> {
    if (this.#closed) throw new Error('Provider has been shut down')
    try {
      if (method === 'eth_chainId') return this.#chainId
      const call = Object.hasOwn(CALLS, method) ? CALLS[method] : undefined
      if (call === undefined) throw new Error(`method not supported: ${method}`)
      const [name, count, shape] = call
      const fn = this.#client[name]
      if (fn === undefined) throw new Error(`method not supported: ${method}`)
      const given = Array.isArray(params) ? params as unknown[] : []
      return inRpcForm(method, answerOf(shape, await fn.apply(this.#client, Array.from({ length: count }, (_, index) => given[index]))))
    } catch (error) {
      throw new Error(String(error))
    }
  }

  async waitSynced (): Promise<void> {
    await this.#client['wait_synced']?.()
  }

  async destroy (): Promise<void> {
    if (this.#closed) return
    this.#closed = true
    await this.#client['shutdown']?.()
    this.#client['free']?.()
  }
}

export function glueOf (namespace: unknown): Glue {
  const found = namespace as Partial<Record<keyof Glue, unknown>>
  if (typeof found.initSync !== 'function' || typeof found.EthereumClient !== 'function') throw new PinMismatch(`${GNOSIS_GLUE} does not export initSync and EthereumClient`)
  return namespace as Glue
}

/** The client of the glue `module` (already given its compiled WebAssembly), over the two servers and the checkpoint of `options`. */
export function startGnosisClient (module: Glue, options: ClientOptions): Helios {
  return new GnosisProvider(new module.EthereumClient(options.executionRpc, undefined, options.consensusRpc, 'gnosis', options.checkpoint, 'config'))
}
