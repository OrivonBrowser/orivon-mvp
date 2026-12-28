// The two reads of one lookup, made through the handle a call's `use` gives for the standard Ethereum read code, asked `proof: 'with'`: the newest block, and one call
// at it. The browser walks the person's order of nodes inside each read. A read that could not be made is `unavailable`; the tally says whether every answer was proven.

import { bytesToHex, hexToBytes } from 'viem'
import type { Address, Hex } from 'viem'
import { ResolutionError } from '../../../protocols/resolution/records.js'

/** One function of a handle `use` gave. */
type Read = (...args: unknown[]) => Promise<unknown>

/** What `use` hands back for a code asked with proof: its functions, which resolve `{ value, proven, block? }`. */
export type Handle = Readonly<Record<string, Read | undefined>>

export interface WeiChain {
  readonly latest: () => Promise<number>
  readonly call: (to: Address, data: Hex, block: number) => Promise<Hex>
  /** Whether at least one read was made and every one that was came back proven. */
  readonly proven: () => boolean
}

const NAME = 'your Ethereum nodes'

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const unusable = (): ResolutionError => new ResolutionError('unavailable', `${NAME} answered something Orivon cannot use`)

/** The chain of one lookup over `handle`. Make one for each call: a handle ends with the call that made it. */
export function useChain (handle: Handle, signal: AbortSignal): WeiChain {
  let answers = 0
  let unproven = 0

  async function ask (fn: string, args: readonly unknown[]): Promise<unknown> {
    signal.throwIfAborted()
    const read = handle[fn]
    if (read === undefined) throw new ResolutionError('unavailable', `${NAME} do not answer ${fn}`)
    let reply: unknown
    try {
      reply = await read(...args)
    } catch (error) {
      const message = isObject(error) && typeof error['message'] === 'string' ? error['message'] : String(error)
      throw new ResolutionError('unavailable', message)
    }
    // A reply with no word on its proof is no answer.
    if (!isObject(reply) || typeof reply['proven'] !== 'boolean' || !('value' in reply)) throw unusable()
    answers++
    if (!reply['proven']) unproven++
    return reply['value']
  }

  return {
    async latest () {
      const block = await ask('getBlock', ['latest'])
      const number = isObject(block) ? block['number'] : undefined
      if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 0) throw unusable()
      return number
    },
    async call (to, data, block) {
      const result = await ask('call', [{ to, data: hexToBytes(data) }, `0x${block.toString(16)}`, { ccipRead: false }])
      const { data: answered, revert } = isObject(result) ? result : {}
      if (answered instanceof Uint8Array) return bytesToHex(answered)
      if (revert instanceof Uint8Array) throw new ResolutionError('unavailable', 'the Wei Name Service contract could not be read')
      throw unusable()
    },
    proven: () => answers > 0 && unproven === 0
  }
}
