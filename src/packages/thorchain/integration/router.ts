// What a swap reads of THORChain's router: the router pinned for the chain, the memo of a swap and the arguments of a deposit call.
// Pure functions over text and bytes.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { toChecksumAddress } from '../../coin-lib/sign-payloads/eth-address.js'

export interface PinnedRouter {
  readonly chainId: number
  /** EIP-55. */
  readonly contract: string
  /** Where the address was taken from, for whoever audits the table. */
  readonly source: string
}

/** The routers a swap deposits to, one per chain. A router THORChain moves to is a change here, never a value a node says. */
export const THORCHAIN_ROUTERS: readonly PinnedRouter[] = [
  { chainId: 1, contract: '0xD37BbE5744D730a1d98d8DC97c42F0Ca46aD7146', source: 'THORNode inbound_addresses for ETH, the router field; docs.thorchain.org, Router Addresses' }
]

/** The router pinned for `chainId`, or undefined: a router a node names is not one. */
export const pinnedRouter = (chainId: number | bigint): PinnedRouter | undefined => THORCHAIN_ROUTERS.find((router) => BigInt(router.chainId) === BigInt(chainId))

export const isPinnedRouter = (chainId: number | bigint, address: string): boolean => pinnedRouter(chainId)?.contract.toLowerCase() === address.toLowerCase()

/** THORChain's own unit: eight decimals whatever the asset, which is what a memo's price limit is written in. */
export const THORCHAIN_DECIMALS = 8
/** The longest memo THORChain reads. */
export const MAX_MEMO_BYTES = 250

const NICKNAMES: Readonly<Record<string, string>> = { b: 'BTC.BTC', e: 'ETH.ETH' }
const SWAP_ACTIONS: ReadonlySet<string> = new Set(['=', 's', 'swap'])
const ASSET = /^[A-Za-z0-9]{2,10}\.[A-Za-z0-9]{2,20}(?:-[A-Za-z0-9]{3,64})?$/
const DIGITS = /^\d{1,30}$/
const MAX_BPS = 10_000n

/** What a memo says, when it is a plain swap. */
export interface SwapMemo {
  readonly kind: 'swap'
  /** THORChain's asset notation in capitals (`BTC.BTC`, `ETH.USDC-EB48`), a nickname already spelled out. */
  readonly asset: string
  /** The part before any slash, as written; empty when the funds go back to the address that deposited. */
  readonly destination: string
  /** The part after the slash of `DESTINATION/REFUND`, where a refund goes instead of back to the sender; empty when none is written. */
  readonly refund: string
  /** Units of the asset in THORChain's eight decimals; null when no limit is written, 0n when it is written as 0. */
  readonly limit: bigint | null
  /** The limit is the first part of a `limit/interval/quantity` streaming form. */
  readonly streaming: boolean
  readonly affiliate: string
  readonly affiliateBps: bigint | null
}

export interface OtherMemo {
  readonly kind: 'other'
  /** The first field of the memo, as written. */
  readonly action: string
  readonly text: string
}

export type MemoReading = SwapMemo | OtherMemo

function limitOf (field: string | undefined): { limit: bigint | null, streaming: boolean } | undefined {
  if (field === undefined || field === '') return { limit: null, streaming: false }
  const parts = field.split('/')
  if (parts.length !== 1 && parts.length !== 3) return undefined
  if (!parts.every((part) => DIGITS.test(part))) return undefined
  return { limit: BigInt(parts[0] ?? '0'), streaming: parts.length === 3 }
}

/** The asset notation in capitals, or undefined for anything that is not a layer-one asset (a synth, a trade asset, a pool name). */
export function normalAsset (text: string): string | undefined {
  const nick = NICKNAMES[text]
  if (nick !== undefined) return nick
  return ASSET.test(text) ? text.toUpperCase() : undefined
}

/**
 * The memo as a swap, when it is exactly one: the action `=`, `s` or `swap`, a layer-one asset, a destination (with a refund address after a slash), and at most a limit, an
 * affiliate and its fee in basis points. A memo with more fields (they hand the payout to a contract), a synth or trade asset, or a limit
 * that is not digits is `other`, shown by its action and its text and never as a swap.
 */
export function parseMemo (text: string): MemoReading {
  const fields = text.split(':')
  const action = fields[0] ?? ''
  const other: OtherMemo = { kind: 'other', action, text }
  // THORChain reads a memo only up to a bar.
  if (text.includes('|') || !SWAP_ACTIONS.has(action.toLowerCase()) || fields.length < 3 || fields.length > 6) return other
  const asset = normalAsset(fields[1] ?? '')
  const limit = limitOf(fields[3])
  const bps = fields[5]
  if (asset === undefined || limit === undefined || (bps !== undefined && bps !== '' && !DIGITS.test(bps))) return other
  const affiliateBps = bps === undefined || bps === '' ? null : BigInt(bps)
  if (affiliateBps !== null && affiliateBps > MAX_BPS) return other
  const [destination = '', refund = '', ...extra] = (fields[2] ?? '').split('/')
  if (extra.length > 0) return other
  return { kind: 'swap', asset, destination, refund, limit: limit.limit, streaming: limit.streaming, affiliate: fields[4] ?? '', affiliateBps }
}

/** The two deposits of the router this reader matches, with and without an expiry. */
export const DEPOSIT_SIGNATURES = ['depositWithExpiry(address,address,uint256,string,uint256)', 'deposit(address,address,uint256,string)'] as const

const selectorOf = (signature: string): string => bytesToHex(keccak_256(new TextEncoder().encode(signature)).subarray(0, 4))
const DEPOSIT_WITH_EXPIRY = selectorOf(DEPOSIT_SIGNATURES[0])
const DEPOSIT = selectorOf(DEPOSIT_SIGNATURES[1])

const WORD = 32

const wordAt = (data: Uint8Array, at: number): bigint => BigInt(`0x${bytesToHex(data.subarray(at, at + WORD))}`)
const isAddress = (word: bigint): boolean => word < (1n << 160n)
const addressOf = (word: bigint): string => toChecksumAddress(Uint8Array.from(word.toString(16).padStart(40, '0').match(/../g) ?? [], (pair) => Number.parseInt(pair, 16)))

export interface RouterDeposit {
  readonly vault: string
  readonly asset: string | null
  readonly amount: bigint
  readonly memo: string
  readonly expiration: bigint | null
}

/** The arguments of a deposit call in canonical ABI form, or null: the head, then one string whose length and zero padding are exactly what the standard writes. */
function readDeposit (data: Uint8Array, heads: number, withExpiry: boolean): RouterDeposit | null {
  const headBytes = WORD * heads
  if (data.length < 4 + headBytes + WORD) return null
  const body = data.subarray(4)
  const [vault, asset, amount, offset] = [wordAt(body, 0), wordAt(body, WORD), wordAt(body, 2 * WORD), wordAt(body, 3 * WORD)]
  if (!isAddress(vault) || !isAddress(asset) || offset !== BigInt(headBytes)) return null
  const length = wordAt(body, headBytes)
  if (length > BigInt(MAX_MEMO_BYTES)) return null
  const size = Number(length)
  const padded = Math.ceil(size / WORD) * WORD
  if (body.length !== headBytes + WORD + padded || body.subarray(headBytes + WORD + size).some((byte) => byte !== 0)) return null
  let memo: string
  try {
    memo = new TextDecoder('utf-8', { fatal: true }).decode(body.subarray(headBytes + WORD, headBytes + WORD + size))
  } catch {
    return null
  }
  const expiration = withExpiry ? wordAt(body, 4 * WORD) : null
  return { vault: addressOf(vault), asset: asset === 0n ? null : addressOf(asset), amount, memo, expiration }
}

/** The arguments of a call to `depositWithExpiry` or `deposit`, or null for any other call or for arguments that are not exactly what the standard writes. */
export function readRouterDeposit (data: Uint8Array): RouterDeposit | null {
  if (data.length < 4) return null
  const selector = bytesToHex(data.subarray(0, 4))
  return selector === DEPOSIT_WITH_EXPIRY ? readDeposit(data, 5, true) : selector === DEPOSIT ? readDeposit(data, 4, false) : null
}
