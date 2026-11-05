// An Ethereum node of the person's order, seen as the three reads `readEthfsFile` makes. The node is an EIP-1193 provider, whether
// it is the light client in this process or a node only main reaches, so a read here is the request the resolver of `.eth` names
// makes of the same provider.

import { bytesToHex, hexToBytes } from 'viem'
import { ResolutionError } from '../resolution/records.js'
import type { EthfsReader } from './reader.js'
import { EthfsRefused } from './refused.js'

/** The part of an EIP-1193 provider a read uses; the provider of an Ethereum node of the person's order has it. */
export interface EthfsProvider {
  request: (args: { readonly method: string, readonly params?: unknown, readonly signal?: AbortSignal, readonly deadlineAt?: number }) => Promise<unknown>
}

/** One Ethereum node that may answer. `proven`: it checks every answer against the consensus it follows. */
export interface EthfsNode {
  /** The name the person sees. */
  readonly name: string
  readonly proven: boolean
  readonly provider: EthfsProvider
}

/** The nodes in the person's order, read at each mount. `host` is the name being loaded, which a node asked on its behalf says it serves. */
export type EthfsNodes = (load: { readonly host: string }) => readonly EthfsNode[]

/** What every request of one read carries: when it ends, and when its caller stops waiting. */
export interface ReadCall {
  readonly signal: AbortSignal
  readonly deadlineAt: number
}

const HEX_BYTES = /^0x(?:[0-9a-f]{2})*$/i
const HEX_NUMBER = /^0x[0-9a-f]+$/i

/** The newest block the node has, as the hex tag every later read of the file is pinned to. */
export async function latestBlockTag (provider: EthfsProvider, call: ReadCall): Promise<string> {
  const block = await provider.request({ method: 'eth_getBlockByNumber', params: ['latest', false], ...call }) as { number?: unknown } | null
  const number = block?.number
  if (typeof number !== 'string' || !HEX_NUMBER.test(number)) throw new ResolutionError('unavailable', 'the Ethereum node returned no block')
  return number
}

function bytesOf (answer: unknown, what: string): Uint8Array {
  if (typeof answer !== 'string' || !HEX_BYTES.test(answer)) throw new EthfsRefused('bad-answer', `${what} did not answer with bytes`)
  return hexToBytes(answer as `0x${string}`)
}

/** The data of a revert a node reported as JSON-RPC does, an error with code 3 and the data in hex; `undefined` for any other failure. */
function revertData (error: unknown): Uint8Array | undefined {
  const { code, data } = (typeof error === 'object' && error !== null ? error : {}) as { code?: unknown, data?: unknown }
  return code === 3 && typeof data === 'string' && HEX_BYTES.test(data) ? hexToBytes(data as `0x${string}`) : undefined
}

/**
 * `provider` as an `EthfsReader`. `emptied` collects the addresses a node answered with no code at all, which a File that does not
 * exist and a node that holds no state look alike by: the caller tells them apart by what it knows of the node.
 */
export function readerOver (provider: EthfsProvider, call: ReadCall, emptied: Set<string> = new Set()): EthfsReader {
  const ask = async (method: string, params: readonly unknown[]): Promise<unknown> => await provider.request({ method, params, ...call })
  return {
    async call (transaction, block) {
      try {
        return { data: bytesOf(await ask('eth_call', [{ to: transaction.to, data: bytesToHex(transaction.data) }, block ?? 'latest']), 'eth_call'), revert: null }
      } catch (error) {
        const revert = revertData(error)
        if (revert === undefined) throw error
        return { data: null, revert }
      }
    },
    async getCode (address, block) {
      const code = bytesOf(await ask('eth_getCode', [address, block ?? 'latest']), `eth_getCode for ${address}`)
      if (code.length === 0) emptied.add(address.toLowerCase())
      return code
    },
    async getStorageAt (address, slot, block) {
      return bytesOf(await ask('eth_getStorageAt', [address, slot, block ?? 'latest']), `eth_getStorageAt for ${address}`)
    }
  }
}
