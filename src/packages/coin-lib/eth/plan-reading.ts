// The facts of a series of Ethereum transactions signed after one confirmation: what they are together, read from the unsigned bytes the Account
// will hash, one reading each, and refused unless they are one account's transactions on one chain whose nonces follow one another. The series
// is the sum of what its members say; nothing here is told by a caller. Pure, and imports nothing but noble and its siblings.
import { toChecksumAddress } from '../sign-payloads/eth-address.js'
import { ETH_PAYLOAD_TAGS } from '../sign-payloads/eth.js'
import { parseUnsignedTransaction } from '../sign-payloads/eth-transaction.js'
import type { EthTransaction } from '../sign-payloads/eth-transaction.js'
import { chunkPointerOf, parseChunkCreation, parseCreateFile, ETHFS_CHAINS, ETHFS_FACTORY, ETHFS_FILE_STORE } from './decoders/ethfs.js'
import { clip, shortAddress } from './eth-facts.js'
import type { FactRow } from './eth-facts.js'
import { chainName, chargesDataFee, nativeAmount, nativeFee } from './eth-known.js'
import { readEthPayload } from './eth-decoder.js'

/** A network fee at or above this many wei (0.1 of the coin) is called out. */
const HIGH_FEE = 10n ** 17n
const FILES_SHOWN_CHARS = 150
const NAMES_SHOWN = 3

export interface PlanReading {
  readonly headline: string
  /** What the person is asked to do, finishing 'asks you to'. */
  readonly verb: string
  readonly rows: readonly FactRow[]
  readonly warnings: readonly string[]
  readonly transactions: number
  /** Files whose creation is in the series. */
  readonly files: number
  /**
   * Whether the series is storage and nothing else: on a chain that has the contracts, every transaction creates a data contract through the content-addressed factory or registers a
   * file with the file store, none sends a value, and at least one registers a file. The only series a caller that is not the browser's own is let sign.
   */
  readonly storage: boolean
  /** The address each transaction creates a data contract at, in order, or null for a transaction that creates none: what tells a data contract another transaction created meanwhile from a failure. */
  readonly pointers: readonly (string | null)[]
}

const grouped = (value: bigint): string => value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')

interface Step {
  readonly tx: EthTransaction
  readonly to: string
  readonly kind: 'chunk' | 'file' | 'other'
  readonly filename?: string
}

function stepOf (tx: EthTransaction): Step | null {
  if (tx.to === null) return null
  const to = toChecksumAddress(tx.to)
  if (to.toLowerCase() === ETHFS_FILE_STORE.toLowerCase()) {
    const call = tx.value === 0n ? parseCreateFile(tx.data) : null
    return call === null ? { tx, to, kind: 'other' } : { tx, to, kind: 'file', filename: call.filename }
  }
  if (to.toLowerCase() === ETHFS_FACTORY.toLowerCase()) return { tx, to, kind: tx.value === 0n && parseChunkCreation(tx.data) !== null ? 'chunk' : 'other' }
  return { tx, to, kind: 'other' }
}

function filesRow (names: readonly string[]): FactRow {
  const shown: string[] = []
  let used = 0
  for (const name of names.slice(0, NAMES_SHOWN)) {
    const quotedName = `"${clip(name, 60, true).text}"`
    if (shown.length > 0 && used + quotedName.length > FILES_SHOWN_CHARS) break
    shown.push(quotedName)
    used += quotedName.length + 2
  }
  const more = names.length - shown.length
  return { label: 'Files', value: more > 0 ? `${shown.join(', ')} and ${more.toString()} more` : shown.join(', ') }
}

/** The longest folder every name sits under, with a trailing slash; the empty string when the names share none. */
function commonFolder (names: readonly string[]): string {
  const folders = names.map((name) => name.split('/').slice(0, -1))
  let common = folders[0] ?? []
  for (const folder of folders) {
    let at = 0
    while (at < common.length && at < folder.length && common[at] === folder[at]) at++
    common = common.slice(0, at)
  }
  return common.length === 0 ? '' : `${common.join('/')}/`
}

/**
 * The reading of `payloads` (each a payload of an unsigned transaction, as the Crypto hands it to the Account) sent from `from`; null when any is not
 * a readable transaction to a contract, the chains differ, or the nonces do not rise by one from the first.
 */
export function readEthPlan (payloads: readonly Uint8Array[], from: string): PlanReading | null {
  if (payloads.length === 0) return null
  const steps: Step[] = []
  const warnings = new Set<string>()
  for (const payload of payloads) {
    if (payload[0] !== ETH_PAYLOAD_TAGS['eth-transaction']) return null
    const tx = parseUnsignedTransaction(payload.subarray(1))
    const reading = readEthPayload(payload)
    const step = tx === null ? null : stepOf(tx)
    if (step === null || reading === null) return null
    for (const warning of reading.warnings) warnings.add(warning)
    steps.push(step)
  }
  const first = (steps[0] as Step).tx
  for (const [at, { tx }] of steps.entries()) {
    if (tx.chainId !== first.chainId || tx.nonce !== first.nonce + BigInt(at)) return null
  }
  const gas = steps.reduce((sum, { tx }) => sum + tx.gasLimit, 0n)
  const fee = steps.reduce((sum, { tx }) => sum + tx.gasLimit * tx.maxFeePerGas, 0n)
  const value = steps.reduce((sum, { tx }) => sum + tx.value, 0n)
  if (fee >= HIGH_FEE) warnings.add('The network fee is very high')

  const names = steps.flatMap((step) => step.filename === undefined ? [] : [step.filename])
  const chunks = steps.filter((step) => step.kind === 'chunk').length
  const allEthfs = steps.every((step) => step.kind !== 'other') && names.length > 0
  const destinations = [...new Set(steps.map((step) => step.to))]
  const count = steps.length
  const lastNonce = first.nonce + BigInt(count - 1)

  const rows: FactRow[] = [{ label: 'Network', value: chainName(first.chainId) }, { label: 'From', value: from }]
  rows.push({ label: 'To', value: destinations.length === 1 ? (destinations[0] as string) : destinations.map(shortAddress).join(', ') })
  if (names.length > 0) {
    rows.push(filesRow(names))
    // The sheet cuts the list of names, so the folder all of them sit under is said apart: no hidden name is outside it.
    if (names.length > NAMES_SHOWN) {
      const folder = commonFolder(names)
      rows.push({ label: 'All under', value: folder === '' ? 'no common folder' : `"${clip(folder, 60, true).text}"` })
    }
  }
  rows.push({ label: 'Transactions', value: allEthfs ? `${count.toString()} (${chunks.toString()} data, ${names.length.toString()} file${names.length === 1 ? '' : 's'})` : count.toString() })
  rows.push({ label: 'Gas', value: `up to ${grouped(gas)} in all` })
  if (value > 0n) rows.push({ label: 'Amount', value: nativeAmount(first.chainId, value) })
  // On a rollup the data of every transaction is charged apart from its gas, and grows with the data and with Ethereum's own fee, so the bound is of the gas alone and the sheet says what it leaves out.
  const dataFee = chargesDataFee(first.chainId)
  rows.push({ label: 'Fee', value: `up to ${nativeFee(first.chainId, fee)} in all${dataFee ? ' for gas' : ''}` })
  if (dataFee) rows.push({ label: 'Data fee', value: 'Extra: this network charges for the data these carry on top of the fee above, and the sheet cannot say how much' })
  rows.push({ label: 'Nonces', value: count === 1 ? first.nonce.toString() : `${first.nonce.toString()} to ${lastNonce.toString()}` })
  if (allEthfs) rows.push({ label: 'Kept', value: 'Public and for ever: anyone can read it and it cannot be removed' })

  const files = names.length
  const storage = allEthfs && value === 0n && ETHFS_CHAINS.has(first.chainId)
  return {
    headline: allEthfs ? `Store ${files.toString()} file${files === 1 ? '' : 's'} on EthFS with ${count.toString()} transaction${count === 1 ? '' : 's'}` : `Sign ${count.toString()} transaction${count === 1 ? '' : 's'} in one series`,
    verb: allEthfs ? `store ${files.toString()} file${files === 1 ? '' : 's'} on Ethereum (EthFS)` : `sign ${count.toString()} transactions`,
    rows,
    warnings: [...warnings],
    transactions: count,
    files,
    storage,
    pointers: steps.map((step) => step.kind === 'chunk' ? chunkPointerOf(step.tx.data) : null)
  }
}
