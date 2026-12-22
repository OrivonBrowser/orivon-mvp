// What a site asked of `sendSeries` and `sendPlan`, read into steps, or null when its shape is not one the wallet will build: another field, a bad address or quantity, no step, too
// many, or more data than a plan carries. A step names a destination, data, an amount and a gas limit, never a nonce, a fee or a sender. Pure.
import { MAX_GAS } from '../../../wallet/eth/eth-code.js'
import { parseAddress, toChecksumAddress } from '../../../wallet/sign-payloads/eth-address.js'

/** The most transactions of a series, and the most conditions of one step, which the sheet has room for. */
export const MAX_SERIES_STEPS = 8
export const MAX_STEP_CHECKS = 4
/** The most transactions of a plan, and the most data they carry in all. */
export const MAX_PLAN_STEPS = 256
export const MAX_PLAN_DATA_BYTES = 960_000
const MAX_DATA_BYTES = 65_536
const MAX_CHECK_BYTES = 4096
const MIN_GAS = 21_000
const UINT256_MAX = (1n << 256n) - 1n
const QUANTITY = /^0x[0-9a-fA-F]{1,64}$/

const SERIES_FIELDS: ReadonlySet<string> = new Set(['chainId', 'title', 'steps'])
const PLAN_FIELDS: ReadonlySet<string> = new Set(['chainId', 'steps'])
const SERIES_STEP_FIELDS: ReadonlySet<string> = new Set(['to', 'data', 'value', 'gas', 'label', 'checks'])
const PLAN_STEP_FIELDS: ReadonlySet<string> = new Set(['to', 'data', 'gas'])
const CHECK_FIELDS: ReadonlySet<string> = new Set(['to', 'data', 'result'])

/** One condition of a step: the call and the exact bytes it must answer. */
export interface Condition {
  readonly to: string
  readonly data: Uint8Array
  readonly result: Uint8Array
}

export interface SeriesStep {
  readonly to: string
  readonly toBytes: Uint8Array
  readonly data: Uint8Array
  readonly value: bigint
  readonly valueText: string | undefined
  /** The site's, or undefined for the wallet to estimate. */
  readonly gas: number | undefined
  readonly label: string | undefined
  readonly checks: readonly Condition[]
}

export interface SeriesAsk {
  readonly chainId: number
  readonly title: string | undefined
  readonly steps: readonly SeriesStep[]
}

export interface PlanStep {
  readonly to: string
  readonly data: Uint8Array
  readonly gas: number
}

export interface PlanAsk {
  readonly chainId: number
  readonly steps: readonly PlanStep[]
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array)
const onlyFields = (value: Record<string, unknown>, allowed: ReadonlySet<string>): boolean => Object.keys(value).every((key) => allowed.has(key))
const bytesWithin = (value: unknown, max: number): value is Uint8Array => value instanceof Uint8Array && value.length <= max
const isGas = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= MIN_GAS && value <= MAX_GAS
const isChain = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1

export function conditionOf (value: unknown): Condition | null {
  if (!isRecord(value) || !onlyFields(value, CHECK_FIELDS)) return null
  const to = parseAddress(value['to'])
  const { data, result } = value
  if (to === null || !bytesWithin(data, MAX_CHECK_BYTES) || data.length < 4 || !bytesWithin(result, MAX_CHECK_BYTES)) return null
  return { to: toChecksumAddress(to), data, result }
}

function seriesStepOf (value: unknown): SeriesStep | null {
  if (!isRecord(value) || !onlyFields(value, SERIES_STEP_FIELDS)) return null
  const to = parseAddress(value['to'])
  const { data, value: amount, gas, label, checks } = value
  if (to === null || (data !== undefined && !bytesWithin(data, MAX_DATA_BYTES))) return null
  if (amount !== undefined && !(typeof amount === 'string' && QUANTITY.test(amount) && BigInt(amount) <= UINT256_MAX)) return null
  if (gas !== undefined && !isGas(gas)) return null
  if (label !== undefined && typeof label !== 'string') return null
  if (checks !== undefined && !(Array.isArray(checks) && checks.length <= MAX_STEP_CHECKS)) return null
  const read = (checks ?? []).map(conditionOf)
  if (read.some((check) => check === null)) return null
  return { to: toChecksumAddress(to), toBytes: to, data: data ?? new Uint8Array(), value: amount === undefined ? 0n : BigInt(amount), valueText: amount, gas, label, checks: read as Condition[] }
}

export function seriesAskOf (ask: unknown): SeriesAsk | null {
  if (!isRecord(ask) || !onlyFields(ask, SERIES_FIELDS)) return null
  const { chainId, title, steps } = ask
  if (!isChain(chainId) || (title !== undefined && typeof title !== 'string')) return null
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > MAX_SERIES_STEPS) return null
  const read = steps.map(seriesStepOf)
  return read.some((step) => step === null) ? null : { chainId, title, steps: read as SeriesStep[] }
}

function planStepOf (value: unknown): PlanStep | null {
  if (!isRecord(value) || !onlyFields(value, PLAN_STEP_FIELDS)) return null
  const to = parseAddress(value['to'])
  const { data, gas } = value
  if (to === null || (data !== undefined && !bytesWithin(data, MAX_DATA_BYTES)) || !isGas(gas)) return null
  return { to: toChecksumAddress(to), data: data ?? new Uint8Array(), gas }
}

export function planAskOf (ask: unknown): PlanAsk | null {
  if (!isRecord(ask) || !onlyFields(ask, PLAN_FIELDS)) return null
  const { chainId, steps } = ask
  if (!isChain(chainId) || !Array.isArray(steps) || steps.length === 0 || steps.length > MAX_PLAN_STEPS) return null
  const read = steps.map(planStepOf)
  if (read.some((step) => step === null)) return null
  const built = read as PlanStep[]
  return built.reduce((sum, step) => sum + step.data.length, 0) > MAX_PLAN_DATA_BYTES ? null : { chainId, steps: built }
}
