// Reads a call to THORChain's router: the deposit that starts a swap. The router takes a memo, free text that says what the swap pays out
// and to whom, so a call is read to the end: the destination, the price limit, any affiliate and its fee, and the expiry. Only the router
// pinned for the chain is read; the same bytes sent to any other contract read as an unknown call. Pure, and imports nothing but noble
// and its siblings, because the main process loads it as a decoder.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { toChecksumAddress } from '../../sign-payloads/eth-address.js'
import { chainName, knownToken, nativeAmount } from '../eth-known.js'
import { formatUnits, quoted, shortAddress, utcTime, visible } from '../eth-facts.js'
import type { EthReading, FactRow } from '../eth-facts.js'
import { pinnedTokensOf } from '../tokens.js'

export interface PinnedRouter {
  readonly chainId: number
  /** EIP-55. */
  readonly contract: string
  /** Where the address was taken from, for whoever audits the table. */
  readonly source: string
}

/** The routers the browser reads and deposits to, one per chain. A router THORChain moves to is a change here, never a value a node says. */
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
  // THORChain reads a memo only up to a bar, so what stands after one is not said to hold.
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
    memo = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(body.subarray(headBytes + WORD, headBytes + WORD + size))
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

/** What an asset notation is to a person: the symbol of a coin or a pinned token, or null when the browser does not know it. */
function assetName (chainId: number, notation: string): { symbol: string, decimals: number } | null {
  if (notation === 'BTC.BTC') return { symbol: 'BTC', decimals: 8 }
  if (notation === 'ETH.ETH') return { symbol: 'ETH', decimals: 18 }
  const match = /^ETH\.([A-Z0-9]{2,20})-(?:0X)?([0-9A-F]{4,40})$/.exec(notation)
  if (match === null) return null
  const found = pinnedTokensOf(chainId).filter((token) => token.symbol === match[1] && token.contract.slice(2).toUpperCase().endsWith(match[2] ?? '*'))
  const only = found.length === 1 ? found[0] : undefined
  return only === undefined ? null : { symbol: only.symbol, decimals: only.decimals }
}

const MAX_SHOWN = 120
const NO_PROTECTION = 'No price protection: the swap pays out whatever the pool gives, at any price'

function swapRows (memo: SwapMemo, chainId: number, name: { symbol: string, decimals: number } | null): { rows: FactRow[], warnings: string[] } {
  const rows: FactRow[] = [{ label: 'Pays out', value: name === null ? visible(memo.asset) : name.symbol }]
  const warnings: string[] = []
  // The memo is the page's text: its rows wear labels outside the shell's own, and the text is quoted so it cannot pass for a fact.
  rows.push({ label: 'Memo destination', value: memo.destination === '' ? 'the address that deposits' : quoted(memo.destination, MAX_SHOWN) })
  if (memo.refund !== '') rows.push({ label: 'Refund to', value: quoted(memo.refund, MAX_SHOWN) })
  if (memo.limit === null || memo.limit === 0n) {
    rows.push({ label: 'Price limit', value: 'none' })
    warnings.push(NO_PROTECTION)
  } else {
    // A limit is in THORChain's eight decimals whatever the asset; an asset the browser does not know is left in those units.
    rows.push({ label: 'Price limit', value: `at least ${formatUnits(memo.limit, THORCHAIN_DECIMALS)} ${name?.symbol ?? 'of the asset'}` })
  }
  if (memo.streaming) rows.push({ label: 'Swap', value: 'split into smaller swaps over time' })
  if (memo.affiliate !== '' || (memo.affiliateBps !== null && memo.affiliateBps > 0n)) {
    // Several affiliates may be listed with one fee, which each of them takes.
    const count = memo.affiliate.split('/').length
    const bps = memo.affiliateBps ?? 0n
    const all = `${formatUnits(bps * BigInt(count), 2)}% of the swap`
    const fee = memo.affiliateBps === null ? 'with no fee written' : count > 1 ? `${formatUnits(bps, 2)}% each, ${all} in all` : all
    rows.push({ label: 'Affiliate', value: `${memo.affiliate === '' ? 'none named' : quoted(memo.affiliate, MAX_SHOWN)}, ${fee}` })
    if (bps > 0n) warnings.push(count > 1 ? `${count.toString()} affiliates take ${all} in all` : `An affiliate takes ${all}`)
  }
  if (name === null) warnings.push(`The browser does not know ${visible(memo.asset)} on ${chainName(chainId)}`)
  return { rows, warnings }
}

function headlineOf (amount: string, memo: SwapMemo, name: { symbol: string } | null): string {
  const asset = name === null ? 'an asset the browser does not know' : name.symbol
  return memo.destination === ''
    ? `Deposit ${amount} to THORChain for ${asset} back to the address that deposits`
    : `Deposit ${amount} to THORChain for ${asset} to the destination in the memo`
}

/**
 * What a call to the router pinned for `chainId` says, or null for any other contract, selector or arguments. `value` is the Ether the
 * transaction carries: for the coin the router deposits what is sent, whatever the amount argument says.
 */
export function readThorchainRouterCall (contract: string, chainId: bigint, data: Uint8Array, value: bigint): EthReading | null {
  if (!isPinnedRouter(chainId, contract) || data.length < 4) return null
  const deposit = readRouterDeposit(data)
  if (deposit === null) return null
  const id = Number(chainId)
  const token = deposit.asset === null ? undefined : knownToken(chainId, deposit.asset)
  // The router hands the deposit to the vault the call names, and nothing in the request tells a THORChain vault from an address the page chose.
  const warnings: string[] = [`The coins go to ${shortAddress(deposit.vault)}; nothing in this request shows it is a THORChain vault`]
  const deposited = deposit.asset === null ? value : deposit.amount
  if (deposit.asset === null && value !== deposit.amount) warnings.push(`The call writes ${deposit.amount.toString()} wei but sends ${value.toString()}: the router deposits what is sent`)
  if (deposit.asset !== null && value > 0n) warnings.push('The call also sends Ether, which the router refuses')
  if (deposit.asset !== null && token === undefined) warnings.push('This token is not one the browser knows, so the amount is in its smallest unit')
  const amount = deposit.asset === null ? nativeAmount(chainId, deposited) : token === undefined ? `${deposited.toString()} (smallest units) of the token at ${shortAddress(deposit.asset)}` : `${formatUnits(deposited, token.decimals)} ${token.symbol}`
  const memo = parseMemo(deposit.memo)
  const rows: FactRow[] = [
    { label: 'Network', value: chainName(chainId) },
    { label: 'Vault', value: deposit.vault },
    ...(deposit.asset === null ? [] : [{ label: 'Token', value: token === undefined ? deposit.asset : `${token.symbol} (${deposit.asset})` }]),
    { label: 'Amount', value: amount }
  ]
  const expiry: FactRow[] = deposit.expiration === null ? [] : [{ label: 'Valid until', value: utcTime(deposit.expiration) }]
  if (memo.kind === 'swap') {
    const name = assetName(id, memo.asset)
    const swap = swapRows(memo, id, name)
    return { kind: 'contract-call', contract, chainId: id, spender: deposit.vault, headline: headlineOf(amount, memo, name), rows: [...rows, ...swap.rows, ...expiry], warnings: [...warnings, ...swap.warnings] }
  }
  return {
    kind: 'contract-call', contract, chainId: id, spender: deposit.vault,
    headline: `Deposit ${amount} to THORChain with a ${quoted(memo.action, 16)} memo`,
    rows: [...rows, { label: 'Memo', value: quoted(memo.text, MAX_SHOWN) }, ...expiry],
    warnings: [...warnings, 'The browser cannot say what this memo does with the deposit']
  }
}
