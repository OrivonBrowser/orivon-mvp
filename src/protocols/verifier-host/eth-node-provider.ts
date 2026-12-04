// A node main reaches for the host, seen as the JSON-RPC provider the ENS resolver reads through. The resolver asks for two things of a
// node: the newest block it has (to pin the rest of the resolution to) and `eth_call`; each becomes a call of `ETH_NET_0_1_READONLY`,
// and the node's answer becomes what a JSON-RPC server answers, a revert included, so the resolver reads a node as it reads any. An EthFS
// file is read with `eth_getCode` (and `eth_getStorageAt` for a filename's slot), which become the `getCode` and `getStorageAt` of the same code.

import { ResolutionError } from '../resolution/records.js'
import type { Eip1193Provider, Eip1193Request } from '../resolution/eth-net-selection.js'
import { NodeCallFailed } from './node-asker.js'
import type { EthNodeState } from './protocol.js'
import type { NodeAsker } from './node-asker.js'

/** How long a call is given when its caller names no deadline. */
const DEFAULT_CALL_MS = 15_000

const HEX = /^0x(?:[0-9a-f]{2})*$/i

export interface EthNodeProvider {
  /** The handle main gave the node. */
  readonly handle: string
  /** What the person sees, for the words of a failure. */
  readonly name: string
  /** The load the node is asked on behalf of: "load of bisq.eth". */
  readonly onBehalfOf: string
  /** Why main says the node cannot answer yet; it words a failure of the node. */
  readonly state?: EthNodeState
}

const hexOf = (bytes: Uint8Array): string => `0x${Buffer.from(bytes).toString('hex')}`

function bytesOf (hex: unknown): Uint8Array | undefined {
  return typeof hex === 'string' && HEX.test(hex) ? Uint8Array.from(Buffer.from(hex.slice(2), 'hex')) : undefined
}

/** The transaction as the module declares it: the fields the resolver sends, with the data as bytes. */
function transactionOf (value: unknown): Record<string, unknown> {
  const tx = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
  const data = bytesOf(tx['data'] ?? tx['input'])
  return {
    ...(typeof tx['to'] === 'string' && { to: tx['to'] }),
    ...(typeof tx['from'] === 'string' && { from: tx['from'] }),
    ...(data !== undefined && { data })
  }
}

/** What a JSON-RPC server answers when a call reverts: an error with the code 3 and the revert data. */
function revertedWith (data: Uint8Array): Error {
  return Object.assign(new Error('execution reverted'), { code: 3, data: hexOf(data) })
}

/** The provider of a node, and whether every answer it has given so far said it was proven (and it has given one): read when a record is judged, after the answers. */
export interface EthNodeReader extends Eip1193Provider {
  readonly proven: boolean
}

export function ethNodeProvider (node: EthNodeProvider, asker: NodeAsker): EthNodeReader {
  const said = { answers: 0, unproven: 0 }
  const unusable = (): ResolutionError => new ResolutionError('unavailable', `your Ethereum node, ${node.name}, answered something Orivon cannot use`)

  async function ask (fn: string, args: readonly unknown[], request: Eip1193Request): Promise<unknown> {
    const deadlineMs = request.deadlineAt === undefined ? DEFAULT_CALL_MS : request.deadlineAt - Date.now()
    try {
      return await asker.ask({ fn, args, provider: node.handle, onBehalfOf: node.onBehalfOf, deadlineMs, proof: (proof) => { said.answers++; if (!proof.proven) said.unproven++ } }, request.signal)
    } catch (error) {
      if (request.signal?.aborted === true) throw error
      if (error instanceof NodeCallFailed) {
        if (node.state !== undefined) throw new ResolutionError('not-synced', `your Ethereum node, ${node.name}, is still ${node.state === 'syncing' ? 'syncing' : 'starting'}`)
        throw new ResolutionError('unavailable', error.code === 'timeout' ? `your Ethereum node, ${node.name}, did not answer in time` : `your Ethereum node, ${node.name}, could not answer`)
      }
      throw error
    }
  }

  return {
    get proven () { return said.answers > 0 && said.unproven === 0 },
    async request (request) {
      const { method } = request
      const params = Array.isArray(request.params) ? request.params as unknown[] : []
      if (method === 'eth_getBlockByNumber') {
        const answer = await ask('getBlock', [typeof params[0] === 'string' ? params[0] : 'latest'], request)
        const number = typeof answer === 'object' && answer !== null ? (answer as { number?: unknown }).number : undefined
        if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 0) throw new ResolutionError('unavailable', `your Ethereum node, ${node.name}, returned no block`)
        return { number: `0x${number.toString(16)}` }
      }
      if (method === 'eth_call') {
        const answer = await ask('call', [transactionOf(params[0]), typeof params[1] === 'string' ? params[1] : 'latest', { ccipRead: request.ccipRead === true }], request)
        const { data, revert, offchainLookup } = (typeof answer === 'object' && answer !== null ? answer : {}) as Record<string, unknown>
        if (data instanceof Uint8Array) return hexOf(data)
        if (revert instanceof Uint8Array) throw revertedWith(revert)
        if (offchainLookup instanceof Uint8Array) throw revertedWith(offchainLookup)
        throw unusable()
      }
      if (method === 'eth_getCode' || method === 'eth_getStorageAt') {
        const wanted = method === 'eth_getCode' ? 1 : 2
        const named = params.slice(0, wanted)
        if (named.length !== wanted || named.some((each) => typeof each !== 'string')) throw unusable()
        const block = params[wanted]
        const answer = await ask(method === 'eth_getCode' ? 'getCode' : 'getStorageAt', [...named, typeof block === 'string' ? block : 'latest'], request)
        if (!(answer instanceof Uint8Array)) throw unusable()
        return hexOf(answer)
      }
      throw new ResolutionError('unavailable', `a node is read with eth_getBlockByNumber, eth_call, eth_getCode and eth_getStorageAt, not ${method}`)
    }
  }
}
