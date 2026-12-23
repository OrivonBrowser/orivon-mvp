// The reading of several transactions confirmed once, over their unsigned bytes: what they are together, the worst risk among them and whom to rate. The requests come in chunks, so
// what has been read is carried from one call to the next as text (`soFar`), and every answer reads everything so far: the last is the reading of all. A batch is read as a storage
// plan when it is storage and nothing else and carries no conditions, else as a series. Of what a caller says, only the risk the caller rates a step at reaches the reading beside the bytes.
import type { CryptoFacts } from '../../../wallet/crypto.js'
import { parseCreateFile, parseChunkCreation, ETHFS_CHAINS, ETHFS_FACTORY, ETHFS_FILE_STORE } from '../../coin-lib/eth/decoders/ethfs.js'
import { clip, shortAddress } from '../../coin-lib/eth/eth-facts.js'
import type { FactRow } from '../../coin-lib/eth/eth-facts.js'
import { readEthPayload } from '../../coin-lib/eth/eth-decoder.js'
import { chainName, chargesDataFee, nativeAmount, nativeFee } from '../../coin-lib/eth/eth-known.js'
import { toChecksumAddress } from '../../coin-lib/sign-payloads/eth-address.js'
import { ETH_PAYLOAD_TAGS } from '../../coin-lib/sign-payloads/eth.js'
import { parseUnsignedTransaction } from '../../coin-lib/sign-payloads/eth-transaction.js'
import { MAX_PLAN_STEPS } from './asks.js'
import { withCautions, withDangers } from './facts.js'
import { screenEth, subjectsOf, worstRisk } from './risk.js'
import type { Risk, Subject } from './risk.js'

/** A network fee at or above this many wei (0.1 of the coin) is called out. */
const HIGH_FEE = 10n ** 17n
const FILES_SHOWN_CHARS = 150
const NAMES_SHOWN = 3
const MAX_NAME_CARRIED = 512
const MAX_SUBJECTS = 4
/** The longest text carried between calls: the standard's own bound. */
export const MAX_SO_FAR = 262_144

const BALANCE_SHORT = 'Your balance may not cover every step'
const BALANCE_UNREAD = 'Your balance could not be read, so the sheet cannot say whether it covers every step'
const SENT: FactRow = { label: 'Sent', value: 'By your browser, one after another, each when the one before is in a block' }

/** What one step adds to the whole, as text: bigints in decimal. */
interface Step {
  readonly chain: string
  readonly nonce: string
  readonly gas: string
  readonly cap: string
  readonly value: string
  readonly to: string | null
  readonly kind: 'chunk' | 'file' | 'other'
  readonly name?: string
}

export interface SoFar {
  /** The address every step is signed from, set by the first chunk. */
  readonly from: string
  readonly steps: readonly Step[]
  readonly risk: Risk
  /** Dangers only the asking site makes worth saying. */
  readonly dangers: readonly string[]
  /** The warnings of the steps' own readings. */
  readonly warnings: readonly string[]
  /** Whom to rate, or null once a step names nobody or there are more than the browser takes: then none is rated. */
  readonly subjects: readonly Subject[] | null
}

export const EMPTY: SoFar = { from: '', steps: [], risk: 'low', dangers: [], warnings: [], subjects: [] }

export function decodeSoFar (text: string): SoFar | null {
  try {
    const read = JSON.parse(text) as SoFar
    return typeof read.from === 'string' && Array.isArray(read.steps) && Array.isArray(read.dangers) && Array.isArray(read.warnings) && typeof read.risk === 'string' ? read : null
  } catch {
    return null
  }
}

function stepKind (to: string, value: bigint, data: Uint8Array): { readonly kind: Step['kind'], readonly name?: string } {
  if (to.toLowerCase() === ETHFS_FILE_STORE.toLowerCase()) {
    const call = value === 0n ? parseCreateFile(data) : null
    return call === null ? { kind: 'other' } : { kind: 'file', name: call.filename.slice(0, MAX_NAME_CARRIED) }
  }
  return { kind: to.toLowerCase() === ETHFS_FACTORY.toLowerCase() && value === 0n && parseChunkCreation(data) !== null ? 'chunk' : 'other' }
}

/** `state` with `payloads` after it (`rated` gives each one's risk from the one its bytes give), or null when one is no readable transaction, the chains differ, the nonces do not rise by one, or there are more than a batch holds. */
export function addSteps (state: SoFar, payloads: readonly Uint8Array[], origin: string | undefined, rated: (at: number, screened: Risk) => Risk = (_at, screened) => screened): SoFar | null {
  if (state.steps.length + payloads.length > MAX_PLAN_STEPS) return null
  const steps = [...state.steps]
  let { risk, subjects } = state
  const dangers = new Set(state.dangers)
  const warnings = new Set(state.warnings)
  for (const [at, payload] of payloads.entries()) {
    const tx = payload[0] === ETH_PAYLOAD_TAGS['eth-transaction'] ? parseUnsignedTransaction(payload.subarray(1)) : null
    const reading = tx === null ? null : readEthPayload(payload)
    const screening = screenEth('eth-transaction', payload, origin)
    if (tx === null || reading === null || screening === null) return null
    const before = steps[steps.length - 1]
    if (before !== undefined && (tx.chainId !== BigInt(before.chain) || tx.nonce !== BigInt(before.nonce) + 1n)) return null
    const to = tx.to === null ? null : toChecksumAddress(tx.to)
    steps.push({
      chain: tx.chainId.toString(),
      nonce: tx.nonce.toString(),
      gas: tx.gasLimit.toString(),
      cap: tx.maxFeePerGas.toString(),
      value: tx.value.toString(),
      to,
      ...(to === null ? { kind: 'other' } : stepKind(to, tx.value, tx.data))
    })
    risk = worstRisk([risk, rated(at, screening.risk)])
    for (const warning of screening.warnings) dangers.add(warning)
    for (const warning of reading.warnings) warnings.add(warning)
    const named = subjectsOf(screening)
    if (subjects !== null) {
      const all = new Map([...subjects, ...named].map((each) => [each.id, each]))
      subjects = named.length === 0 || all.size > MAX_SUBJECTS ? null : [...all.values()]
    }
  }
  return { from: state.from, steps, risk, dangers: [...dangers], warnings: [...warnings], subjects }
}

const grouped = (value: bigint): string => value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
const sum = (steps: readonly Step[], of: (step: Step) => bigint): bigint => steps.reduce((total, step) => total + of(step), 0n)
const DATA_FEE: FactRow = { label: 'Data fee', value: 'Extra: this network charges for the data these carry on top of the fee above, and the sheet cannot say how much' }

function filesRow (names: readonly string[]): FactRow {
  const shown: string[] = []
  let used = 0
  for (const name of names.slice(0, NAMES_SHOWN)) {
    const quoted = `"${clip(name, 60, true).text}"`
    if (shown.length > 0 && used + quoted.length > FILES_SHOWN_CHARS) break
    shown.push(quoted)
    used += quoted.length + 2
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

/** Whether every step creates a data contract or registers a file, none sends a value, at least one registers a file and the chain has those contracts. */
export const isStorage = (steps: readonly Step[]): boolean =>
  steps.every((step) => step.kind !== 'other' && step.value === '0') && steps.some((step) => step.kind === 'file') && ETHFS_CHAINS.has(BigInt(steps[0]?.chain ?? '0'))

/** The reading of a storage plan sent from `from`. */
function planFacts (steps: readonly Step[], from: string, warnings: readonly string[]): CryptoFacts {
  const chain = BigInt((steps[0] as Step).chain)
  const first = BigInt((steps[0] as Step).nonce)
  const gas = sum(steps, (step) => BigInt(step.gas))
  const fee = sum(steps, (step) => BigInt(step.gas) * BigInt(step.cap))
  const names = steps.flatMap((step) => step.name === undefined ? [] : [step.name])
  const chunks = steps.filter((step) => step.kind === 'chunk').length
  const destinations = [...new Set(steps.map((step) => step.to as string))]
  const count = steps.length
  const rows: FactRow[] = [{ label: 'Network', value: chainName(chain) }, { label: 'From', value: from }]
  rows.push({ label: 'To', value: destinations.length === 1 ? (destinations[0] as string) : destinations.map(shortAddress).join(', ') })
  rows.push(filesRow(names))
  // The sheet cuts the list of names, so the folder all of them sit under is said apart: no hidden name is outside it.
  if (names.length > NAMES_SHOWN) {
    const folder = commonFolder(names)
    rows.push({ label: 'All under', value: folder === '' ? 'no common folder' : `"${clip(folder, 60, true).text}"` })
  }
  rows.push({ label: 'Transactions', value: `${count.toString()} (${chunks.toString()} data, ${names.length.toString()} file${names.length === 1 ? '' : 's'})` })
  rows.push({ label: 'Gas', value: `up to ${grouped(gas)} in all` })
  const dataFee = chargesDataFee(chain)
  rows.push({ label: 'Fee', value: `up to ${nativeFee(chain, fee)} in all${dataFee ? ' for gas' : ''}` })
  if (dataFee) rows.push(DATA_FEE)
  rows.push({ label: 'Nonces', value: count === 1 ? first.toString() : `${first.toString()} to ${(first + BigInt(count - 1)).toString()}` })
  rows.push({ label: 'Kept', value: 'Public and for ever: anyone can read it and it cannot be removed' }, SENT)
  const facts: CryptoFacts = {
    headline: `Store ${String(names.length)} file${names.length === 1 ? '' : 's'} on EthFS with ${String(count)} transaction${count === 1 ? '' : 's'}`,
    rows,
    chips: []
  }
  return withCautions(facts, fee >= HIGH_FEE && !warnings.includes('The network fee is very high') ? [...warnings, 'The network fee is very high'] : warnings)
}

/** What the steps are together, and the most they can cost in wei: every step's gas limit at its fee cap, and every amount it sends. */
function seriesFacts (steps: readonly Step[], from: string): { readonly facts: CryptoFacts, readonly most: bigint } {
  const chain = BigInt((steps[0] as Step).chain)
  const first = BigInt((steps[0] as Step).nonce)
  const gas = sum(steps, (step) => BigInt(step.gas))
  const fee = sum(steps, (step) => BigInt(step.gas) * BigInt(step.cap))
  const value = sum(steps, (step) => BigInt(step.value))
  const count = steps.length
  const dataFee = chargesDataFee(chain)
  const rows: FactRow[] = [{ label: 'Network', value: chainName(chain) }, { label: 'From', value: from }, { label: 'Steps', value: String(count) }, { label: 'Gas', value: `up to ${grouped(gas)} in all` }]
  if (value > 0n) rows.push({ label: 'Amount', value: nativeAmount(chain, value) })
  rows.push({ label: 'Fee', value: `up to ${nativeFee(chain, fee)} in all${dataFee ? ' for gas' : ''}` })
  // On a rollup the data of every transaction is charged apart from its gas, so the most the series can cost is a bound of the gas and the amounts alone, and the sheet says what it leaves out.
  if (dataFee) rows.push(DATA_FEE)
  rows.push({ label: 'Most it can cost', value: nativeFee(chain, fee + value) })
  rows.push({ label: 'Nonces', value: count === 1 ? first.toString() : `${first.toString()} to ${(first + BigInt(count - 1)).toString()}` })
  return { facts: { headline: count === 1 ? 'Send 1 transaction' : `Send ${String(count)} transactions in a row`, rows, chips: [] }, most: fee + value }
}

/** The reading of everything read so far. `balance` answers what the sender holds, or null when it cannot be read; it is asked for a series alone. */
export async function factsSoFar (state: SoFar, conditions: boolean, balance: () => Promise<bigint | null>): Promise<CryptoFacts> {
  const { from } = state
  if (!conditions && isStorage(state.steps)) return withDangers(planFacts(state.steps, from, state.warnings), state.dangers)
  const { facts, most } = seriesFacts(state.steps, from)
  const held = await balance()
  return withDangers(withCautions(facts, held === null ? [BALANCE_UNREAD] : held < most ? [BALANCE_SHORT] : []), state.dangers)
}
