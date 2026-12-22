// What a payment in progress is, as the runner keeps it and as the file holds it, and the reading of that file. The file is untrusted
// input: a same-user process or a torn write can shape it, so every field is checked against the shape this version writes, and what
// does not fit is an unreadable record that stays in the file as it was written, through every save, and is never acted on. Nothing here performs I/O.
import { parsePrincipal } from '../../broker/policy/principal.js'
import { isOwnSendRoot } from '../wallet/own-send-origin.js'
import { readAsset, readDuration, readFee, readStoppers, readText } from '../../payments/check-quote.js'
import type { PreparedLeg } from '../../payments/facilitator.js'
import { KEEP, readDeposit, readFacilitatorState, readKey } from './in-progress-facilitator.js'
import type { RuleKind } from '../../payments/rules.js'
import { RULE_KINDS } from '../../payments/rules.js'
import type { Leg } from '../../payments/types.js'
import { CUSTODIES, MECHANISMS } from '../../payments/types.js'
import { isUnits, MAX_UNITS } from '../../payments/units.js'
import { composeKept, NO_KEPT, scanKept, writtenList } from '../integrations/kept-list.js'
import type { KeptLayout, KeptShape, Written } from '../integrations/kept-list.js'
import { unknownMembers } from '../integrations/unread-rows.js'
import type { Ending, Expected, LegPhase, LegState, PendingStep, SentStep } from './executors/executor.js'
import { ENDINGS, SENT_STEPS } from './executors/executor.js'
import { THORCHAIN_EXECUTOR_ID } from './executors/thorchain-state.js'
import { MAX_REFUND_ADDRESSES } from './executors/thorchain-state.js'
import type { SwapApproval, SwapChain, SwapDeposit, SwapPayout, SwapProgress, ThorchainState } from './executors/thorchain-state.js'
import type { RunState } from './leg-states.js'
import { isFinishedState, RUN_STATES } from './leg-states.js'
import { legacyItems, repeatsAnywhere, repeatsMember, sameJson } from './kept-file.js'

/** Why a leg ended or waits, as a fixed code. Each has Orivon's own words (`payments-view.ts`); a service's error text is never kept. */
export const STOP_REASONS = ['rejected', 'interrupted', 'check-failed', 'fee-not-covered', 'rule-broken', 'pays-less', 'deadline-passed', 'wait-lapsed', 'delivered-less', 'quote-unavailable', 'network-failed', 'no-executor', 'waiting-signature', 'waiting-refund', 'waiting-refund-account', 'address-held', 'given-up', 'send-arrived', 'send-unresolved'] as const
export type StopReason = (typeof STOP_REASONS)[number]

export interface StoredLeg {
  readonly leg: Leg
  /** Where this leg's output goes: the payee for the last leg, the person's own address before a later leg. */
  readonly destination: string
  /** The person's own address a failed leg comes back to, for a facilitator that is told one when the leg is prepared. */
  readonly refund?: string
  readonly prepared?: PreparedLeg
  readonly state: RunState
  /** The executor's state, which holds the signed bytes from the moment the leg is `broadcast`. */
  readonly held?: LegState
  /** Why the leg ended, for a `failed` leg. */
  readonly stop?: StopReason
  /** A transaction the leg sent ahead of the one it holds, such as an allowance: a leg that sent one is kept as a record that says so, and is not told as one that sent nothing. */
  readonly sent?: SentStep
  /** The transaction of `sent` while no block shows it: it holds the paying address, and a launch that finds the leg ended holds it again. */
  readonly pending?: PendingStep
  readonly since: number
}

export interface StoredPayment {
  readonly id: string
  /** The origin of the paying site: the site that is paid. */
  readonly payer: string
  readonly unit: { readonly symbol: string, readonly decimals: number }
  /** What the person confirmed, as a decimal in `unit`: "25.00". */
  readonly amount: string
  /** Rule kinds the person set aside for this payment alone. */
  readonly waived: readonly RuleKind[]
  readonly createdAt: number
  /** When the site stops accepting this payment, in milliseconds since the epoch: no leg is asked for its signature at or after it. */
  readonly deadlineAt?: number
  readonly legs: readonly StoredLeg[]
}

export const MAX_PAYMENTS = 16
export const MAX_ACTIVE = 4
export const MAX_FILE_BYTES = 1_048_576

const ID = /^[0-9a-f]{16}$/
const HEX = /^(?:[0-9a-f]{2})+$/
const TXID = /^(?:0x)?[0-9a-f]{64}$/
const PREIMAGE = /^[0-9a-f]{64}$/
const DECIMAL = /^\d{1,60}$/
const AMOUNT = /^\d{1,30}(?:\.\d{1,30})?$/
const SYMBOL = /^[A-Z0-9]{1,12}$/
const ADDRESS = /^[A-Za-z0-9._:-]{1,128}$/
/** A BOLT 11 invoice, which is where a Lightning leg's output goes: far longer than an address, and in lower case. */
const INVOICE = /^ln[a-z0-9]{1,4090}$/
const MAX_SIGNED_HEX = 400_000
const PHASES: readonly LegPhase[] = ['signed', 'broadcast', 'confirming', 'done', 'failed', 'refund-pending', 'refunded']

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const natural = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max

function unitsOf (value: unknown, zeroOk = false): bigint | undefined {
  if (typeof value !== 'string' || !DECIMAL.test(value)) return undefined
  const units = BigInt(value)
  return (zeroOk ? units >= 0n : isUnits(units)) && units <= MAX_UNITS ? units : undefined
}

function readPrepared (value: unknown): PreparedLeg | undefined {
  if (!isObject(value)) return undefined
  const input = unitsOf(value['input'])
  const output = unitsOf(value['output'])
  const fee = isObject(value['fee']) ? readFee({ asset: value['fee']['asset'], amount: unitsOf(value['fee']['amount'], true) }) : undefined
  const target = readText(value['target'], 128)
  const deposit = value['deposit'] === undefined ? undefined : readDeposit(value['deposit'])
  const key = value['key'] === undefined ? undefined : readKey(value['key'])
  const keep = value['keep']
  if ((value['deposit'] !== undefined && deposit === undefined) || (value['key'] !== undefined && key === undefined) || (keep !== undefined && (typeof keep !== 'string' || !KEEP.test(keep)))) return undefined
  return input === undefined || output === undefined || fee === undefined || target === undefined
    ? undefined
    : { input, output, fee, target, ...(deposit === undefined ? {} : { deposit }), ...(keep === undefined ? {} : { keep }), ...(key === undefined ? {} : { key }) }
}

function readLeg (value: unknown): Leg | undefined {
  if (!isObject(value)) return undefined
  const from = readAsset(value['from'])
  const to = readAsset(value['to'])
  const input = unitsOf(value['input'])
  const output = unitsOf(value['output'])
  const fee = isObject(value['fee']) ? readFee({ asset: value['fee']['asset'], amount: unitsOf(value['fee']['amount'], true) }) : undefined
  const duration = readDuration(value['duration'])
  const whoCanStop = readStoppers(isObject(value['inputs']) ? value['inputs']['whoCanStop'] : undefined)
  const facilitator = readText(value['facilitator'], 128)
  const provider = readText(value['provider'], 128)
  const ifItFails = readText(value['ifItFails'], 300)
  const { mechanism, custody, expiresAt, score } = value
  const inputs = value['inputs']
  if (from === undefined || to === undefined || input === undefined || output === undefined || fee === undefined || duration === undefined || whoCanStop === undefined) return undefined
  if (facilitator === undefined || facilitator === '' || provider === undefined || ifItFails === undefined || !isObject(inputs)) return undefined
  if (typeof mechanism !== 'string' || !MECHANISMS.includes(mechanism as never) || typeof custody !== 'string' || !CUSTODIES.includes(custody as never)) return undefined
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return undefined
  if (score !== 'not-rated' && !(typeof score === 'number' && Number.isFinite(score))) return undefined
  const timelock = inputs['timelockBlocks']
  if (timelock !== null && !natural(timelock, 1_000_000)) return undefined
  const rate = value['rate']
  const protocol = value['protocol']
  const target = value['target']
  if (rate !== undefined && readText(rate, 64) === undefined) return undefined
  if (protocol !== undefined && (readText(protocol, 64) === undefined || protocol === '')) return undefined
  if (target !== undefined && readText(target, 128) === undefined) return undefined
  const custodyKind = custody as Leg['custody']
  return {
    from,
    to,
    mechanism: mechanism as Leg['mechanism'],
    input,
    output,
    fee,
    ...(rate === undefined ? {} : { rate: rate as string }),
    expiresAt,
    duration,
    custody: custodyKind,
    ifItFails,
    ...(protocol === undefined ? {} : { protocol: protocol as string }),
    ...(target === undefined ? {} : { target: target as string }),
    facilitator,
    provider,
    score: score as Leg['score'],
    inputs: { custody: custodyKind, timelockBlocks: timelock === null ? null : (timelock as number), whoCanStop }
  }
}

const PAYOUT = /^0x[0-9a-f]{64}:\d{1,5}$/

function readExpected (value: unknown): Expected | undefined {
  if (!isObject(value)) return undefined
  const { kind, to, amount, token, senders } = value
  if (senders !== undefined && (!Array.isArray(senders) || senders.length > 8 || senders.some((sender) => typeof sender !== 'string' || !ADDRESS.test(sender)))) return undefined
  if (kind !== 'ether' && kind !== 'token' && kind !== 'bitcoin') return undefined
  if (typeof to !== 'string' || !ADDRESS.test(to) || typeof amount !== 'string' || !DECIMAL.test(amount)) return undefined
  if (token !== undefined && (typeof token !== 'string' || !ADDRESS.test(token))) return undefined
  return { kind, to, amount, ...(token === undefined ? {} : { token }), ...(senders === undefined ? {} : { senders: senders as string[] }) }
}

const SWAP_CHAINS: readonly SwapChain[] = ['BTC', 'ETH']

function readPayout (value: unknown): SwapPayout | undefined {
  if (!isObject(value)) return undefined
  const { chain, kind, destination, notation, token, minimum } = value
  if (!SWAP_CHAINS.includes(chain as never) || typeof destination !== 'string' || !ADDRESS.test(destination) || typeof notation !== 'string' || !ADDRESS.test(notation)) return undefined
  if (typeof minimum !== 'string' || !DECIMAL.test(minimum)) return undefined
  // Bitcoin pays Bitcoin; Ethereum pays Ether or a token, and a token is named exactly when the payout is one.
  if (chain === 'BTC' ? kind !== 'bitcoin' || token !== undefined : kind === 'token' ? typeof token !== 'string' || !ADDRESS.test(token) : kind !== 'ether' || token !== undefined) return undefined
  return { chain: chain as SwapChain, kind: kind as SwapPayout['kind'], destination, notation, ...(token === undefined ? {} : { token: token as string }), minimum }
}

function readSwapDeposit (value: unknown): SwapDeposit | undefined {
  if (!isObject(value)) return undefined
  const { vault, asset, amount, router, expiration } = value
  if (typeof vault !== 'string' || !ADDRESS.test(vault) || typeof router !== 'string' || !ADDRESS.test(router)) return undefined
  if (asset !== null && (typeof asset !== 'string' || !ADDRESS.test(asset))) return undefined
  if (typeof amount !== 'string' || !DECIMAL.test(amount) || typeof expiration !== 'string' || !DECIMAL.test(expiration)) return undefined
  return { vault, asset, amount, router, expiration }
}

function readApproval (value: unknown): SwapApproval | undefined {
  if (!isObject(value)) return undefined
  const { signedHex, txid, nonce } = value
  if (typeof signedHex !== 'string' || signedHex.length > MAX_SIGNED_HEX || !HEX.test(signedHex) || typeof txid !== 'string' || !TXID.test(txid) || !natural(nonce)) return undefined
  return { signedHex, txid, nonce }
}

/** What a THORChain leg is waiting on, or undefined when it is not the shape that executor writes: the leg could not be resumed from it, so the record stays text. */
function readSwap (value: unknown, network: LegState['network']): SwapProgress | undefined {
  if (!isObject(value)) return undefined
  const { stage, source, refundTo } = value
  const payout = readPayout(value['payout'])
  const deposit = value['deposit'] === undefined ? undefined : readSwapDeposit(value['deposit'])
  const approval = value['approval'] === undefined ? undefined : readApproval(value['approval'])
  if (stage !== 'deposit' && stage !== 'swapping') return undefined
  if (payout === undefined || !SWAP_CHAINS.includes(source as never) || (value['deposit'] !== undefined && deposit === undefined) || (value['approval'] !== undefined && approval === undefined)) return undefined
  // The chain it is deposited on is the chain of the held transaction, and the chain it pays out on is the other one; an Ethereum deposit names the router that took it.
  if (network !== (source === 'BTC' ? 'bitcoin' : 'ethereum') || payout.chain === source || (source === 'ETH') !== (deposit !== undefined)) return undefined
  if (!Array.isArray(refundTo) || refundTo.length > MAX_REFUND_ADDRESSES || !refundTo.every((address) => typeof address === 'string' && ADDRESS.test(address))) return undefined
  return { stage, source: source as SwapChain, payout, refundTo: refundTo as string[], ...(deposit === undefined ? {} : { deposit }), ...(approval === undefined ? {} : { approval }) }
}

/**
 * The ends a record kept before the end was a fixed code is known by: the words it was written with. A record that has these words and no code is read as that end, so that
 * what is kept and watched survives the words being worded again. The words here are frozen, never edited with the live ones.
 */
const LEGACY_ENDINGS: ReadonlyMap<string, Ending> = new Map([
  ['a coin it spends was spent by another transaction that a block has, so it can no longer be mined', 'superseded'],
  ['the network did not show the transaction for three days; it may still arrive, and if it does it is this payment', 'may-arrive'],
  ['the coins were not on the chain three days after they were last seen; the swap is kept and watched, and the coins are taken back if they appear', 'watched-lockup'],
  ['the coins were not on the chain three days after they were last seen; the swap is kept, but Orivon no longer watches it', 'watched-lockup'],
  ['a refund signed with this wallet\'s key took the coins of the lockup back; the watch has ended', 'lockup-refunded'],
  ['the coins of the lockup were spent by a transaction that shows neither the preimage of the invoice nor this wallet\'s refund (the service may have taken them another way); the watch has ended', 'lockup-spent-elsewhere']
])

const legacyEndingOf = (held: Record<string, unknown>): Ending | undefined => held['ending'] === undefined && held['phase'] === 'failed' && typeof held['failure'] === 'string' ? LEGACY_ENDINGS.get(held['failure']) : undefined

/** The record as this version writes it: a leg that kept its end under the words it was written with gets the code those words stood for, the one change reading makes. */
function withEndingCodes (value: Record<string, unknown>): unknown {
  const legs = value['legs']
  if (!Array.isArray(legs)) return value
  return { ...value, legs: legs.map((leg: unknown) => {
    const held = isObject(leg) && isObject(leg['held']) ? leg['held'] : undefined
    const ending = held === undefined ? undefined : legacyEndingOf(held)
    return ending === undefined ? leg : { ...(leg as Record<string, unknown>), held: { ...held, ending } }
  }) }
}

/** The executor's state, checked field by field against the shape the executors write. A field this version does not know is dropped, not kept. */
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/
const EVM_TXID = /^0x[0-9a-f]{64}$/

/** A sent earlier transaction as this version writes it, or undefined. */
function readPending (value: unknown): PendingStep | undefined {
  if (!isObject(value)) return undefined
  const { chainId, from, nonce, txid, sentAt } = value
  if (!natural(chainId) || typeof from !== 'string' || !EVM_ADDRESS.test(from) || !natural(nonce) || typeof txid !== 'string' || !EVM_TXID.test(txid) || !natural(sentAt)) return undefined
  return { chainId, from, nonce, txid, sentAt }
}

/** A payer is a site, or the wallet page when the person's own send is the payment. */
const isPayer = (payer: unknown): payer is string => typeof payer === 'string' && (isOwnSendRoot(payer) || parsePrincipal(payer)?.kind === 'site')

export function readHeld (value: unknown, knownExecutors: ReadonlySet<string>): LegState | undefined {
  if (!isObject(value)) return undefined
  const { executor, phase, network, payer, from, signedHex, txid, signedAt } = value
  if (typeof executor !== 'string' || !knownExecutors.has(executor) || !PHASES.includes(phase as never)) return undefined
  if (network !== 'ethereum' && network !== 'bitcoin') return undefined
  if (!isPayer(payer)) return undefined
  if (typeof from !== 'string' || !ADDRESS.test(from)) return undefined
  if (typeof signedHex !== 'string' || signedHex.length > MAX_SIGNED_HEX || !HEX.test(signedHex)) return undefined
  if (typeof txid !== 'string' || !TXID.test(txid) || !natural(signedAt)) return undefined
  const expected = readExpected(value['expected'])
  if (expected === undefined) return undefined
  const { chainId, nonce, broadcastAt, seenAt, intentAt, arrivedLate, ending, failure, delivered, confirmations, refundAfterBlock, preimage, refundHex, payout } = value
  if (chainId !== undefined && !natural(chainId)) return undefined
  if (nonce !== undefined && !natural(nonce)) return undefined
  if (broadcastAt !== undefined && !natural(broadcastAt)) return undefined
  if (seenAt !== undefined && !natural(seenAt)) return undefined
  if (intentAt !== undefined && !natural(intentAt)) return undefined
  if (arrivedLate !== undefined && arrivedLate !== true) return undefined
  if (ending !== undefined && !ENDINGS.includes(ending as never)) return undefined
  if (failure !== undefined && readText(failure, 300) === undefined) return undefined
  if (delivered !== undefined && (typeof delivered !== 'string' || !DECIMAL.test(delivered))) return undefined
  if (refundAfterBlock !== undefined && !natural(refundAfterBlock)) return undefined
  if (refundHex !== undefined && (typeof refundHex !== 'string' || refundHex.length > MAX_SIGNED_HEX || !HEX.test(refundHex))) return undefined
  if (payout !== undefined && (typeof payout !== 'string' || !PAYOUT.test(payout))) return undefined
  if (preimage !== undefined && (typeof preimage !== 'string' || !PREIMAGE.test(preimage))) return undefined
  const progress = isObject(confirmations) && natural(confirmations['have'], 1_000_000) && natural(confirmations['need'], 1_000_000) ? { have: confirmations['have'], need: confirmations['need'] } : undefined
  if (confirmations !== undefined && progress === undefined) return undefined
  const facilitated = readFacilitatorState(value)
  if (facilitated === undefined) return undefined
  const kept: Ending | undefined = ending !== undefined ? ending as Ending : legacyEndingOf(value)
  const held: LegState = {
    executor,
    phase: phase as LegPhase,
    network,
    payer,
    ...(chainId === undefined ? {} : { chainId: chainId as number }),
    from,
    ...(nonce === undefined ? {} : { nonce: nonce as number }),
    signedHex,
    txid,
    expected,
    signedAt,
    ...(broadcastAt === undefined ? {} : { broadcastAt: broadcastAt as number }),
    ...(seenAt === undefined ? {} : { seenAt: seenAt as number }),
    ...(intentAt === undefined ? {} : { intentAt: intentAt as number }),
    ...(arrivedLate === true ? { arrivedLate: true as const } : {}),
    ...(kept === undefined ? {} : { ending: kept }),
    ...(failure === undefined ? {} : { failure: failure as string }),
    ...(delivered === undefined ? {} : { delivered: delivered as string }),
    ...(progress === undefined ? {} : { confirmations: progress }),
    ...(refundAfterBlock === undefined ? {} : { refundAfterBlock: refundAfterBlock as number }),
    ...(refundHex === undefined ? {} : { refundHex: refundHex as string }),
    ...(preimage === undefined ? {} : { preimage: preimage as string }),
    ...(payout === undefined ? {} : { payout: payout as string }),
    ...facilitated
  }
  if (executor !== THORCHAIN_EXECUTOR_ID) return held
  const swap = readSwap(value['swap'], network)
  if (swap === undefined) return undefined
  const swapping: ThorchainState = { ...held, swap }
  return swapping
}

function readStoredLeg (value: unknown, knownExecutors: ReadonlySet<string>): StoredLeg | undefined {
  if (!isObject(value)) return undefined
  const leg = readLeg(value['leg'])
  const destination = value['destination']
  const state = value['state']
  if (leg === undefined || typeof destination !== 'string' || !(ADDRESS.test(destination) || INVOICE.test(destination)) || !RUN_STATES.includes(state as never) || !natural(value['since'])) return undefined
  const refund = value['refund']
  if (refund !== undefined && (typeof refund !== 'string' || !ADDRESS.test(refund))) return undefined
  const prepared = value['prepared'] === undefined ? undefined : readPrepared(value['prepared'])
  if (value['prepared'] !== undefined && prepared === undefined) return undefined
  const held = value['held'] === undefined ? undefined : readHeld(value['held'], knownExecutors)
  if (value['held'] !== undefined && held === undefined) return undefined
  const stop = value['stop']
  if (stop !== undefined && !STOP_REASONS.includes(stop as never)) return undefined
  const sent = value['sent']
  if (sent !== undefined && !SENT_STEPS.includes(sent as never)) return undefined
  const pending = value['pending'] === undefined ? undefined : readPending(value['pending'])
  if (value['pending'] !== undefined && (pending === undefined || sent === undefined)) return undefined
  const runState = state as RunState
  // A leg past the signature holds the bytes, and a leg before it holds none: anything else is a record this version did not write.
  const signed = runState === 'broadcast' || runState === 'confirming' || runState === 'refund-pending' || runState === 'refunded'
  if (signed && held === undefined) return undefined
  if ((runState === 'quoted' || runState === 'awaiting-signature') && held !== undefined) return undefined
  if (runState !== 'quoted' && runState !== 'failed' && prepared === undefined) return undefined
  return { leg, destination, ...(refund === undefined ? {} : { refund }), ...(prepared === undefined ? {} : { prepared }), state: runState, ...(held === undefined ? {} : { held }), ...(stop === undefined ? {} : { stop: stop as StopReason }), ...(sent === undefined ? {} : { sent: sent as SentStep }), ...(pending === undefined ? {} : { pending }), since: value['since'] as number }
}

export function readPayment (value: unknown, knownExecutors: ReadonlySet<string>): StoredPayment | undefined {
  if (!isObject(value) || typeof value['id'] !== 'string' || !ID.test(value['id'])) return undefined
  const { payer, unit, amount, waived, createdAt, deadlineAt, legs } = value
  if (!isPayer(payer)) return undefined
  if (!isObject(unit) || typeof unit['symbol'] !== 'string' || !SYMBOL.test(unit['symbol']) || !natural(unit['decimals'], 36)) return undefined
  if (typeof amount !== 'string' || !AMOUNT.test(amount) || !natural(createdAt)) return undefined
  if (deadlineAt !== undefined && !natural(deadlineAt)) return undefined
  if (!Array.isArray(waived) || waived.length > RULE_KINDS.length || !waived.every((kind) => RULE_KINDS.includes(kind as never))) return undefined
  if (!Array.isArray(legs) || legs.length < 1 || legs.length > 3) return undefined
  const read = legs.map((entry) => readStoredLeg(entry, knownExecutors))
  if (read.some((entry) => entry === undefined)) return undefined
  const payment: StoredPayment = { id: value['id'], payer, unit: { symbol: unit['symbol'], decimals: unit['decimals'] as number }, amount, waived: waived as RuleKind[], createdAt, ...(deadlineAt === undefined ? {} : { deadlineAt: deadlineAt as number }), legs: read as StoredLeg[] }
  // A payment is read only when writing it again gives the very payment that was read. A member this build does not know, at any depth (the replacement a newer
  // build holds beside a fee-bumped lockup, a key a leg gained), would be erased by the first save, and the payment acted on without it.
  return sameJson(JSON.parse(JSON.stringify(paymentJson(payment))), withEndingCodes(value)) ? payment : undefined
}

/** Whether `payment` is read back as it stands when the file it is written to is read at the next start. */
export function readsBack (payment: StoredPayment, knownExecutors: ReadonlySet<string>): boolean {
  return readPayment(JSON.parse(JSON.stringify(paymentJson(payment))), knownExecutors) !== undefined
}

export interface ReadFile {
  readonly payments: readonly StoredPayment[]
  /** What the file keeps that this version does not read (a record, a repeat, one past the room, the keys it does not know), and where it stands, for the next write. */
  readonly layout: KeptLayout
  /** The whole file could not be read: not JSON, not this version's shape, or past the size bound. */
  readonly whole: boolean
  /** Whether a record was rewritten by `carry`, so the file is to be written. */
  readonly carried?: boolean
}

export const EMPTY_FILE: ReadFile = { payments: [], layout: NO_KEPT, whole: false }

const FILE_KEYS: ReadonlySet<string> = new Set(['version', 'payments'])

const bigintText = (value: bigint): string => value.toString()

/** A kept leg is written without `network`: it is the planner's pricing of the leg, which a payment past Pay is not read against. */
function legJson (leg: Leg): unknown {
  return { ...leg, network: undefined, input: bigintText(leg.input), output: bigintText(leg.output), fee: { asset: leg.fee.asset, amount: bigintText(leg.fee.amount) } }
}

/** A payment as the file holds it: amounts as decimal text. */
function paymentJson (payment: StoredPayment): unknown {
  return {
    ...payment,
    legs: payment.legs.map((stored) => ({
      ...stored,
      leg: legJson(stored.leg),
      ...(stored.prepared === undefined ? {} : { prepared: { ...stored.prepared, input: bigintText(stored.prepared.input), output: bigintText(stored.prepared.output), fee: { asset: stored.prepared.fee.asset, amount: bigintText(stored.prepared.fee.amount) } } })
    }))
  }
}

/**
 * How the list of payments is read and written: the others than `giveWay` are read, and a payment whose id an earlier one has is kept as written.
 * A payment with a member this version does not know is kept whole (`readPayment`), so a readable payment has none to carry.
 */
function paymentShape (knownExecutors: ReadonlySet<string>, giveWay: ReadonlySet<string> = new Set(), doubled: ReadonlySet<unknown> = new Set()): KeptShape<StoredPayment> {
  return {
    read: (value) => doubled.has(value) ? undefined : readPayment(value, knownExecutors),
    givesWay: (payment) => giveWay.has(payment.id),
    keyOf: (payment) => payment.id,
    nameOf: (value) => isObject(value) && typeof value['id'] === 'string' ? value['id'] : undefined,
    write: (payment) => JSON.stringify(paymentJson(payment))
  }
}

/** Whether a payment has nothing more to do: a leg failed, or every leg is over. A leg in `refund-pending` is not over. */
export const isEnded = (payment: StoredPayment): boolean => payment.legs.some((leg) => leg.state === 'failed') || payment.legs.every((leg) => isFinishedState(leg.state))

/** Whether a leg of the payment waits for a refund, which only a record in the file lets this version run. */
const refundDue = (payment: StoredPayment): boolean => payment.legs.some((leg) => leg.state === 'refund-pending')

/**
 * The ids of the payments that give way when the file holds more readable payments than `MAX_PAYMENTS`: the ended ones go first, the oldest in the file first, then
 * those with work to do, and a payment with a refund due is the last in line, so that it is never the one kept unread while another is read. A payment whose id an
 * earlier one has is not counted: it is kept as written already.
 */
function roomFor (items: readonly Written[], knownExecutors: ReadonlySet<string>): Set<string> {
  const seen = new Set<string>()
  const readable: StoredPayment[] = []
  for (const item of items) {
    const payment = readPayment(item.value, knownExecutors)
    if (payment === undefined || seen.has(payment.id) || repeatsInside(item)) continue
    seen.add(payment.id)
    readable.push(payment)
  }
  const rank = (payment: StoredPayment): number => isEnded(payment) ? 0 : refundDue(payment) ? 2 : 1
  const order = [0, 1, 2].flatMap((wanted) => readable.filter((payment) => rank(payment) === wanted))
  return new Set(order.slice(0, Math.max(0, readable.length - MAX_PAYMENTS)).map((payment) => payment.id))
}

/** Whether the record, as written, names a member twice at any depth: parsing keeps the last, so a save would lose the earlier one. */
function repeatsInside (item: Written): boolean {
  return item.text === undefined || repeatsAnywhere(item.text)
}

/** `carry`: what a record of an earlier version reads as now (`carried-legs.ts`); the value given when nothing is to change. */
export function readFile (text: string, knownExecutors: ReadonlySet<string>, carry?: (value: unknown) => unknown): ReadFile {
  if (text.length > MAX_FILE_BYTES) return { ...EMPTY_FILE, whole: true }
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { return { ...EMPTY_FILE, whole: true } }
  if (!isObject(parsed) || parsed['version'] !== 1 || !Array.isArray(parsed['payments'])) return { ...EMPTY_FILE, whole: true }
  // A member written twice reads as its last: the earlier list would be gone at the next save, so the file is kept as a copy instead.
  if (repeatsMember(text)) return { ...EMPTY_FILE, whole: true }
  // The records an earlier version kept as text join the list they stood beside, so a record is read, or kept, whichever list held it.
  const older = Array.isArray(parsed['unreadable'])
  let carried = false
  const items = [...writtenList(parsed['payments'], text, 'payments'), ...legacyItems(parsed['unreadable'])].map((item) => {
    // A record that writes a member twice is kept as written, whatever a carry would read in it.
    const value = carry === undefined || repeatsInside(item) ? item.value : carry(item.value)
    if (value === item.value) return item
    carried = true
    return { value, text: JSON.stringify(value) }
  })
  // A record that writes a member twice at any depth is read as the last, and the earlier copy would be gone at the next save: it is kept as written, unread.
  const doubled = new Set(items.filter(repeatsInside).map((item) => item.value))
  const { records, layout } = scanKept(paymentShape(knownExecutors, roomFor(items, knownExecutors), doubled), items, unknownMembers(undefined, text, older ? new Set([...FILE_KEYS, 'unreadable']) : FILE_KEYS))
  return { payments: records, layout, whole: false, ...(carried ? { carried } : {}) }
}

/** The text of the file for `payments` and the records `kept` holds, and the layout that text has. */
export function composeFile (payments: readonly StoredPayment[], kept: KeptLayout): { readonly text: string, readonly layout: KeptLayout } {
  const composed = composeKept(paymentShape(new Set()), payments, kept)
  return { text: `{"version":1,"payments":[${composed.parts.join(',')}]${kept.top === '' ? '' : `,${kept.top}`}}\n`, layout: composed.layout }
}

export const fileText = (payments: readonly StoredPayment[], kept: KeptLayout = NO_KEPT): string => composeFile(payments, kept).text
