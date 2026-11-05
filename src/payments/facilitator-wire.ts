// What an installed facilitator answers, read into the values the planner works with. Everything on the wire is text or a plain number:
// amounts are strings of base units, and a field this reader does not know (a `score` among them) is never read. A leg must be for the
// pair that was asked, by a mechanism and between assets the integration declared at install, and its numbers must be inside the
// bounds below, and the contracts it names must be its own, none that the browser's tables already know as someone else's; one that is not
// is dropped, with a fixed word for the reason. Pure.

import { readDirectAsset } from './assets.js'
import { checkQuotedLeg, readAsset, readDuration, readFee, readStoppers, readText } from './check-quote.js'
import type { DeclaredLeg } from './declared-legs.js'
import { covers } from './declared-legs.js'
import type { FacilitatorQuoter } from './facilitator.js'
import { checksumOf, namesKnownContract, readContracts } from './facilitator-steps.js'
import type { AssetRef, Custody, LegFee, LegRequest, QuotedLeg } from './types.js'
import { CUSTODIES, MECHANISMS, sameAsset } from './types.js'
import { MAX_UNITS } from './units.js'

/** A quote is trusted to stand for this long at most (*provisional*): a facilitator that names a later end is asking to be held to a price for longer than the person will stay at the sheet. */
export const MAX_QUOTE_AHEAD_MS = 15 * 60_000
/** The longest a leg may say it takes, worst case (*provisional*). */
export const MAX_WORST_SECONDS = 7 * 24 * 3600
export const MAX_IF_IT_FAILS = 300

export type WireDrop = 'malformed' | 'wrong-pair' | 'not-declared' | 'bad-bounds' | 'bad-contract' | 'refused'

/** A quoted leg with what the quote fixed beside it: the contracts a signature may go to and how many signatures it needs. */
export interface QuotedWire {
  readonly leg: QuotedLeg
  readonly contracts: readonly string[]
  readonly signs: number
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
  const contracts = readContracts(answer['contracts'])
  const target = answer['target'] === undefined ? undefined : checksumOf(answer['target'])
  const signs = answer['steps']
  if (contracts === undefined || target === undefined || !contracts.includes(target)) return drop('bad-contract')
  const spent = readDirectAsset(from)
  if (namesKnownContract(contracts, spent?.kind === 'token' ? spent.token.contract : undefined)) return drop('bad-contract')
  if (typeof signs !== 'number' || !Number.isSafeInteger(signs) || signs < 1 || signs > 4) return drop('malformed')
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
    target
  }
  // The planner checks every answer once more; running the same check here keeps a leg it would drop out of the memory of what was quoted.
  const checked = checkQuotedLeg(quoted, request, { ...quoter, quote: async () => [] }, now, { maxQuoteLifetimeMs: MAX_QUOTE_AHEAD_MS })
  if ('drop' in checked) return drop('refused')
  return { ok: true, quoted: { leg: quoted, contracts, signs } }
}

/** A leg as it goes back to the facilitator at `prepare`: the quote as it was read, so the facilitator can tell which of its quotes is meant. */
export function wireLeg (leg: QuotedLeg, contracts: readonly string[], signs: number): Record<string, unknown> {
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
    contracts: [...contracts],
    steps: signs
  }
}
