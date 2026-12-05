import { bytesToHex, hexToBytes } from 'viem'
import type { Hex } from 'viem'
import { OFFCHAIN_NOT_FOLLOWED } from '../../../protocols/resolution/offchain-words.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import type { Eip1193Provider, Eip1193Request, EthNetEntry, EthNetSelection } from '../../../protocols/resolution/eth-net-selection.js'

// The Ethereum nodes the person ordered, as the resolver reads them: one node that is every one of theirs. The browser walks the order itself when a read of the standard
// Ethereum read code is made through `use`, so the resolver is given a single entry whose provider turns its two requests (the newest block, and a call at a block) into
// the standard's `getBlock` and `call`, and a revert into what a JSON-RPC server answers.
//
// Every read is asked with `proof: 'with'`, so each answer says whether the node that gave it proved it, and the tally of a resolution keeps the weakest: an answer of the
// package is proven only when every read it was made of was.
// - A read that follows an offchain lookup is asked `ccipRead: true` and the browser's node follows it; no gateway is fetched here. A node that answers such a call with the
//   lookup itself was told by the browser to follow none (the call serves an AI agent or a protocol), and the read ends in the words of `OFFCHAIN_NOT_FOLLOWED`.

/** One function of a handle `use` gave. */
type Read = (...args: unknown[]) => Promise<unknown>

/** What `use` hands back for a code asked with proof: its functions, which resolve `{ value, proven, block? }`. */
export type Handle = Readonly<Record<string, Read | undefined>>

/** What the reads of one resolution said of their proof. */
export interface ProofTally {
  /** Whether at least one read was made and every one that was came back proven. */
  readonly proven: boolean
}

export interface UseNodes {
  readonly selection: EthNetSelection
  readonly tally: ProofTally
}

const NAME = 'your Ethereum nodes'
const HEX = /^0x(?:[0-9a-f]{2})*$/i

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const bytesOf = (hex: unknown): Uint8Array | undefined => typeof hex === 'string' && HEX.test(hex) ? hexToBytes(hex as Hex) : undefined

/** The transaction as the standard declares it: the fields a resolution sends, with the data as bytes. */
function transactionOf (value: unknown): Record<string, unknown> {
  const tx = isObject(value) ? value : {}
  const data = bytesOf(tx['data'] ?? tx['input'])
  return {
    ...(typeof tx['to'] === 'string' && { to: tx['to'] }),
    ...(typeof tx['from'] === 'string' && { from: tx['from'] }),
    ...(data !== undefined && { data })
  }
}

/** What a JSON-RPC server answers when a call reverts: an error with the code 3 and the revert data. */
const revertedWith = (data: Uint8Array): Error => Object.assign(new Error('execution reverted'), { code: 3, data: bytesToHex(data) })

/** The reading of a reply of a call asked with proof: the value and whether it was proven. A reply with no word on its proof is no answer. */
function answerOf (reply: unknown): { readonly value: unknown, readonly proven: boolean } {
  if (!isObject(reply) || typeof reply['proven'] !== 'boolean' || !('value' in reply)) throw new ResolutionError('unavailable', `${NAME} answered something Orivon cannot use`)
  return { value: reply['value'], proven: reply['proven'] }
}

/**
 * The selection of one resolution over `handle`, the standard Ethereum read code asked with `proof: 'with'`, and the tally of what its answers said of their proof. Make
 * one for each call: a handle ends with the call that made it.
 */
export function useNodes (handle: Handle): UseNodes {
  const said = { answers: 0, unproven: 0 }
  const unusable = (): ResolutionError => new ResolutionError('unavailable', `${NAME} answered something Orivon cannot use`)

  async function ask (fn: string, args: readonly unknown[], request: Eip1193Request): Promise<unknown> {
    request.signal?.throwIfAborted()
    const read = handle[fn]
    if (read === undefined) throw new ResolutionError('unavailable', `${NAME} do not answer ${fn}`)
    let reply: unknown
    try {
      reply = await read(...args)
    } catch (error) {
      if (request.signal?.aborted === true) throw error
      const message = isObject(error) && typeof error['message'] === 'string' ? error['message'] : String(error)
      throw new ResolutionError('unavailable', message)
    }
    const { value, proven } = answerOf(reply)
    said.answers++
    if (!proven) said.unproven++
    return value
  }

  const provider: Eip1193Provider = {
    async request (request) {
      const params = Array.isArray(request.params) ? request.params as unknown[] : []
      if (request.method === 'eth_getBlockByNumber') {
        const block = await ask('getBlock', [typeof params[0] === 'string' ? params[0] : 'latest'], request)
        const number = isObject(block) ? block['number'] : undefined
        if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 0) throw new ResolutionError('unavailable', `${NAME} returned no block`)
        return { number: `0x${number.toString(16)}` }
      }
      if (request.method === 'eth_call') {
        const follow = request.ccipRead === true
        const result = await ask('call', [transactionOf(params[0]), typeof params[1] === 'string' ? params[1] : 'latest', { ccipRead: follow }], request)
        const { data, revert, offchainLookup } = isObject(result) ? result : {}
        if (data instanceof Uint8Array) return bytesToHex(data)
        if (revert instanceof Uint8Array) throw revertedWith(revert)
        if (offchainLookup instanceof Uint8Array) {
          // A call that asked to follow and was answered with the lookup was told by the browser to follow none.
          if (follow) throw new ResolutionError('unavailable', OFFCHAIN_NOT_FOLLOWED)
          throw revertedWith(offchainLookup)
        }
        throw unusable()
      }
      throw new ResolutionError('unavailable', `the nodes are read with eth_getBlockByNumber and eth_call, not ${request.method}`)
    }
  }

  const tally: ProofTally = { get proven () { return said.answers > 0 && said.unproven === 0 } }
  // `proven` is what the nodes said of the answers this resolution was given, so it is read after them, as a record is judged.
  const entry: EthNetEntry = { id: 'use', name: NAME, get proven () { return tally.proven }, followsOffchain: 'each-record', provider }
  return { selection: () => [entry], tally }
}
