// The payments of a service an earlier version ran in core, carried to the declaration of a packet that took it over (`PaymentCarry`, listed in the build's own packets and
// never read from the registry). Each stored leg of the service is handed to the packet's carry as it is written; what comes back is kept only when it reads back equal and
// keeps what was signed, so a step signs what it signed before. A carry that answers `wait`, or throws, leaves its whole payment as written for the next start. Pure.
import type { PaymentCarry } from '../shipped-bundle/packet.js'
import { CHANNEL_EXECUTOR_ID } from './executors/facilitator-channel.js'
import { sameJson } from './kept-file.js'

export interface LegCarry {
  /** The earlier row's id, which the stored legs name as their facilitator. */
  readonly payment: string
  /** The id the facilitator has now: `origin#declaration`. */
  readonly to: string
  readonly keepsUnread?: PaymentCarry['keepsUnread']
  /** A file under the profile's folder the carry reads; never written or deleted. */
  readonly beside?: string
  readonly leg: PaymentCarry['leg']
  readonly earlier?: PaymentCarry['earlier']
}

export interface CarriedPayment {
  /** The payment as it is now written, or the very value given when nothing in it was carried. */
  readonly value: unknown
  /** The files the carry of a leg of this payment waits to read, when one answered `wait`. */
  readonly waiting: readonly string[]
}

type Json = Record<string, unknown>
const object = (value: unknown): Json | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : undefined

/** What a carry may not change: where the money goes, what goes in and comes out, and every byte that was signed. */
const KEPT_OF_HELD = ['signedHex', 'txid', 'nonce', 'from', 'payer', 'chainId', 'network', 'signedAt'] as const
const KEPT_OF_LEG = ['from', 'to', 'input', 'output'] as const
/** What says which chain a signed record is for and where it stands in line. */
const SIGNED_PLACE = ['network', 'chainId', 'nonce'] as const
/** The members a carry that writes under other names (`PaymentCarry.earlier`) may write another way. */
const RESPELLED = new Set(['executor', 'network', 'chainId', 'nonce', 'code', 'place', 'move', 'expected'])

function keepsWhatWasConfirmed (before: Json, after: Json, carry: LegCarry): boolean {
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
  const [oldLeg, newLeg] = [object(before['leg']), object(after['leg'])]
  if (oldLeg === undefined || newLeg === undefined || newLeg['facilitator'] !== carry.to) return false
  if (!same(before['destination'], after['destination']) || KEPT_OF_LEG.some((key) => !same(oldLeg[key], newLeg[key]))) return false
  const [held, next] = [object(before['held']), object(after['held'])]
  if (held === undefined) return next === undefined
  if (next === undefined || next['executor'] !== CHANNEL_EXECUTOR_ID) return false
  if (carry.earlier === undefined) return KEPT_OF_HELD.every((key) => same(held[key], next[key]))
  return keepsUnderOtherNames(held, next, carry.earlier(next), object(oldLeg['from'])?.['asset'])
}

/**
 * A record written under other names says everything the earlier one said: the chain and the number the carry reads back from it are the stored ones (never said both
 * ways), every other member (the bytes, the id, the times, the phase) is as it was, and what a receipt must show is either as it was or the `move` of the leg's asset to
 * the same address for the same amount.
 */
function keepsUnderOtherNames (held: Json, next: Json, names: Json | undefined, asset: unknown): boolean {
  if (names === undefined || SIGNED_PLACE.some((key) => next[key] !== undefined || !sameJson(held[key], names[key]))) return false
  const others = (record: Json): Json => Object.fromEntries(Object.entries(record).filter(([key]) => !RESPELLED.has(key)))
  if (!sameJson(others(held), others(next))) return false
  if (next['move'] === undefined) return sameJson(held['expected'], next['expected'])
  const expected = object(held['expected'])
  return next['expected'] === undefined && expected !== undefined && sameJson(next['move'], { kind: 'transfer', asset, to: expected['to'], amount: expected['amount'] })
}

/**
 * `value`, a payment as the file holds it, with each leg a carry knows handed to it. `beside` reads the file a carry names (undefined when it is not there or cannot be read);
 * `reads` says whether this build reads the result back equal.
 */
export function carryPayment (value: unknown, carries: readonly LegCarry[], beside: (path: string) => string | undefined, reads: (payment: unknown) => boolean, log: (message: string) => void): CarriedPayment {
  const payment = object(value)
  const legs = payment?.['legs']
  const unchanged: CarriedPayment = { value, waiting: [] }
  if (payment === undefined || !Array.isArray(legs)) return unchanged
  const waiting: string[] = []
  let refused = false
  let changed = false
  const next = legs.map((stored: unknown) => {
    const leg = object(stored)
    const carry = carries.find((each) => object(leg?.['leg'])?.['facilitator'] === each.payment)
    if (leg === undefined || carry === undefined) return stored
    let carried: Json | 'wait'
    try {
      carried = carry.leg(structuredClone(leg), carry.beside === undefined ? undefined : beside(carry.beside))
    } catch (error) {
      log(`[payments] a payment of an earlier version could not be carried: ${error instanceof Error ? error.name : 'error'}`)
      refused = true
      return stored
    }
    if (carried === 'wait') {
      waiting.push(...(carry.beside === undefined ? [] : [carry.beside]))
      refused = true
      return stored
    }
    if (!keepsWhatWasConfirmed(leg, carried, carry)) {
      log('[payments] a payment of an earlier version was not carried: the result changes what was confirmed or signed')
      refused = true
      return stored
    }
    changed = true
    return carried
  })
  if (refused || !changed) return { value, waiting }
  const result = { ...payment, legs: next }
  if (reads(result)) return { value: result, waiting }
  log('[payments] a payment of an earlier version was not carried: the result would not be read back')
  return { value, waiting }
}
