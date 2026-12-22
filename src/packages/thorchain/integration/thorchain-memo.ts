// The memo of a swap, built by the browser and never taken from the node that quoted it. The node's own memo is only read back and compared:
// a node that names another destination, a refund address, an affiliate or another asset is a node the swap is not made through.

import { parseMemo } from './router.js'
import { toChecksumAddress, parseAddress } from '../../../wallet/sign-payloads/eth-address.js'
import type { ThorAsset } from './thorchain-assets.js'

/** How far the price may move against the person between the quote and the swap, in basis points. The limit of the memo is the quote's output less this much. *Provisional*. */
export const SLIPPAGE_BPS = 100n
const BPS = 10_000n

/** The least a swap may pay out, written in the memo: THORChain refunds a swap whose output would fall below it. */
export const limitOf = (expectedOut: bigint): bigint => expectedOut * (BPS - SLIPPAGE_BPS) / BPS

/** The expected output whose limit is at least `limit`. */
export const expectedFor = (limit: bigint): bigint => (limit * BPS + (BPS - SLIPPAGE_BPS) - 1n) / (BPS - SLIPPAGE_BPS)

/** The longest memo a Bitcoin output carries. */
export const MAX_OP_RETURN_BYTES = 80

/** The destination as the memo writes it: an Ethereum address in its EIP-55 form, a Bitcoin address as given. */
export function memoDestination (to: ThorAsset, destination: string): string {
  if (to.chain === 'BTC') return destination
  const bytes = parseAddress(destination)
  return bytes === null ? destination : toChecksumAddress(bytes)
}

/** `=:ASSET:DESTINATION:LIMIT`, with no affiliate and no streaming. */
export function swapMemo (to: ThorAsset, destination: string, limit: bigint): string {
  return `=:${to.memoNotation}:${memoDestination(to, destination)}:${limit.toString()}`
}

const sameDestination = (to: ThorAsset, a: string, b: string): boolean => to.chain === 'ETH' ? a.toLowerCase() === b.toLowerCase() : a === b

/** Whether the asset a memo writes (a nickname, the short form or the whole contract) is `to`. */
function sameAsset (to: ThorAsset, written: string): boolean {
  if (written === to.notation || written === to.memoNotation) return true
  if (to.kind !== 'token') return false
  // A short form is a tail of the contract: it counts only when it is the tail of this one.
  const match = /^ETH\.([A-Z0-9]{2,20})-(?:0X)?([0-9A-F]{4,40})$/.exec(written)
  return match !== null && match[1] === to.token?.symbol && (to.token?.contract.slice(2).toUpperCase().endsWith(match[2] ?? '*') ?? false)
}

/** Why the node's memo is not the swap asked for, or undefined when it names the same asset and destination and nothing besides. */
export function memoMismatch (nodeMemo: string, to: ThorAsset, destination: string): string | undefined {
  const read = parseMemo(nodeMemo)
  if (read.kind !== 'swap') return 'the node wrote a memo that is not a plain swap'
  if (!sameAsset(to, read.asset)) return 'the node wrote a memo for another asset'
  if (!sameDestination(to, read.destination, memoDestination(to, destination))) return 'the node wrote a memo for another destination'
  if (read.affiliate !== '' || (read.affiliateBps !== null && read.affiliateBps > 0n)) return 'the node wrote a memo with an affiliate'
  if (read.refund !== '') return 'the node wrote a memo with a refund address that was not asked for'
  return undefined
}

/** The text a data output carries (`OP_RETURN` and one push), or null for any other script. */
export function dataOutputText (script: Uint8Array): string | null {
  const direct = script[0] === 0x6a && script.length >= 2 && (script[1] ?? 0) <= 75 && script.length === 2 + (script[1] ?? 0)
  const pushed = script[0] === 0x6a && script[1] === 0x4c && script.length === 3 + (script[2] ?? 0)
  if (!direct && !pushed) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(script.subarray(direct ? 2 : 3))
  } catch {
    return null
  }
}
