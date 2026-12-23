// The chain `window.ethereum` tells a page it is on: the one the person's Ethereum reads answer to `chainId`, which is the chain `ETH_0_1` signs for and `ETH_NET_0_1` sends on.
// The Crypto reads it as itself, never as the page, so a page that holds no connection is told the same as one that does and no node learns which site asked.
import type { OrivonUse } from '../../../../contracts/index.js'
import { ETH_READ_CODE } from '../../integration/declaration.js'

/** One read serves every ask within this time, so a page that asks in a loop cannot make the reads one per ask. */
export const CHAIN_FRESH_MS = 3_000

const unavailable = (): Error & { code: string } => Object.assign(new Error('the chain of the wallet is not known yet'), { code: 'unavailable' })
const isChain = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0

async function readChain (use: OrivonUse): Promise<unknown> {
  const reads = await use(ETH_READ_CODE)
  const read = reads?.['chainId']
  if (typeof read !== 'function') throw unavailable()
  return await (read as () => Promise<unknown>)()
}

/**
 * The chain now. A read that fails or answers nothing a chain can be keeps the chain last read; before any read answered there is none to keep, and the answer is `unavailable`
 * rather than a chain no node said.
 */
export function createChain (now: () => number = Date.now): (use: OrivonUse) => Promise<number> {
  let known: number | undefined
  let triedAt: number | undefined
  let reading: Promise<void> | undefined
  const answer = (): number => {
    if (known === undefined) throw unavailable()
    return known
  }
  return async (use) => {
    if (triedAt === undefined || now() - triedAt >= CHAIN_FRESH_MS) {
      reading ??= (async () => {
        try {
          const found = await readChain(use)
          if (isChain(found)) known = found
        } catch {
          // The node did not answer: the chain stays what it was.
        }
        triedAt = now()
      })().finally(() => { reading = undefined })
      await reading
    }
    return answer()
  }
}
