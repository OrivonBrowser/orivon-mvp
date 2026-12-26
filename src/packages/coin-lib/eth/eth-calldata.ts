// Reads the call a transaction makes to a contract, for the few functions that move or hand over tokens. Every one of
// them takes only fixed-size arguments, so the data is the selector and one 32-byte word per argument. A contract runs a
// call that has more, or whose address or flag words carry stray bits, and an older one reads words the data leaves out as
// zeros, so those are read as the contract reads them and said. Selectors are computed from the signatures below.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { toChecksumAddress } from '../sign-payloads/eth-address.js'
import { chainName, knownToken, PERMIT2 } from './eth-known.js'
import { allowedUntil, formatUnits, LAST_DATE, noEndDate, shortAddress, utcTime } from './eth-facts.js'
import type { EthReading, FactRow } from './eth-facts.js'

/** An allowance at or above this is read as having no limit, whatever the token: it is the largest a 96-bit token holds, and a false positive errs toward the warning. */
export const UNLIMITED_AMOUNT = (1n << 96n) - 1n
/** No pinned token has a supply of a trillion whole tokens, so an allowance of that many is no limit either. */
const PINNED_UNLIMITED_DIGITS = 12

/** The amount from which an allowance of the token at `contract` is read as having no limit. */
export function unlimitedFrom (chainId: bigint, contract: string): bigint {
  const token = knownToken(chainId, contract)
  const pinned = token === undefined ? UNLIMITED_AMOUNT : 10n ** BigInt(token.decimals + PINNED_UNLIMITED_DIGITS)
  return pinned < UNLIMITED_AMOUNT ? pinned : UNLIMITED_AMOUNT
}

const WORD = 32

interface CallContext {
  /** The contract the transaction calls, EIP-55. */
  readonly contract: string
  readonly chainId: bigint
}

type Word = bigint
type Reader = (words: readonly Word[], context: CallContext) => EthReading | null

const address = (word: Word): string => toChecksumAddress(Uint8Array.from(word.toString(16).padStart(40, '0').match(/../g) ?? [], (pair) => Number.parseInt(pair, 16)))
const isAddress = (word: Word): boolean => word < (1n << 160n)

function amountText (context: CallContext, amount: bigint): { text: string, known: boolean } {
  const token = knownToken(context.chainId, context.contract)
  return token === undefined ? { text: `${amount.toString()} (smallest units)`, known: false } : { text: `${formatUnits(amount, token.decimals)} ${token.symbol}`, known: true }
}

function tokenRows (context: CallContext): FactRow[] {
  const token = knownToken(context.chainId, context.contract)
  return [{ label: 'Token', value: token === undefined ? context.contract : `${token.symbol} (${context.contract})` }]
}

const tokenName = (context: CallContext): string => knownToken(context.chainId, context.contract)?.symbol ?? `the token at ${shortAddress(context.contract)}`
const isUnknownToken = (context: CallContext): boolean => knownToken(context.chainId, context.contract) === undefined
const unknownTokenWarning = (context: CallContext): string[] => isUnknownToken(context) ? ['This token is not one the browser knows, so the amount is in its smallest unit'] : []

/**
 * ERC-20 and ERC-721 share the selectors of `transferFrom` and `approve`, so a contract the browser does not know may be an NFT collection whose "amount" is a token number.
 * One warning says both and does not repeat the number, which the line already shows: a second long warning pushes the security rows off the line.
 */
const MAY_BE_NFT = 'This token is not one the browser knows: the amount is in its smallest unit, or, if it is an NFT collection, the number of the token it sends'
const MAY_BE_NFT_APPROVAL = 'This token is not one the browser knows: the amount is in its smallest unit, or, if it is an NFT collection, the number of the token it hands over'
const nftZeroWarning = (who: string): string => `If this contract is an NFT collection, this hands ${who} token number 0`

function sendReading (context: CallContext, to: Word, amount: Word, from?: Word): EthReading | null {
  if (!isAddress(to) || (from !== undefined && !isAddress(from))) return null
  const { text } = amountText(context, amount)
  const rows: FactRow[] = [{ label: 'Network', value: chainName(context.chainId) }, ...tokenRows(context), { label: 'To', value: address(to) }, { label: 'Amount', value: text }]
  if (from !== undefined) rows.push({ label: 'Taken from', value: address(from) })
  const mayBeNft = from !== undefined && isUnknownToken(context)
  const warnings = mayBeNft ? [MAY_BE_NFT] : unknownTokenWarning(context)
  return { kind: 'token-transfer', headline: `Send ${text} to ${shortAddress(address(to))}`, rows, warnings, contract: context.contract, ...(mayBeNft ? { severe: true as const } : {}) }
}

/** `set` replaces the allowance of a contract that may be an NFT collection (approve); `permit` is ERC-20 only; `add` adds to the allowance (increaseAllowance), so zero changes nothing. */
type ApprovalMode = 'set' | 'add' | 'permit'

function nftReading (context: CallContext, from: Word, to: Word, id: Word): EthReading | null {
  if (!isAddress(to) || !isAddress(from)) return null
  const rows: FactRow[] = [
    { label: 'Network', value: chainName(context.chainId) }, { label: 'Collection', value: context.contract }, { label: 'To', value: address(to) },
    { label: 'Token id', value: id.toString() }, { label: 'Taken from', value: address(from) }
  ]
  return { kind: 'token-transfer', headline: `Send token #${id.toString()} of ${shortAddress(context.contract)} to ${shortAddress(address(to))}`, rows, warnings: [], contract: context.contract }
}

function approvalReading (context: CallContext, mode: ApprovalMode, spender: Word, amount: Word, extra: readonly FactRow[] = []): EthReading | null {
  if (!isAddress(spender)) return null
  const who = address(spender)
  const rows: FactRow[] = [{ label: 'Network', value: chainName(context.chainId) }, ...tokenRows(context), { label: 'Spender', value: who }, ...extra]
  if (mode === 'add' && amount === 0n) return null
  if (amount === 0n) {
    if (knownToken(context.chainId, context.contract) !== undefined || mode === 'permit') return { kind: 'revoke', headline: `Stop ${shortAddress(who)} from spending ${tokenName(context)}`, rows, warnings: [], spender: who, contract: context.contract }
    return {
      kind: 'approval', headline: `Set what ${shortAddress(who)} may spend of ${tokenName(context)} to 0`, rows, spender: who, contract: context.contract,
      warnings: [nftZeroWarning(shortAddress(who))]
    }
  }
  const further = mode === 'add' ? 'a further ' : 'up to '
  if (amount >= unlimitedFrom(context.chainId, context.contract)) {
    return {
      kind: 'approval', unlimited: true, spender: who, contract: context.contract, rows: [...rows, { label: 'Limit', value: 'none' }],
      headline: `Let ${shortAddress(who)} spend all your ${tokenName(context)}, with no limit`,
      warnings: [`Unlimited approval: ${shortAddress(who)} can take every ${tokenName(context)} you hold now or get later`]
    }
  }
  const { text } = amountText(context, amount)
  const warnings = mode === 'set' && isUnknownToken(context) ? [MAY_BE_NFT_APPROVAL] : unknownTokenWarning(context)
  return { kind: 'approval', spender: who, contract: context.contract, headline: `Let ${shortAddress(who)} spend ${further}${text}`, rows: [...rows, { label: 'Limit', value: mode === 'add' ? `${text} more` : text }], warnings }
}

function operatorReading (context: CallContext, operator: Word, approved: Word): EthReading | null {
  if (!isAddress(operator) || approved > 1n) return null
  const who = address(operator)
  const rows: FactRow[] = [{ label: 'Network', value: chainName(context.chainId) }, ...tokenRows(context), { label: 'Operator', value: who }]
  if (approved === 0n) return { kind: 'revoke', headline: `Stop ${shortAddress(who)} from moving your tokens of ${shortAddress(context.contract)}`, rows, warnings: [], spender: who, contract: context.contract }
  return {
    kind: 'approval-for-all', unlimited: true, spender: who, contract: context.contract, rows,
    headline: `Let ${shortAddress(who)} move ALL your tokens of ${shortAddress(context.contract)}`,
    warnings: [`${shortAddress(who)} can take every token you hold from this contract, now or later, and sell it`]
  }
}

function permit2Reading (context: CallContext, [token, spender, amount, expiry]: readonly Word[]): EthReading | null {
  if (token === undefined || spender === undefined || amount === undefined || expiry === undefined || !isAddress(token) || !isAddress(spender) || amount >= 1n << 160n || expiry >= 1n << 48n) return null
  const who = address(spender)
  const subject = address(token)
  const rows: FactRow[] = [
    { label: 'Network', value: chainName(context.chainId) }, { label: 'Token', value: subject }, { label: 'Spender', value: who },
    { label: 'Allowed until', value: allowedUntil(expiry) }
  ]
  const made = (kind: 'approval' | 'revoke', headline: string, warnings: string[], unlimited?: true): EthReading => ({ kind, headline, rows, warnings, spender: who, contract: subject, ...(unlimited === undefined ? {} : { unlimited }) })
  if (amount === 0n) return made('revoke', `Stop ${shortAddress(who)} from spending ${shortAddress(subject)} through Permit2`, [])
  if (amount >= unlimitedFrom(context.chainId, subject)) return made('approval', `Let ${shortAddress(who)} spend all your ${shortAddress(subject)} through Permit2, with no limit`, [`Unlimited approval: ${shortAddress(who)} can take every token of ${shortAddress(subject)} you hold`], true)
  return made('approval', `Let ${shortAddress(who)} spend up to ${amount.toString()} (smallest units) of ${shortAddress(subject)} through Permit2`, expiry > LAST_DATE ? [noEndDate(who)] : [])
}

/** `flag` is the word that is a yes or no. `strict` contracts refuse a stray bit, so one is never read past. */
interface Signature { readonly text: string, readonly words: number, readonly read: Reader, readonly onlyAt?: string, readonly flag?: number, readonly strict?: true }

const SIGNATURES: readonly Signature[] = [
  { text: 'transfer(address,uint256)', words: 2, read: ([to, amount], context) => to === undefined || amount === undefined ? null : sendReading(context, to, amount) },
  { text: 'transferFrom(address,address,uint256)', words: 3, read: ([from, to, amount], context) => from === undefined || to === undefined || amount === undefined ? null : sendReading(context, to, amount, from) },
  { text: 'safeTransferFrom(address,address,uint256)', words: 3, read: ([from, to, id], context) => from === undefined || to === undefined || id === undefined ? null : nftReading(context, from, to, id) },
  { text: 'approve(address,uint256)', words: 2, read: ([spender, amount], context) => spender === undefined || amount === undefined ? null : approvalReading(context, 'set', spender, amount) },
  { text: 'increaseAllowance(address,uint256)', words: 2, read: ([spender, amount], context) => spender === undefined || amount === undefined ? null : approvalReading(context, 'add', spender, amount) },
  { text: 'setApprovalForAll(address,bool)', words: 2, flag: 1, read: ([operator, approved], context) => operator === undefined || approved === undefined ? null : operatorReading(context, operator, approved) },
  {
    text: 'permit(address,address,uint256,uint256,uint8,bytes32,bytes32)', words: 7,
    read: ([, spender, amount, deadline], context) => spender === undefined || amount === undefined || deadline === undefined ? null : approvalReading(context, 'permit', spender, amount, [{ label: 'Deadline', value: utcTime(deadline) }])
  },
  { text: 'approve(address,address,uint160,uint48)', words: 4, onlyAt: PERMIT2, strict: true, read: (words, context) => permit2Reading(context, words) }
]

/** The text of every function this file reads, which `claimed-selectors.ts` holds so that no declaration of a name system's contract can claim one. */
export const KNOWN_CALL_SIGNATURES: readonly string[] = SIGNATURES.map((signature) => signature.text)

const BY_SELECTOR: ReadonlyMap<string, Signature[]> = (() => {
  const table = new Map<string, Signature[]>()
  for (const signature of SIGNATURES) {
    const selector = bytesToHex(keccak_256(new TextEncoder().encode(signature.text)).subarray(0, 4))
    table.set(selector, [...table.get(selector) ?? [], signature])
  }
  return table
})()

/** The selector of calldata as 0x and eight digits, or null when it is shorter than four bytes. */
export function selectorOf (data: Uint8Array): string | null {
  return data.length < 4 ? null : `0x${bytesToHex(data.subarray(0, 4))}`
}

const STRAY_BITS = 'Its arguments are not written as this function writes them'

/** The words of `signature`'s address arguments and of its flag, as a contract that ignores stray bits reads them, and whether any had one. */
function cleaned (signature: Signature, words: readonly Word[]): { words: readonly Word[], stray: boolean } {
  if (signature.strict === true) return { words, stray: false }
  const kinds = signature.text.slice(signature.text.indexOf('(') + 1, -1).split(',')
  const read = words.map((word, at) => at === signature.flag ? (word === 0n ? 0n : 1n) : kinds[at] === 'address' ? BigInt.asUintN(160, word) : word)
  return { words: read, stray: read.some((word, at) => word !== words[at]) }
}

/** What a call to a function this file knows says, or null for any other call, or for a selector with no argument at all. */
export function readKnownCall (contract: string, chainId: bigint, data: Uint8Array): EthReading | null {
  const selector = selectorOf(data)
  if (selector === null) return null
  for (const signature of BY_SELECTOR.get(selector.slice(2)) ?? []) {
    const extra = data.length - 4 - WORD * signature.words
    // A contract that checks the length refuses short data; one that does not reads zeros for what is missing.
    const short = extra < 0
    if ((short && (data.length <= 4 || signature.strict === true)) || (signature.onlyAt !== undefined && signature.onlyAt !== contract)) continue
    const sent = Array.from({ length: signature.words }, (_, index) => BigInt(`0x${bytesToHex(data.subarray(4 + WORD * index, 4 + WORD * (index + 1))).padEnd(2 * WORD, '0')}`))
    const { words, stray: bits } = cleaned(signature, sent)
    const stray = bits || short
    const reading = signature.read(words, { contract, chainId })
    if (reading === null) continue
    const added = [...stray ? [STRAY_BITS] : [], ...extra > 0 ? [`It carries ${extra.toString()} ${extra === 1 ? 'byte' : 'bytes'} after the call that the browser cannot read`] : []]
    return added.length === 0 ? reading : { ...reading, warnings: [...reading.warnings, ...added], ...(stray ? { severe: true as const } : {}) }
  }
  return null
}
