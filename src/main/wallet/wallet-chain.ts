// The number a chain says that a door tells a page nobody connected (`page-door-quiet.ts`): for `window.ethereum` the chain the wallet's Ethereum reads answer to `chainId`,
// which is the one `ETH_0_1` signs for and `ETH_NET_0_1` sends on. It is read as the wallet and for no site, so a page that holds no connection is told the
// same as one that does, and no node learns which site asked.
import { fail } from '../../broker/errors.js'

/** The first read has the time `chainId` itself is declared to take (`ETH_NET_0_1`): the node may still be starting, and a page is not told a chain that was only guessed. */
export const FIRST_CHAIN_READ_MS = 15_000
/** A later read that has not answered by now says nothing: the page is told the chain last read, so a slow node never holds a page's request. */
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
 * The chain now. A read that fails or answers nothing a chain can be keeps the chain last read; before any read answered there is none to
 * keep, and the answer is `unavailable` rather than a chain no node said.
 */
export function createWalletChain (deps: WalletChainDeps): () => Promise<number> {
  let known: number | undefined
  let triedAt: number | undefined
  let reading: Promise<number> | undefined

  const chain = (): number => {
    if (known === undefined) throw fail('unavailable', 'the chain of the wallet is not known yet')
    return known
  }

  async function read (): Promise<number> {
    try {
      const answer = await deps.read(AbortSignal.timeout(known === undefined ? FIRST_CHAIN_READ_MS : CHAIN_READ_MS))
      if (isChain(answer)) known = answer
    } catch {
      // The node did not answer: the chain stays what it was.
    }
    triedAt = deps.now()
    return chain()
  }

  return async () => {
    if (triedAt !== undefined && deps.now() - triedAt < CHAIN_FRESH_MS) return chain()
    reading ??= read().finally(() => { reading = undefined })
    return await reading
  }
}
