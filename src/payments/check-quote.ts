import type { FacilitatorQuoter } from './facilitator.js'
import { btcRateInBounds } from './fees.js'
import type { AssetRef, Duration, Leg, LegFee, LegRequest, NetworkCost, Stopper } from './types.js'
import { CUSTODIES, MECHANISMS, STOPPERS, sameAsset } from './types.js'
import { isUnits, MAX_UNITS } from './units.js'

export type DropReason = 'malformed' | 'wrong-pair' | 'below-asked' | 'expired' | 'unknown-mechanism' | 'bad-value' | 'quoter-failed' | 'fee-unreadable'

export const DROP_REASONS: readonly DropReason[] = ['malformed', 'wrong-pair', 'below-asked', 'expired', 'unknown-mechanism', 'bad-value', 'quoter-failed', 'fee-unreadable']

export interface QuoteLimits {
  /** A quote is trusted for this long at most, whatever its `expiresAt` says. */
  readonly maxQuoteLifetimeMs: number
}

const MAX_SECONDS = 365 * 24 * 3600
/** The most bytes the data output of a Bitcoin payment carries, so no quote can have more reserved for. */
export const MAX_DATA_BYTES = 80
/** The most contracts a leg names, and the longest each is. */
const MAX_CONTRACTS = 8
const MAX_TIMELOCK_BLOCKS = 1_000_000
const MAX_TEXT = 300
const MAX_SHORT_TEXT = 64
const PROTOCOL_MECHANISMS: readonly string[] = ['shield', 'unshield', 'transfer']
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/

type Checked = { readonly leg: Leg } | { readonly drop: DropReason }

const drop = (reason: DropReason): Checked => ({ drop: reason })

export function readText(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.length <= max && !CONTROL.test(value) ? value : undefined
}

export function readAsset(value: unknown): AssetRef | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { code, asset } = value as Record<string, unknown>
  const readCode = readText(code, MAX_SHORT_TEXT)
  const readName = readText(asset, MAX_SHORT_TEXT)
  return readCode === undefined || readName === undefined || readCode === '' || readName === '' ? undefined : { code: readCode, asset: readName }
}

export function readFee(value: unknown): LegFee | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { asset, amount } = value as Record<string, unknown>
  const feeAsset = readAsset(asset)
  return feeAsset !== undefined && typeof amount === 'bigint' && amount >= 0n && amount <= MAX_UNITS ? { asset: feeAsset, amount } : undefined
}

/** What a quoter says the network charges on top of the input; `null` when it says something that is not a cost, `undefined` when it says nothing. The rate is held to the bound a Bitcoin payment is built under. */
export function readNetworkCost(value: unknown): NetworkCost | null | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'object' || value === null) return null
  const { kind, asset, amount, rate, dataBytes, contractAmount } = value as Record<string, unknown>
  if (kind === 'bitcoin') {
    const data = dataBytes === undefined || (typeof dataBytes === 'number' && Number.isInteger(dataBytes) && dataBytes >= 0 && dataBytes <= MAX_DATA_BYTES)
    return btcRateInBounds(rate as number) && data ? { kind, rate: rate as number, ...(dataBytes === undefined ? {} : { dataBytes: dataBytes as number }) } : null
  }
  const gasAsset = readAsset(asset)
  const inUnits = (units: unknown): units is bigint => typeof units === 'bigint' && units >= 0n && units <= MAX_UNITS
  // The amount for a contract payee is never below the one for an account: a quote cannot make the planner reserve less by naming it.
  const contract = contractAmount === undefined || (inUnits(contractAmount) && inUnits(amount) && contractAmount >= amount)
  return kind === 'gas' && gasAsset !== undefined && inUnits(amount) && contract ? { kind, asset: gasAsset, amount, ...(contractAmount === undefined ? {} : { contractAmount: contractAmount as bigint }) } : null
}

/** The contracts a quote named, as text; `null` when it says something that is not a short list of them, `undefined` when it says nothing. */
function readNamed (value: unknown): readonly string[] | null | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > MAX_CONTRACTS) return null
  return value.every((entry) => readText(entry, MAX_SHORT_TEXT) !== undefined) ? (value as string[]).slice() : null
}

export function readDuration(value: unknown): Duration | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { expected, worst } = value as Record<string, unknown>
  const inRange = (seconds: unknown): seconds is number => typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0 && seconds <= MAX_SECONDS
  return inRange(expected) && inRange(worst) && expected <= worst ? { expected, worst } : undefined
}

export function readStoppers(value: unknown): readonly Stopper[] | undefined {
  if (!Array.isArray(value) || value.length > STOPPERS.length) return undefined
  return value.every((entry) => STOPPERS.includes(entry as Stopper)) ? (value as Stopper[]).slice() : undefined
}

/**
 * Checks one leg a quoter answered against the request it was asked and builds the leg the planner
 * keeps. The provider is the quoter's origin, never a field of the answer, and nothing of the answer
 * is kept beyond the fields read here.
 */
export function checkQuotedLeg(raw: unknown, request: LegRequest, quoter: FacilitatorQuoter, now: number, limits: QuoteLimits): Checked {
  try {
    if (typeof raw !== 'object' || raw === null) return drop('malformed')
    const answer = raw as Record<string, unknown>
    const from = readAsset(answer['from'])
    const to = readAsset(answer['to'])
    if (from === undefined || to === undefined) return drop('malformed')
    if (!sameAsset(from, request.from) || !sameAsset(to, request.to)) return drop('wrong-pair')
    const mechanism = answer['mechanism']
    if (typeof mechanism !== 'string' || !MECHANISMS.includes(mechanism as never) || !quoter.mechanisms.includes(mechanism as never)) return drop('unknown-mechanism')
    const input = answer['input']
    const output = answer['output']
    if (!isUnits(input) || !isUnits(output)) return drop('bad-value')
    if (output < request.amount) return drop('below-asked')
    const expiresAt = answer['expiresAt']
    if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return drop('malformed')
    if (expiresAt <= now) return drop('expired')
    const fee = readFee(answer['fee'])
    const duration = readDuration(answer['duration'])
    const custody = answer['custody']
    const whoCanStop = readStoppers(answer['whoCanStop'])
    const ifItFails = readText(answer['ifItFails'], MAX_TEXT)
    const network = readNetworkCost(answer['network'])
    const networkFee = answer['networkFee'] === undefined ? undefined : readFee(answer['networkFee']) ?? null
    const timelock = answer['timelockBlocks']
    const rate = answer['rate']
    const protocol = answer['protocol']
    const target = answer['target']
    const contracts = readNamed(answer['contracts'])
    if (fee === undefined || duration === undefined || whoCanStop === undefined || ifItFails === undefined) return drop('malformed')
    if (typeof custody !== 'string' || !CUSTODIES.includes(custody as never)) return drop('malformed')
    if (network === null || networkFee === null || contracts === null) return drop('malformed')
    if (timelock !== undefined && !(typeof timelock === 'number' && Number.isSafeInteger(timelock) && timelock >= 0 && timelock <= MAX_TIMELOCK_BLOCKS)) return drop('malformed')
    if (rate !== undefined && readText(rate, MAX_SHORT_TEXT) === undefined) return drop('malformed')
    if (protocol !== undefined && (readText(protocol, MAX_SHORT_TEXT) === undefined || protocol === '' || !PROTOCOL_MECHANISMS.includes(mechanism))) return drop('malformed')
    if (target !== undefined && readText(target, 128) === undefined) return drop('malformed')
    const custodyKind = custody as Leg['custody']
    const leg: Leg = {
      from,
      to,
      mechanism: mechanism as Leg['mechanism'],
      input,
      output,
      fee,
      ...(network === undefined ? {} : { network }),
      ...(networkFee === undefined ? {} : { networkFee }),
      ...(rate === undefined ? {} : { rate: rate as string }),
      expiresAt: Math.min(expiresAt, now + limits.maxQuoteLifetimeMs),
      duration,
      custody: custodyKind,
      ifItFails,
      ...(protocol === undefined ? {} : { protocol: protocol as string }),
      ...(target === undefined ? {} : { target: target as string }),
      ...(contracts === undefined ? {} : { contracts }),
      facilitator: quoter.id,
      provider: quoter.origin,
      score: 'not-rated',
      inputs: { custody: custodyKind, timelockBlocks: timelock === undefined ? null : (timelock as number), whoCanStop },
    }
    return { leg }
  } catch {
    return drop('malformed')
  }
}
