// What an installed facilitator answers (`FACILITATOR_0_2`), read into the values the planner works with. Everything on the wire is text or a plain number:
// amounts are strings of base units, and a field this reader does not know (a `score` among them) is never read. A leg must be for the
// pair that was asked, by a mechanism and between assets the integration declared at install, and its numbers must be inside the
// bounds below. A leg is paid by calls, on Ethereum, to the contracts it names, by one Bitcoin deposit to an address `prepare` names, or it is a
// transfer, which the browser builds, prices and sends itself. One that does not hold is dropped, with a fixed word for the reason. Pure.

import { BITCOIN_ASSET, ETHEREUM_CODE, readDirectAsset } from './assets.js'
import { checkQuotedLeg, readAsset, readDuration, readFee, readStoppers, readText } from './check-quote.js'
import type { DeclaredLeg } from './declared-legs.js'
import { covers } from './declared-legs.js'
import type { FacilitatorQuoter } from './facilitator.js'
import { checksumOf, MAX_SIGN_STEPS, namesKnownContract, readContracts } from './facilitator-steps.js'
import { MAX_QUOTED_FEE_RATE, STEP_GAS_LIMIT } from './fees.js'
import type { AssetRef, Custody, LegFee, LegRequest, QuotedLeg } from './types.js'
import { CUSTODIES, MECHANISMS, sameAsset } from './types.js'
import { MAX_UNITS } from './units.js'

/** A quote is trusted to stand for this long at most (*provisional*): a facilitator that names a later end is asking to be held to a price for longer than the person will stay at the sheet. */
export const MAX_QUOTE_AHEAD_MS = 15 * 60_000
/** The longest a leg may say it takes, worst case (*provisional*): two weeks, so a time lock of over a thousand blocks can be told as it is. A measured need for longer settles it. */
export const MAX_WORST_SECONDS = 14 * 24 * 3600
export const MAX_IF_IT_FAILS = 300

export type WireDrop = 'malformed' | 'wrong-pair' | 'not-declared' | 'bad-bounds' | 'bad-contract' | 'not-carried' | 'refused'

/** What the quote fixed for a leg. */
export interface QuoteMemo {
  /** Whether the leg is signed as contract calls, paid by one deposit, or a transfer the browser carries out. */
  readonly shape: 'calls' | 'deposit' | 'transfer'
  /** The contracts a signature may go to; none for a deposit. */
  readonly contracts: readonly string[]
  readonly signs: number
  /** The most gas each signature may be given, in signing order. */
  readonly gas?: readonly number[]
  readonly memoBytes?: number
  /** The least satoshis per virtual byte a deposit pays. */
  readonly feeRate?: number
  /** The leg needs a key of the Account made for it. */
  readonly key: boolean
}

/** A quoted leg with what the quote fixed beside it. */
export interface QuotedWire extends QuoteMemo {
  readonly leg: QuotedLeg
}

export type QuoteRead = { readonly ok: true, readonly quoted: QuotedWire } | { readonly ok: false, readonly drop: WireDrop }

const DECIMAL = /^\d{1,60}$/
const drop = (reason: WireDrop): QuoteRead => ({ ok: false, drop: reason })
const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined

/** An asset as the wire spells it: `{ standard, asset }` (a field named `code` is not allowed in the type language). */
export function readWireAsset (value: unknown): AssetRef | undefined {
  const fields = record(value)
  return fields === undefined ? undefined : readAsset({ code: fields['standard'], asset: fields['asset'] })
}

export const wireAsset = (asset: AssetRef): { readonly standard: string, readonly asset: string } => ({ standard: asset.code, asset: asset.asset })

/** Units from a string of digits; undefined for anything else, zero included unless `zeroOk`. */
export function readWireUnits (value: unknown, zeroOk = false): bigint | undefined {
  if (typeof value !== 'string' || !DECIMAL.test(value)) return undefined
  const units = BigInt(value)
  return units <= MAX_UNITS && (zeroOk || units > 0n) ? units : undefined
}

function readWireFee (value: unknown): LegFee | undefined {
  const fields = record(value)
  const asset = readWireAsset(fields?.['asset'])
  const amount = readWireUnits(fields?.['amount'], true)
  return asset === undefined || amount === undefined ? undefined : readFee({ asset, amount })
}

/** The least gas a quote may cap a transaction at: no transaction of the chain costs less. */
const MIN_STEP_GAS = 21_000

const isCount = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max

/** How a leg is paid and what that needs, or the reason it is not one this build can carry out. */
function readShape (answer: Record<string, unknown>, from: AssetRef): QuoteMemo | WireDrop {
  const { shape = 'calls', contracts: named, target: payee, steps: signs, gas, memoBytes, feeRate, key = false } = answer
  if ((shape !== 'calls' && shape !== 'deposit' && shape !== 'transfer') || typeof key !== 'boolean' || !isCount(signs, 1, MAX_SIGN_STEPS)) return 'malformed'
  // The browser builds a transfer and signs it once: it has nothing for an integration to name.
  if (shape === 'transfer') {
    if (readDirectAsset(from) === undefined) return 'not-carried'
    return Array.isArray(named) && named.length === 0 && payee === undefined && signs === 1 && !key && gas === undefined && memoBytes === undefined && feeRate === undefined
      ? { shape, contracts: [], signs, key }
      : 'malformed'
  }
  if (shape === 'deposit') {
    // A deposit is one payment to an address `prepare` names: it has no contracts, no target and one step. Only Bitcoin is sent that way here.
    if (!sameAsset(from, BITCOIN_ASSET)) return 'not-carried'
    if (!Array.isArray(named) || named.length !== 0 || payee !== undefined || signs !== 1 || gas !== undefined) return 'malformed'
    if ((memoBytes !== undefined && !isCount(memoBytes, 1, 80)) || (feeRate !== undefined && !isCount(feeRate, 1, MAX_QUOTED_FEE_RATE))) return 'malformed'
    return { shape, contracts: [], signs, key, ...(memoBytes === undefined ? {} : { memoBytes }), ...(feeRate === undefined ? {} : { feeRate }) }
  }
  if (from.code !== ETHEREUM_CODE) return 'not-carried'
  if (memoBytes !== undefined || feeRate !== undefined) return 'malformed'
  if (gas !== undefined && (!Array.isArray(gas) || gas.length > signs || !gas.every((cap) => isCount(cap, MIN_STEP_GAS, Number(STEP_GAS_LIMIT))))) return 'malformed'
  const contracts = readContracts(named)
  const target = payee === undefined ? undefined : checksumOf(payee)
  if (contracts === undefined || target === undefined || !contracts.includes(target)) return 'bad-contract'
  const spent = readDirectAsset(from)
  if (namesKnownContract(contracts, spent?.kind === 'token' ? spent.token.contract : undefined)) return 'bad-contract'
  return { shape, contracts, signs, key, ...(gas === undefined ? {} : { gas: gas as number[] }) }
}

/** The request as it goes on the wire: the pair and the amount of the second asset wanted, nothing else. */
export const wireRequest = (request: LegRequest): { readonly from: unknown, readonly to: unknown, readonly amount: string } =>
  ({ from: wireAsset(request.from), to: wireAsset(request.to), amount: request.amount.toString() })

/**
 * One leg an installed facilitator answered a quote with. It is held to the request (the pair), to what the integration declared at
 * install (the mechanism and the pair), and to bounds of the browser's own; its provider and its score are not read.
 */
export function readQuotedLeg (raw: unknown, request: LegRequest, declared: readonly DeclaredLeg[], quoter: Pick<FacilitatorQuoter, 'id' | 'origin' | 'mechanisms'>, now: number): QuoteRead {
  const answer = record(raw)
  if (answer === undefined) return drop('malformed')
  const from = readWireAsset(answer['from'])
  const to = readWireAsset(answer['to'])
  if (from === undefined || to === undefined) return drop('malformed')
  if (!sameAsset(from, request.from) || !sameAsset(to, request.to)) return drop('wrong-pair')
  const mechanism = answer['mechanism']
  if (typeof mechanism !== 'string' || !MECHANISMS.includes(mechanism as never)) return drop('malformed')
  if (!covers(declared, mechanism, from, to)) return drop('not-declared')
  const input = readWireUnits(answer['input'])
  const output = readWireUnits(answer['output'])
  const fee = readWireFee(answer['fee'])
  const duration = readDuration(answer['duration'])
  const expiresAt = answer['expiresAt']
  const custody = answer['custody']
  const whoCanStop = readStoppers(answer['whoCanStop'])
  const ifItFails = readText(answer['ifItFails'], MAX_IF_IT_FAILS)
  if (input === undefined || output === undefined || fee === undefined || duration === undefined || whoCanStop === undefined || ifItFails === undefined) return drop('malformed')
  if (typeof custody !== 'string' || !CUSTODIES.includes(custody as never) || typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return drop('malformed')
  if (output < request.amount) return drop('bad-bounds')
  if (expiresAt <= now || expiresAt > now + MAX_QUOTE_AHEAD_MS || duration.worst > MAX_WORST_SECONDS) return drop('bad-bounds')
  const paid = readShape(answer, from)
  if (typeof paid === 'string') return drop(paid)
  // A transfer and its shape are one thing, and it delivers exactly what was asked: the browser sends `input` to the payee, so no answer chooses how much.
  if ((mechanism === 'transfer') !== (paid.shape === 'transfer')) return drop('malformed')
  if (paid.shape === 'transfer' && (input !== request.amount || output !== request.amount)) return drop('bad-bounds')
  const timelock = answer['timelockBlocks']
  const rate = answer['rate']
  const protocol = answer['protocol']
  const quoted: QuotedLeg = {
    from,
    to,
    mechanism: mechanism as QuotedLeg['mechanism'],
    input,
    output,
    fee,
    ...(typeof rate === 'string' ? { rate } : {}),
    expiresAt,
    duration,
    custody: custody as Custody,
    ...(typeof timelock === 'number' ? { timelockBlocks: timelock } : {}),
    whoCanStop,
    ifItFails,
    ...(typeof protocol === 'string' ? { protocol } : {}),
    ...(paid.shape === 'calls' ? { target: checksumOf(answer['target']) as string, contracts: paid.contracts } : {})
  }
  // The planner checks every answer once more; running the same check here keeps a leg it would drop out of the memory of what was quoted.
  const checked = checkQuotedLeg(quoted, request, { ...quoter, quote: async () => [] }, now, { maxQuoteLifetimeMs: MAX_QUOTE_AHEAD_MS })
  if ('drop' in checked) return drop('refused')
  return { ok: true, quoted: { leg: quoted, ...paid } }
}

/** A leg as it goes back to the facilitator at `check` and `prepare`: the quote as it was read, so the facilitator can tell which of its quotes is meant. */
export function wireLeg (leg: QuotedLeg, paid: QuoteMemo): Record<string, unknown> {
  return {
    from: wireAsset(leg.from),
    to: wireAsset(leg.to),
    mechanism: leg.mechanism,
    input: leg.input.toString(),
    output: leg.output.toString(),
    fee: { asset: wireAsset(leg.fee.asset), amount: leg.fee.amount.toString() },
    ...(leg.rate === undefined ? {} : { rate: leg.rate }),
    expiresAt: leg.expiresAt,
    duration: { expected: leg.duration.expected, worst: leg.duration.worst },
    custody: leg.custody,
    ...(leg.timelockBlocks === undefined ? {} : { timelockBlocks: leg.timelockBlocks }),
    whoCanStop: [...leg.whoCanStop],
    ifItFails: leg.ifItFails,
    ...(leg.protocol === undefined ? {} : { protocol: leg.protocol }),
    ...(leg.target === undefined ? {} : { target: leg.target }),
    contracts: [...paid.contracts],
    steps: paid.signs,
    ...(paid.shape === 'calls' ? {} : { shape: paid.shape }),
    ...(paid.gas === undefined ? {} : { gas: [...paid.gas] }),
    ...(paid.memoBytes === undefined ? {} : { memoBytes: paid.memoBytes }),
    ...(paid.feeRate === undefined ? {} : { feeRate: paid.feeRate }),
    ...(paid.key ? { key: true } : {})
  }
}
