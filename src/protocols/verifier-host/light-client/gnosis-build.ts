// Gnosis Chain's light client: the Helios package Orivon builds from its own fork (a `wasm-bindgen` package for the web), loaded from the files the
// build pins. Each file is read once and hashed, and the glue is imported and the WebAssembly compiled from those same bytes, so a file changed
// after the check is never run. The package has no JavaScript wrapper here: `GnosisProvider` is the few lines of Helios's own that turn an
// EIP-1193 request into a call of the client, so only files Orivon pinned are loaded and no dependency of the npm package is needed.

import { PinMismatch, readPinned } from '../../local-node/pinned-file.js'
import type { ClientBuild } from '../protocol.js'
import type { ClientFactory, ClientOptions, Helios } from './client-factories.js'
import { GNOSIS_FRAME } from './clock.js'
import { inRpcForm } from './rpc-form.js'

export const GNOSIS_GLUE = 'index.js'
export const GNOSIS_WASM = 'index_bg.wasm'

/**
 * The `data:` URL the glue is imported from. V8 names every frame of a module by its URL and ignores a `sourceURL` comment in one, so the name `clock.ts`
 * looks for in a stack, to know that Helios is the one asking the time, is a parameter of the URL itself.
 */
export function glueModuleUrl (source: Buffer): string {
  return `data:text/javascript;name=${GNOSIS_FRAME};base64,${source.toString('base64')}`
}

/** The Helios client of the package, as its glue exports it: methods named in snake case, each taking and giving what Helios's TypeScript wrapper hands it. */
type Client = Readonly<Record<string, (...args: unknown[]) => unknown>>

export interface Glue {
  readonly initSync: (input: { readonly module: WebAssembly.Module }) => unknown
  readonly EthereumClient: new (executionRpc: string, verifiableApi: undefined, consensusRpc: string, network: string, checkpoint: string, dbType: string) => Client
}

/** What a test replaces. */
export interface GnosisSeams {
  /** Imports the glue source as a module; the default imports a `data:` URL made of the bytes that were hashed (`glueModuleUrl`). */
  readonly importGlue?: (source: Buffer) => Promise<unknown>
  readonly compile?: (bytes: Buffer) => Promise<WebAssembly.Module>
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

export interface GnosisBuild {
  /** A client over the two servers (named by lane), started from `checkpoint`: Helios refuses a checkpoint older than ten hours, and a client given none. */
  readonly start: (options: ClientOptions) => Helios
}

/** Loads the package from the pinned files of `build`. Throws a `PinMismatch` when a file is not the one the build pins, and an `Error` when the glue is not the package. */
export async function loadGnosisBuild (build: ClientBuild, seams: GnosisSeams = {}): Promise<GnosisBuild> {
  const glue = await readPinned(build.directory, build.files, GNOSIS_GLUE)
  const wasm = await readPinned(build.directory, build.files, GNOSIS_WASM)
  const compile = seams.compile ?? (async (bytes: Buffer) => await WebAssembly.compile(bytes as unknown as Uint8Array<ArrayBuffer>))
  const importGlue = seams.importGlue ?? (async (source: Buffer) => await import(/* @vite-ignore */ glueModuleUrl(source)) as unknown)
  const module = glueOf(await importGlue(glue))
  module.initSync({ module: await compile(wasm) })
  return { start: (options) => startGnosisClient(module, options) }
}

/** The client of the glue `module` (already given its compiled WebAssembly), over the two servers and the checkpoint of `options`. */
export function startGnosisClient (module: Glue, options: ClientOptions): Helios {
  return new GnosisProvider(new module.EthereumClient(options.executionRpc, undefined, options.consensusRpc, 'gnosis', options.checkpoint, 'config'))
}

/**
 * The factory of Gnosis Chain's client: the build is loaded when the first client starts, once for the process, and a build whose files do not match, or
 * that is not given, is a start that fails with the reason. A load that failed is tried again by the next start: the files may have been put right.
 */
export function gnosisFactory (seams: GnosisSeams = {}): ClientFactory {
  let loaded: { readonly directory: string, readonly build: Promise<GnosisBuild> } | undefined
  return async (options) => {
    const build = options.build
    if (build === undefined) throw new Error('the Gnosis Chain light client has no files to load')
    if (loaded?.directory !== build.directory) {
      const made = loadGnosisBuild(build, seams)
      loaded = { directory: build.directory, build: made }
      made.catch(() => { if (loaded?.build === made) loaded = undefined })
    }
    return (await loaded.build).start(options)
  }
}
