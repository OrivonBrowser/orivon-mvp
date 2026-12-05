// The manager's `ChainRead` over the standard Ethereum read code asked with proof: one call at the newest block the person's nodes verified, with what the node that answered
// said of its proof. A call that follows no offchain lookup, which is what the judgement of a name needs of the chain.
import { bytesToHex, hexToBytes } from 'viem'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import type { ChainRead } from '../integration/chain-read.js'
import type { Handle } from '../integration/use-nodes.js'

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Reads through `handle`, which was asked for with `proof: 'with'`, so each function resolves `{ value, proven, block? }`. */
export function chainReadOf (handle: Handle): ChainRead {
  return async ({ to, data, from }) => {
    const call = handle['call']
    if (call === undefined) throw new ResolutionError('unavailable', 'your Ethereum nodes do not answer call')
    const reply = await call({ to, ...(from === undefined ? {} : { from }), data: hexToBytes(data) }, 'latest', { ccipRead: false })
    if (!isObject(reply) || typeof reply['proven'] !== 'boolean' || !isObject(reply['value'])) throw new ResolutionError('unavailable', 'your Ethereum nodes answered something Orivon cannot use')
    const { value, proven, block } = reply as { value: Record<string, unknown>, proven: boolean, block?: unknown }
    const at = typeof block === 'number' && Number.isSafeInteger(block) && block >= 0 ? { block } : {}
    if (value['data'] instanceof Uint8Array) return { kind: 'data', data: bytesToHex(value['data']), proven, ...at }
    if (value['revert'] instanceof Uint8Array) return { kind: 'revert', proven, ...at }
    if (value['offchainLookup'] instanceof Uint8Array) return { kind: 'lookup', proven, ...at }
    throw new ResolutionError('unavailable', 'your Ethereum nodes answered something Orivon cannot use')
  }
}
