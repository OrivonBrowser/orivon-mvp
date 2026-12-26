// How the Ethereum Crypto reads the chain: `ETH_NET_0_1_READONLY` as the call being answered was handed it (`context.use`), so each read is filed under the call that needed it, runs on
// the Crypto's own grant and inside that call's deadline. Nothing here names a node: the person's own nodes answer, in the person's order. The reads that say the same to every caller for a
// moment (the fee suggestions, the latest block) are kept for `SHARED_READ_MS`, so a series of transactions prepared one after another shares them, as one prepare does. The chain number is kept
// for one call alone: the person can move their nodes to another network at any time, and every kept read is dropped when a call reads another chain.
import type { CodeHandle, OrivonUse, StandardCode } from '../../../contracts/index.js'
import type { EthNetCall } from '../../coin-lib/eth/eth-code.js'
import { ETH_READ_CODE } from '../integration/declaration.js'

/** How long a read that says the same to every caller is kept. */
export const SHARED_READ_MS = 15_000
const MAX_SHARED = 16
const SHARED: ReadonlySet<string> = new Set(['chainId', 'gasPrice', 'maxPriorityFeePerGas', 'feeHistory'])

const isShared = (fn: string, args: readonly unknown[]): boolean => SHARED.has(fn) || (fn === 'getBlock' && args.length === 1 && args[0] === 'latest')

/** A reader of the chain for the calls the host answers: `read(use)` is the `EthNetCall` of one call, whose first read opens the node's handle. */
export function createChainReader (now: () => number = Date.now, code: StandardCode = ETH_READ_CODE): (use: OrivonUse) => EthNetCall {
  const kept = new Map<string, { readonly at: number, readonly value: Promise<unknown> }>()
  let lastChain: unknown
  // By the call's own `use`, so that the readers one call makes share the read.
  const chains = new WeakMap<OrivonUse, typeof kept>()
  return (use) => {
    const ofThisCall: typeof kept = chains.get(use) ?? new Map()
    chains.set(use, ofThisCall)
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
      const store = fn === 'chainId' ? ofThisCall : kept
      const held = store.get(key)
      if (held !== undefined && now() - held.at < SHARED_READ_MS) return await held.value
      const value = ask(fn, args)
      store.set(key, { at: now(), value })
      if (store.size > MAX_SHARED) store.delete(store.keys().next().value as string)
      try {
        const answer = await value
        if (fn === 'chainId') {
          if (lastChain !== undefined && lastChain !== answer) kept.clear()
          lastChain = answer
        }
        return answer
      } catch (error) {
        store.delete(key)
        throw error
      }
    }
  }
}
