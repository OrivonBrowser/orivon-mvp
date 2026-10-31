// The site-info popover's reach into the wallet: the address rows of the Uses page, the choice of address, and the mark a switch
// leaves. The wallet is read through `../wallet/connect-hook.ts`, which finds the running one at each use; none, or one that is slow
// or fails, leaves the popover without an address row and never without the rest of the page.
import type { Broker } from '../../broker/broker-contracts.js'
import { isWalletConnectCode } from '../../wallet/policy/connect-policy.js'
import { walletSite } from '../wallet/connect-hook.js'
import type { WalletUseRow } from '../wallet/site-wallet.js'
import type { AddressPick } from '../wallet/site-choice.js'
import type { CodeUseRow } from './site-uses.js'

/** The longest the popover waits for the Account to spell an address (a keyring may be asking to be unlocked). */
const ROWS_WAIT_MS = 3_000

async function within<T> (work: Promise<T>, ms: number, otherwise: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<T>((resolve) => { timer = setTimeout(() => { resolve(otherwise) }, ms) })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

/** A row for each wallet code the site holds a group of. */
export async function walletRowsFor (origin: string, uses: readonly CodeUseRow[]): Promise<readonly WalletUseRow[]> {
  const codes = uses.filter((row) => row.on && isWalletConnectCode(row.code)).map((row) => row.code)
  if (codes.length === 0) return []
  return await within(walletSite.rows(origin, codes).catch((error: unknown): readonly WalletUseRow[] => { console.error('[site-info] the wallet rows could not be read:', error); return [] }), ROWS_WAIT_MS, [])
}

/**
 * The person moved a switch of the Uses page. Off leaves the mark that keeps a Level 4 site from connecting again by itself; on takes it away
 * once nothing of the code is left to ask (a group still off is still to be asked, and the mark stays).
 */
export function walletSwitched (broker: Broker, origin: string, code: string, on: boolean): void {
  if (!isWalletConnectCode(code)) return
  if (on && broker.use.plan(origin, [code]).unasked) return
  walletSite.switched(origin, code, on)
}

/** Moves the site's address for one wallet code, for the origin the popover was built for. */
export async function chooseWalletAddress (origin: string, display: string, code: string, pick: AddressPick): Promise<'ok' | 'refused'> {
  return await walletSite.choose(origin, display, code, pick)
}
