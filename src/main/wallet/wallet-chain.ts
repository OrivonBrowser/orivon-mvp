// The chain `window.ethereum` tells a page it is on: the one the wallet's Ethereum reads answer to `chainId`, which is the chain
// `ETH_0_1` signs for and `ETH_NET_0_1` sends on. It is read as the wallet and for no site, so a page that holds no connection is told the
// same as one that does, and no node learns which site asked.
import { MAINNET } from '../../wallet/compat/eip1193.js'

/** A read that has not answered by now says nothing: the page is told the chain last read, so a node that is starting never holds a page's first request. */
export const CHAIN_READ_MS = 3_000
/** One read serves every ask within this time, so a page that asks in a loop cannot make the wallet's reads one per ask. */
export const CHAIN_FRESH_MS = 3_000

export interface WalletChainDeps {
  /** One read of `chainId` through the wallet's Ethereum reads, ended by `signal`. */
  readonly read: (signal: AbortSignal) => Promise<unknown>
  readonly now: () => number
}

const isChain = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0

/**
 * The chain now. A read that fails or answers nothing a chain can be keeps the chain last read; before any read answered it is mainnet,
 * the chain of the node the browser ships, which is what the reads fall back to when no other node answers.
 */
export function createWalletChain (deps: WalletChainDeps): () => Promise<number> {
  let known: number | undefined
  let triedAt: number | undefined
  let reading: Promise<number> | undefined

  async function read (): Promise<number> {
    try {
      const answer = await deps.read(AbortSignal.timeout(CHAIN_READ_MS))
      if (isChain(answer)) known = answer
    } catch {
      // The node did not answer: the chain stays what it was.
    }
    triedAt = deps.now()
    return known ?? MAINNET
  }

  return async () => {
    if (triedAt !== undefined && deps.now() - triedAt < CHAIN_FRESH_MS) return known ?? MAINNET
    reading ??= read().finally(() => { reading = undefined })
    return await reading
  }
}
