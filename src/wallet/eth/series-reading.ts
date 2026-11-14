// The browser's own words for a series a site asked it to send after one confirmation: the totals the sheet leads with, read from the unsigned bytes of every
// step, and one line for each condition a step carries. The steps are read apart (by the decoder, `sign-series.ts`); this is what they are together, and nothing a
// caller says reaches it but the bytes it is given. Durable, pure, and imports nothing but noble and its siblings.
import { parseAddress, toChecksumAddress } from '../sign-payloads/eth-address.js'
import { ETH_PAYLOAD_TAGS } from '../sign-payloads/eth.js'
import { parseUnsignedTransaction } from '../sign-payloads/eth-transaction.js'
import type { EthTransaction } from '../sign-payloads/eth-transaction.js'
import { shortAddress } from './eth-facts.js'
import type { FactRow } from './eth-facts.js'
import { chainName, chargesDataFee, nativeAmount, nativeFee } from './eth-known.js'

export interface SeriesTotals {
  readonly rows: readonly FactRow[]
  /** The most the series can cost in wei: every step's gas limit at its fee cap, and every amount it sends. */
  readonly mostWei: bigint
}

const grouped = (value: bigint): string => value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/** `1,000` for a gas limit, as the sheet writes one. */
export const groupedGas = (gas: bigint | number): string => grouped(BigInt(gas))

/**
 * What `payloads` (the payloads of unsigned transactions, as the Crypto hands them to the Account) are together, sent from `from`: null when any is not a readable
 * transaction, the chains differ, or the nonces do not rise by one from the first.
 */
export function readSeriesTotals (payloads: readonly Uint8Array[], from: string): SeriesTotals | null {
  const steps: EthTransaction[] = []
  for (const payload of payloads) {
    const tx = payload[0] === ETH_PAYLOAD_TAGS['eth-transaction'] ? parseUnsignedTransaction(payload.subarray(1)) : null
    if (tx === null) return null
    steps.push(tx)
  }
  const first = steps[0]
  if (first === undefined) return null
  for (const [at, tx] of steps.entries()) if (tx.chainId !== first.chainId || tx.nonce !== first.nonce + BigInt(at)) return null
  const gas = steps.reduce((sum, tx) => sum + tx.gasLimit, 0n)
  const fee = steps.reduce((sum, tx) => sum + tx.gasLimit * tx.maxFeePerGas, 0n)
  const value = steps.reduce((sum, tx) => sum + tx.value, 0n)
  const count = steps.length
  const last = first.nonce + BigInt(count - 1)
  const dataFee = chargesDataFee(first.chainId)
  const rows: FactRow[] = [
    { label: 'Network', value: chainName(first.chainId) },
    { label: 'From', value: from },
    { label: 'Steps', value: String(count) },
    { label: 'Gas', value: `up to ${grouped(gas)} in all` }
  ]
  if (value > 0n) rows.push({ label: 'Amount', value: nativeAmount(first.chainId, value) })
  rows.push({ label: 'Fee', value: `up to ${nativeFee(first.chainId, fee)} in all${dataFee ? ' for gas' : ''}` })
  // On a rollup the data of every transaction is charged apart from its gas, so the most the series can cost is a bound of the gas and the amounts alone, and the sheet says what it leaves out.
  if (dataFee) rows.push({ label: 'Data fee', value: 'Extra: this network charges for the data these carry on top of the fee above, and the sheet cannot say how much' })
  rows.push({ label: 'Most it can cost', value: nativeFee(first.chainId, fee + value) })
  rows.push({ label: 'Nonces', value: count === 1 ? first.nonce.toString() : `${first.nonce.toString()} to ${last.toString()}` })
  return { rows, mostWei: fee + value }
}

/** The reads a condition is most often made of, by selector; any other is named by its selector alone. */
const KNOWN_READS: ReadonlyMap<string, string> = new Map([
  ['70a08231', 'balanceOf(address)'],
  ['6352211e', 'ownerOf(uint256)'],
  ['dd62ed3e', 'allowance(address,address)'],
  ['18160ddd', 'totalSupply()'],
  ['081812fc', 'getApproved(uint256)'],
  ['e985e9c5', 'isApprovedForAll(address,address)'],
  ['313ce567', 'decimals()'],
  ['8da5cb5b', 'owner()'],
  ['02571be3', 'owner(bytes32)'],
  ['0178b8bf', 'resolver(bytes32)'],
  ['3b3b57de', 'addr(bytes32)'],
  ['5c975abb', 'paused()'],
  ['7ecebe00', 'nonces(address)']
])

const hex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
const shortHex = (bytes: Uint8Array): string => hex(bytes).length <= 12 ? `0x${hex(bytes)}` : `0x${hex(bytes).slice(0, 4)}...${hex(bytes).slice(-4)}`
const zero = (bytes: Uint8Array): boolean => bytes.every((byte) => byte === 0)

/** What a condition's exact answer reads as: the signer's own address, another address, a number, or the bytes themselves. */
function answerWords (result: Uint8Array, signer: Uint8Array | null): string {
  if (result.length === 0) return 'nothing'
  if (result.length !== 32) return `${shortHex(result)} (${String(result.length)} bytes)`
  const padded = zero(result.subarray(0, 12))
  const address = result.subarray(12)
  if (padded && signer !== null && hex(address) === hex(signer)) return `your address, ${shortAddress(toChecksumAddress(address))}`
  // A word with its high twenty-four bytes empty is a number a person can read; one with twelve is an address.
  if (padded && zero(result.subarray(12, 24))) return grouped(BigInt(`0x${hex(result.subarray(24))}`))
  if (padded) return `the address ${shortAddress(toChecksumAddress(address))}`
  return shortHex(result)
}

export interface CheckWordsInput {
  /** The contract the condition reads, as 0x and 40 digits. */
  readonly to: string
  readonly data: Uint8Array
  readonly result: Uint8Array
}

/** The sheet's line for one condition of a step, in the browser's words: what is read, where, and the exact answer the step waits for. */
export function checkWords (check: CheckWordsInput, signer: string): string {
  const target = parseAddress(check.to)
  const where = target === null ? check.to : shortAddress(toChecksumAddress(target))
  const selector = hex(check.data.subarray(0, 4))
  const read = KNOWN_READS.get(selector) ?? `the call 0x${selector}`
  return `Sent only if ${read} on ${where} still answers ${answerWords(check.result, parseAddress(signer))}`
}
