// The web3:// client's view of Ethereum, put over `ETH_NET_0_1_READONLY` as the call being answered was handed it (`context.use`), so each
// read is filed under the call that needed it and runs on that call's grants and deadline. Nothing here names a node: the person's own
// nodes answer, in the person's order. An offchain lookup is never asked for: the channel sets `ccipRead` false for every integration, and
// a lookup that comes back is a revert like any other.
import type { CodeHandle, OrivonUse } from '../contracts/index.js'
import { ChainError } from '../protocols/web3/chain.js'
import type { ChainCall, ChainReason, Web3Chain } from '../protocols/web3/chain.js'
import { ETHEREUM_CODE } from './declaration.js'

const REASONS: Readonly<Record<string, ChainReason>> = { timeout: 'timeout', limit: 'limit', invalid: 'invalid' }

/** What a failed call of a code means to a read: a deadline or a rate bound is its own, a refused shape is `invalid`, and anything else (no node, a revoked grant) is `unavailable`. */
export function chainFailure (error: unknown): ChainError {
  if (error instanceof ChainError) return error
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return new ChainError(typeof code === 'string' ? REASONS[code] ?? 'unavailable' : 'unavailable', typeof code === 'string' ? `the Ethereum read failed: ${code}` : 'the Ethereum read failed', error)
}

const quantity = (block: number): string => `0x${block.toString(16)}`

function isBytes (value: unknown): value is Uint8Array {
  return value instanceof Uint8Array
}

export interface EthereumReads {
  /** `ETH_NET_0_1_READONLY` as the call being answered was handed it. */
  readonly use: OrivonUse
}

/** The `Web3Chain` of one call. The handle is asked for once, when the first read needs it. A read whose `signal` has fired is not sent. */
export function chainOver ({ use }: EthereumReads): Web3Chain {
  let opened: Promise<CodeHandle> | undefined
  const handle = async (): Promise<CodeHandle> => {
    opened ??= (async () => {
      let found: CodeHandle | null
      try {
        found = await use(ETHEREUM_CODE)
      } catch (error) {
        throw chainFailure(error)
      }
      if (found === null) throw new ChainError('unavailable', 'no Ethereum node is set to answer')
      return found
    })()
    return await opened
  }

  const stopIfWithdrawn = (signal: AbortSignal | undefined): void => {
    if (signal?.aborted === true) throw new ChainError('unavailable', 'the read is no longer wanted')
  }

  async function ask (fn: string, args: readonly unknown[], signal: AbortSignal | undefined): Promise<unknown> {
    stopIfWithdrawn(signal)
    const reads = await handle()
    stopIfWithdrawn(signal)
    const read = reads[fn]
    if (typeof read !== 'function') throw new ChainError('unavailable', `the Ethereum node does not answer ${fn}`)
    try {
      return await (read as (...given: unknown[]) => Promise<unknown>)(...args)
    } catch (error) {
      throw chainFailure(error)
    }
  }

  const wrong = (what: string): ChainError => new ChainError('badAnswer', `the Ethereum node answered ${what} in a shape web3:// cannot read`)

  return {
    async block (options) {
      // The newest block the node calls safe is a block a reorganisation has not taken back; a node with no such block gives the latest.
      try {
        const safe = await ask('getBlock', ['safe'], options?.signal)
        const number = typeof safe === 'object' && safe !== null ? (safe as { number?: unknown }).number : undefined
        if (typeof number === 'number' && Number.isSafeInteger(number) && number >= 0) return number
      } catch (error) {
        if (error instanceof ChainError && error.reason === 'timeout') throw error
      }
      const latest = await ask('blockNumber', [], options?.signal)
      if (typeof latest !== 'number') throw wrong('a block number')
      return latest
    },

    async call ({ to, data, block, signal }): Promise<ChainCall> {
      const answer = await ask('call', [{ to, data }, quantity(block), { ccipRead: false }], signal)
      if (typeof answer !== 'object' || answer === null) throw wrong('a call')
      const { data: value, revert, offchainLookup } = answer as { data?: unknown, revert?: unknown, offchainLookup?: unknown }
      if (isBytes(value)) return { data: value }
      if (isBytes(revert)) return { revert }
      // An offchain lookup the node was told not to follow is the revert data that names its servers; the reader reads it as that.
      if (isBytes(offchainLookup)) return { revert: offchainLookup }
      throw wrong('a call')
    },

    async getCode ({ address, block, signal }) {
      const code = await ask('getCode', [address, quantity(block)], signal)
      if (!isBytes(code)) throw wrong('the code of an address')
      return code
    }
  }
}
