// What a swap's leg keeps: the note the browser stores before anything is signed and hands back to `status`. It holds where the
// swap pays out and the least it pays, and for an Ethereum deposit what the router must show it took. It holds nothing whose
// disclosure moves coins. A version once written is read for ever; a note this version cannot read ends no leg.
import type { ThorChain } from './thorchain-assets.js'

export const KEEP_VERSION = 't1'
export const MAX_KEEP = 2048

/** What the destination chain must show for the leg to be done. */
export interface KeptPayout {
  readonly chain: ThorChain
  readonly kind: 'bitcoin' | 'ether' | 'token'
  readonly to: string
  /** THORChain's notation of the asset, in capitals. */
  readonly asset: string
  /** The token contract, EIP-55; a token only. */
  readonly token?: string
  /** The least the payout may be, in units of the asset on its own chain, as decimal text. */
  readonly min: string
}

/** What an Ethereum deposit's receipt must log for the router to have taken it. */
export interface KeptDeposit {
  readonly vault: string
  /** The token contract; null for Ether. */
  readonly asset: string | null
  readonly amount: string
  readonly router: string
}

export interface Keep {
  /** The chain the deposit is made on. */
  readonly source: ThorChain
  readonly payout: KeptPayout
  /** The satoshis of a Bitcoin deposit, which a refund is held to; absent from a note written without it. */
  readonly sent?: string
  /** Present for an Ethereum deposit. */
  readonly deposit?: KeptDeposit
}

export function writeKeep (keep: Keep): string {
  return `${KEEP_VERSION}:${JSON.stringify(keep)}`
}

const object = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const ADDRESS = /^[A-Za-z0-9._-]{1,128}$/
const DIGITS = /^\d{1,60}$/
const isText = (value: unknown, pattern: RegExp): value is string => typeof value === 'string' && pattern.test(value)
const isChain = (value: unknown): value is ThorChain => value === 'BTC' || value === 'ETH'

function payoutOf (value: unknown): KeptPayout | undefined {
  const { chain, kind, to, asset, token, min } = object(value) ?? {}
  if (!isChain(chain) || !isText(to, ADDRESS) || !isText(asset, ADDRESS) || !isText(min, DIGITS)) return undefined
  // Bitcoin pays Bitcoin; Ethereum pays Ether or a token, and a token is named exactly when the payout is one.
  if (chain === 'BTC' ? kind !== 'bitcoin' || token !== undefined : kind === 'token' ? !isText(token, ADDRESS) : kind !== 'ether' || token !== undefined) return undefined
  return { chain, kind: kind as KeptPayout['kind'], to, asset, ...(token === undefined ? {} : { token: token as string }), min }
}

function depositOf (value: unknown): KeptDeposit | undefined {
  const { vault, asset, amount, router } = object(value) ?? {}
  if (!isText(vault, ADDRESS) || !isText(router, ADDRESS) || !isText(amount, DIGITS) || (asset !== null && !isText(asset, ADDRESS))) return undefined
  return { vault, asset, amount, router }
}

/** The kept note as written, or null for anything this version does not read. */
export function readKeep (text: unknown): Keep | null {
  if (typeof text !== 'string' || text.length > MAX_KEEP || !text.startsWith(`${KEEP_VERSION}:`)) return null
  let parsed: unknown
  try { parsed = JSON.parse(text.slice(KEEP_VERSION.length + 1)) } catch { return null }
  const { source, payout, deposit, sent } = object(parsed) ?? {}
  const paid = payoutOf(payout)
  if (!isChain(source) || paid === undefined || paid.chain === source) return null
  if (source === 'BTC') {
    if (deposit !== undefined || (sent !== undefined && !isText(sent, DIGITS))) return null
    return { source, payout: paid, ...(sent === undefined ? {} : { sent }) }
  }
  const taken = depositOf(deposit)
  return taken === undefined ? null : { source, payout: paid, deposit: taken }
}
