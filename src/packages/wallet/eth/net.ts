// How the Ethereum Crypto reads the chain: `ETH_NET_0_1_READONLY` as the call being answered was handed it (`context.use`), so each read is filed under the call that needed it, runs on
// the Crypto's own grant and inside that call's deadline. Nothing here names a node: the person's own nodes answer, in the person's order. The reads that say the same to every caller for a
// moment (the chain, the fee suggestions, the latest block) are kept for `SHARED_READ_MS`, so a series of transactions prepared one after another shares them, as one prepare does.
import type { CodeHandle, OrivonUse, StandardCode } from '../../../contracts/index.js'
import type { EthNetCall } from '../../../wallet/eth/eth-code.js'
import { ETH_READ_CODE } from '../integration/declaration.js'

/** How long a read that says the same to every caller is kept. */
export const SHARED_READ_MS = 15_000
const MAX_SHARED = 16
const SHARED: ReadonlySet<string> = new Set(['chainId', 'gasPrice', 'maxPriorityFeePerGas', 'feeHistory'])

const isShared = (fn: string, args: readonly unknown[]): boolean => SHARED.has(fn) || (fn === 'getBlock' && args.length === 1 && args[0] === 'latest')

/** A reader of the chain for the calls the host answers: `read(use)` is the `EthNetCall` of one call, whose first read opens the node's handle. */
export function createChainReader (now: () => number = Date.now, code: StandardCode = ETH_READ_CODE): (use: OrivonUse) => EthNetCall {
  const kept = new Map<string, { readonly at: number, readonly value: Promise<unknown> }>()
  return (use) => {
    let opened: Promise<CodeHandle> | undefined
    const handle = async (): Promise<CodeHandle> => {
      opened ??= (async () => {
        const found = await use(code)
        if (found === null) throw new Error('no Ethereum node is set to answer')
        return found
      })()
      return await opened
    }
    const ask = async (fn: string, args: readonly unknown[]): Promise<unknown> => {
      const reads = await handle()
      const read = reads[fn]
      if (typeof read !== 'function') throw new Error(`the Ethereum node does not answer ${fn}`)
      return await (read as (...given: unknown[]) => Promise<unknown>)(...args)
    }
    return async (fn, args) => {
      if (!isShared(fn, args)) return await ask(fn, args)
      const key = `${fn}\n${JSON.stringify(args)}`
      const held = kept.get(key)
      if (held !== undefined && now() - held.at < SHARED_READ_MS) return await held.value
      const value = ask(fn, args)
      kept.set(key, { at: now(), value })
      if (kept.size > MAX_SHARED) kept.delete(kept.keys().next().value as string)
      try {
        return await value
      } catch (error) {
        kept.delete(key)
        throw error
      }
    }
  }
}
