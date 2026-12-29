// The answer side of EIP-5792 as this browser serves it: a batch of calls runs as a series of transactions, one after another, never atomically. The id a site is
// given for a batch, and the status the browser's record of the series is told as, in the codes and the shape of EIP-5792. Pure: the receipts are read by the caller.
import { bytesOfHex, CALLS_VERSION, hexOfBytes, hexOfNumber, internalError } from './eip1193.js'

/** The status codes of EIP-5792 a series can come to. Only the categories the EIP defines are used. */
const PENDING = 100
const CONFIRMED = 200
const OFFCHAIN_FAILURE = 400
const REVERTED = 500
const PARTLY_REVERTED = 600

const MAX_ID_BYTES = 64

/** The id a site is given for the series it started: the bytes of the series' own id, in hexadecimal as EIP-5792's ids are. */
export const callsIdOf = (seriesId: string): string => hexOfBytes(new TextEncoder().encode(seriesId))

/** The id of the series an id this browser gave names, or undefined for any other string. */
export function seriesIdOf (callsId: string): string | undefined {
  if (!/^0x(?:[0-9a-f]{2})+$/.test(callsId) || callsId.length > 2 + 2 * MAX_ID_BYTES) return undefined
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytesOfHex(callsId))
  } catch {
    return undefined
  }
  // Whatever the browser gives a series is printable ASCII: an id with a control character in it is not one it gave.
  return /^[\x21-\x7e]+$/.test(text) && callsIdOf(text) === callsId ? text : undefined
}

type Fields = Readonly<Record<string, unknown>>

interface StepRecord {
  readonly state: string
  readonly hash: string | null
  readonly block: number | null
  readonly reason: string | null
}

interface SeriesRecord {
  readonly state: string
  readonly chainId: number
  readonly steps: readonly StepRecord[]
}

const STATES: ReadonlySet<string> = new Set(['sending', 'done', 'failed', 'cancelled', 'stopping'])

function stepOf (value: unknown): StepRecord {
  if (typeof value !== 'object' || value === null) throw internalError()
  const { state, hash, block, reason } = value as Fields
  if (typeof state !== 'string' || !(hash === null || typeof hash === 'string') || !(block === null || (typeof block === 'number' && Number.isSafeInteger(block) && block >= 0)) || !(reason === null || typeof reason === 'string')) throw internalError()
  return { state, hash, block, reason }
}

function recordOf (value: unknown): SeriesRecord {
  if (typeof value !== 'object' || value === null) throw internalError()
  const { state, chainId, steps } = value as Fields
  if (typeof state !== 'string' || !STATES.has(state) || typeof chainId !== 'number' || !Number.isSafeInteger(chainId) || chainId < 1 || !Array.isArray(steps)) throw internalError()
  return { state, chainId, steps: (steps as unknown[]).map(stepOf) }
}

/** A step is in a chain's block when the record holds both its hash and its block: it mined, or it reverted there. */
const inChain = (step: StepRecord): step is StepRecord & { readonly hash: string } => step.hash !== null && step.block !== null

/** The steps whose receipts `callsStatusOf` needs, in the order of the steps: the ones a block holds. */
export function includedSteps (record: unknown): readonly { readonly at: number, readonly hash: string }[] {
  return recordOf(record).steps.flatMap((step, at) => inChain(step) ? [{ at, hash: step.hash }] : [])
}

/**
 * The code of a series: pending while it goes on, confirmed when every step is in a block and succeeded. A series that ended otherwise is a chain-rules failure when a step
 * reverted (500 when no step before it succeeded, 600 when one did) and an offchain failure when none is in a block (400); one that stopped after steps succeeded is 600, the
 * code for a batch some of whose changes are on chain.
 */
function statusOf (record: SeriesRecord): number {
  if (record.state === 'sending' || record.state === 'stopping') return PENDING
  if (record.state === 'done') return CONFIRMED
  const succeeded = record.steps.some((step) => step.state === 'mined')
  if (record.steps.some((step) => step.reason === 'reverted')) return succeeded ? PARTLY_REVERTED : REVERTED
  return succeeded ? PARTLY_REVERTED : OFFCHAIN_FAILURE
}

/** A receipt as EIP-5792 lists it: a strict subset of what a node answers, with only the logs of this transaction. */
function receiptOf (value: unknown, step: StepRecord & { readonly hash: string }): Fields | null {
  if (value === null) return null
  if (typeof value !== 'object') throw internalError()
  const { transactionHash, blockHash, blockNumber, status, gasUsed, logs } = value as Fields
  if (typeof transactionHash !== 'string' || typeof blockHash !== 'string' || typeof blockNumber !== 'string' || typeof gasUsed !== 'string' || !Array.isArray(logs)) throw internalError()
  if (transactionHash.toLowerCase() !== step.hash.toLowerCase()) return null
  const read = (logs as unknown[]).map((log) => {
    if (typeof log !== 'object' || log === null) throw internalError()
    const { address, topics, data } = log as Fields
    if (typeof address !== 'string' || typeof data !== 'string' || !Array.isArray(topics) || !topics.every((topic) => typeof topic === 'string')) throw internalError()
    return { address, topics: topics as string[], data }
  })
  // A node that leaves the status out is read as the record reads the step.
  return { logs: read, status: typeof status === 'string' ? status : step.reason === 'reverted' ? '0x0' : '0x1', blockHash, blockNumber, gasUsed, transactionHash }
}

/**
 * The answer of `wallet_getCallsStatus` for a series' record. `receipts` are the node's answers for `includedSteps(record)`, in that order, in the form `readResult('receipt')` gives
 * them (null for one the node cannot show). While the node cannot show the receipt of a step the record says a block holds, the batch is pending, so a final status never comes
 * with fewer receipts than the steps in a block.
 */
export function callsStatusOf (id: string, record: unknown, receipts: readonly unknown[]): Fields {
  const series = recordOf(record)
  const included = series.steps.flatMap((step) => inChain(step) ? [step] : [])
  if (receipts.length !== included.length) throw internalError()
  const shown = receipts.flatMap((receipt, at) => {
    const read = receiptOf(receipt, included[at] as StepRecord & { readonly hash: string })
    return read === null ? [] : [read]
  })
  return { version: CALLS_VERSION, id, chainId: hexOfNumber(series.chainId), status: shown.length === included.length ? statusOf(series) : PENDING, atomic: false, receipts: shown }
}
