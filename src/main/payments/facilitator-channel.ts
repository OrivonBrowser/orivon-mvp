// A payment facilitator the person installed, as the planner knows a facilitator: it quotes a leg for a pair and an amount and prepares it
// after Pay, but every call goes over the integration channel to a page that has no network of its own, and every answer is believed only
// as far as the quote that came first allows. `quote` carries the pair and the amount and nothing else; `check` and `prepare` are the two
// calls that carry where the leg's output goes, and neither carries the address that pays. What the quote fixed is kept here until the leg
// is prepared, and what `prepare` answered for the steps is kept until the executor signs them. `next` is read here too.

import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { readDeclaredLegs } from '../../payments/declared-legs.js'
import type { DeclaredLeg } from '../../payments/declared-legs.js'
import { isOrivonErrorLike } from '../../broker/errors.js'
import { changesOnPrepare, FeeUnreadable, PayeeRefused } from '../../payments/facilitator.js'
import type { Facilitator, LegKey, PreparedLeg, PrepareDetails } from '../../payments/facilitator.js'
import { checksumOf, readDeposit, readSteps } from '../../payments/facilitator-steps.js'
import type { DepositRefusal, StepRefusal } from '../../payments/facilitator-steps.js'
import { readQuotedLeg, readWireAsset, readWireUnits, wireAsset, wireLeg, wireRequest } from '../../payments/facilitator-wire.js'
import type { QuotedWire, QuoteMemo } from '../../payments/facilitator-wire.js'
import { readText } from '../../payments/check-quote.js'
import { btcPricedRate, btcRateInBounds, ethFeesInBounds } from '../../payments/fees.js'
import type { EthFees } from '../../payments/fees.js'
import { gasReserve } from '../../payments/gas-reserve.js'
import { ETHEREUM_CODE, ethereumAsset, NATIVE_SYMBOL, readDirectAsset } from '../../payments/assets.js'
import { bitcoinTransferCost, ethereumTransferCost, transferTarget } from '../../payments/transfer.js'
import { networkFeeOf } from '../../payments/network-fee.js'
import type { Leg, LegFee, Mechanism, NetworkCost, QuotedLeg } from '../../payments/types.js'
import { assetKey, sameAsset, sameContracts } from '../../payments/types.js'
import { withoutTraces } from './executors/log-labels.js'

/** One call of `FACILITATOR_0_2` to the integration behind a row, answered as the channel checked it. */
export type ChannelCall = (fn: 'quote' | 'check' | 'prepare' | 'status' | 'next', args: readonly unknown[], signal: AbortSignal | undefined) => Promise<unknown>

export type { QuoteMemo }

/** Makes the key of one leg for the paying site. */
export type TakeLegKey = (origin: string, signal: AbortSignal) => Promise<LegKey>

/** The steps a facilitator answered at `prepare`, held until the executor signs them and read again there. */
export interface StepsMemo extends QuoteMemo {
  readonly steps: unknown
}

export interface ChannelMemory {
  remember: (key: string, memo: QuoteMemo, until: number) => void
  recall: (key: string) => QuoteMemo | undefined
  keep: (key: string, memo: StepsMemo, until: number) => void
  steps: (key: string) => StepsMemo | undefined
}

const MAX_KEPT = 64

/** A memory of what was quoted and prepared, bounded in size and forgetting each entry when its quote ends. */
export function createChannelMemory (now: () => number): ChannelMemory {
  const quotes = new Map<string, { readonly memo: QuoteMemo, readonly until: number }>()
  const prepared = new Map<string, { readonly memo: StepsMemo, readonly until: number }>()
  const put = <T>(table: Map<string, { readonly memo: T, readonly until: number }>, key: string, memo: T, until: number): void => {
    table.delete(key)
    table.set(key, { memo, until })
    for (const [name, held] of table) if (held.until <= now()) table.delete(name)
    while (table.size > MAX_KEPT) table.delete(table.keys().next().value as string)
  }
  const get = <T>(table: Map<string, { readonly memo: T, readonly until: number }>, key: string): T | undefined => {
    const held = table.get(key)
    if (held === undefined) return undefined
    if (held.until <= now()) {
      table.delete(key)
      return undefined
    }
    return held.memo
  }
  return {
    remember: (key, memo, until) => { put(quotes, key, memo, until) },
    recall: (key) => get(quotes, key),
    keep: (key, memo, until) => { put(prepared, key, memo, until) },
    steps: (key) => get(prepared, key)
  }
}

/** The one step of a transfer: the browser holds the amount, the asset and the payee already, so it says nothing but its kind. */
const isTransferStep = (steps: unknown): boolean => Array.isArray(steps) && steps.length === 1 && record(steps[0])?.['kind'] === 'transfer' && Object.keys(steps[0] as object).length === 1

/**
 * A transfer as the person is shown it: what the browser will do, priced from the going fee, which is the whole of its fee. Custody and who can stop it are facts of
 * the browser's own send, so none of them is the answer's. Undefined when the going fee for its coin was not read.
 */
function transferLeg (leg: QuotedLeg, fees: EthFees | undefined, rate: number | undefined): QuotedLeg | undefined {
  const asset = readDirectAsset(leg.from)
  if (asset === undefined) return undefined
  const cost = asset.kind === 'bitcoin'
    ? rate === undefined ? undefined : bitcoinTransferCost(rate)
    : fees === undefined ? undefined : ethereumTransferCost(asset, fees)
  return cost === undefined
    ? undefined
    : { ...leg, fee: cost.fee, network: cost.network, custody: 'none', whoCanStop: ['nobody'], ...(asset.kind === 'token' ? { target: asset.token.contract } : {}) }
}

/**
 * What identifies a quote: the facilitator, the fields `prepare` is handed back, and the contracts the quote named, so the amounts the person saw and the contracts the leg was
 * scored by are the ones prepared. A leg kept over a restart names no contracts.
 */
export const legKey = (facilitator: string, leg: Pick<QuotedLeg, 'from' | 'to' | 'mechanism' | 'input' | 'output' | 'fee' | 'target' | 'contracts'>): string =>
  [facilitator, assetKey(leg.from), assetKey(leg.to), leg.mechanism, leg.input.toString(), leg.output.toString(), assetKey(leg.fee.asset), leg.fee.amount.toString(), leg.target ?? '', [...leg.contracts ?? []].sort().join(',')].join('|')

export const stepsKey = (key: string, destination: string): string => `${key}\n${destination}`

/** The words of a refusal of steps that the Health card and the log may use; the facilitator's own words never are. */
const STEP_WORDS: Readonly<Record<StepRefusal, string>> = {
  'not-steps': 'answered steps that are not a list of signatures',
  count: 'answered another number of signatures than its quote said',
  'wait-position': 'answered a wait before a signature',
  'not-a-transaction': 'asked for a signature that is not a transaction on the chain of the coin that goes in',
  'wrong-chain': 'asked for a signature on another chain than the leg\'s',
  'foreign-contract': 'asked for a signature to a contract its quote did not name',
  'bad-value': 'asked for a signature with a value that is not a number',
  'value-too-high': 'asked for a signature that moves more than the leg takes in',
  'early-value': 'asked for a signature that moves coin before the last one',
  'early-call': 'asked for a signature before the last one that is not an approval of the token that goes in to one spender',
  'token-call': 'asked for a call on a token that is not an approval of the token that goes in',
  'approval-too-high': 'asked for an approval above what the leg takes in',
  'approval-spender': 'asked for an approval to a spender its quote did not name',
  'approval-spenders': 'asked for approvals of the token that goes in to more than one spender',
  'approval-until': 'asked for a Permit2 allowance that outlasts its quote',
  'permit2-alone': 'asked for an approval to Permit2 with no Permit2 approval after it',
  'bad-data': 'asked for a signature with calldata that is not well formed or is too long'
}

const DEPOSIT_WORDS: Readonly<Record<DepositRefusal, string>> = {
  'not-deposit': 'answered steps that are not one Bitcoin deposit',
  'wait-position': 'answered a wait before the deposit',
  'deposit-address': 'answered a deposit to something that is not an address',
  'deposit-amount': 'answered a deposit of another amount than the leg takes in',
  'deposit-memo': 'answered a deposit memo its quote did not allow',
  'deposit-rate': 'answered a deposit fee rate the browser does not pay',
  'deposit-time': 'answered a deposit that is already too late to send'
}

export const stepWords = (reason: StepRefusal): string => STEP_WORDS[reason]

export interface ChannelFacilitatorDeps {
  /** The registry's row of this facilitator now; undefined once it is gone, and then it quotes nothing. */
  readonly entry: () => IntegrationEntry | undefined
  readonly call: ChannelCall
  readonly memory: ChannelMemory
  readonly now: () => number
  /** Counts against the integration; the reason is a fixed word of this file, never taken from an answer. */
  readonly strike: (reason: string) => void
  /** What the Ether node says a transaction should pay now, or null, which leaves the integration with no leg to offer. Left out, a leg states no network fee and is offered on its input alone. */
  readonly ethereumFees?: (signal: AbortSignal | undefined) => Promise<EthFees | null>
  /** What the Bitcoin node says a deposit should pay now, in satoshis per virtual byte, or null, which leaves no deposit leg to offer. Left out, such a leg states no network fee. */
  readonly bitcoinFeeRate?: (signal: AbortSignal | undefined) => Promise<number | null>
  /** Makes the key of a leg that asks for one. Left out, such a leg is not offered. */
  readonly takeKey?: (signal: AbortSignal) => Promise<LegKey>
  /** Whether a declared route can be offered now. Left out, every declared route. */
  readonly offers?: (leg: DeclaredLeg) => boolean
}

/** The routes a row declared at install. */
export function declaredLegsOf (entry: IntegrationEntry | undefined): readonly DeclaredLeg[] {
  const declaration = entry?.declaration
  if (declaration?.type !== 'payment') return []
  const read = readDeclaredLegs(declaration.legs)
  return read.ok ? read.legs : []
}

const MAX_RAW_LEGS = 16
const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined

/** A leg the planner holds, as the quote it came from. */
function quotedOf (leg: Leg): QuotedLeg {
  const { facilitator: _facilitator, provider: _provider, score: _score, inputs, ...rest } = leg
  return { ...rest, ...(inputs.timelockBlocks === null ? {} : { timelockBlocks: inputs.timelockBlocks }), whoCanStop: inputs.whoCanStop }
}

/**
 * What the executor will need on top of a leg's input. A calls leg is reserved the most gas it may be signed with, at the fee cap, in the Ether of the leg's chain: the facilitator
 * says how many signatures and may state a lower cap for each; the browser's ceiling and the going fee are the rest, so an answer cannot raise what is signed nor reserve less than it.
 * A deposit is paid at the Bitcoin node's rate or the least the facilitator takes, whichever is higher, with the memo's data output.
 */
function networkOf (quoted: QuotedWire, fees: EthFees | undefined, rate: number | undefined): NetworkCost | undefined {
  if (quoted.shape === 'deposit') {
    return rate === undefined ? undefined : { kind: 'bitcoin', rate: btcPricedRate(Math.max(rate, quoted.feeRate ?? 0)), ...(quoted.memoBytes === undefined ? {} : { dataBytes: quoted.memoBytes }) }
  }
  if (fees === undefined) return undefined
  const caps = quoted.gas?.map(BigInt)
  return { kind: 'gas', asset: ethereumAsset('mainnet', NATIVE_SYMBOL), amount: gasReserve({ kind: 'steps', count: quoted.signs, ...(caps === undefined ? {} : { caps }) }, fees) }
}

function feeOf (value: unknown): LegFee | undefined {
  const fields = record(value)
  const asset = readWireAsset(fields?.['asset'])
  const amount = readWireUnits(fields?.['amount'], true)
  return asset === undefined || amount === undefined ? undefined : { asset, amount }
}

const wireDetails = (details: PrepareDetails, key: LegKey | undefined): Record<string, unknown> => ({
  destination: details.destination,
  ...(details.refund?.kind === 'address' ? { refundAddress: details.refund.address } : {}),
  ...(details.refund?.kind === 'public-key' ? { refundKey: details.refund.key } : {}),
  ...(key === undefined ? {} : { refundKey: key.publicKey })
})

/** The note a facilitator asks the browser to keep: printable ASCII, so that it can go into the payments file and back unchanged. */
const KEEP = /^[\x20-\x7e]{0,2048}$/
const MAX_REFUSED_WORDS = 160

/** What a prepared answer says, before the target and the steps in it are held to the quote. */
function preparedOf (raw: unknown): { readonly input: bigint, readonly output: bigint, readonly fee: LegFee, readonly target: unknown, readonly steps: unknown, readonly keep: unknown } | undefined {
  const fields = record(raw)
  const input = readWireUnits(fields?.['input'])
  const output = readWireUnits(fields?.['output'])
  const fee = feeOf(fields?.['fee'])
  return fields === undefined || input === undefined || output === undefined || fee === undefined ? undefined : { input, output, fee, target: fields['target'], steps: fields['steps'], keep: fields['keep'] }
}

export function createChannelFacilitator (deps: ChannelFacilitatorDeps): Facilitator {
  const row = deps.entry()
  if (row === undefined || row.origin === undefined) throw new Error('a facilitator is made from a row of the registry')
  const declared = declaredLegsOf(row)
  const mechanisms = [...new Set(declared.map((leg): Mechanism => leg.mechanism))]
  const self = { id: row.id, origin: row.origin, mechanisms }
  const offered = (from: DeclaredLeg['from'], to: DeclaredLeg['to']): boolean => declared.some((leg) => sameAsset(leg.from, from) && sameAsset(leg.to, to) && (deps.offers?.(leg) ?? true))
  /** A pair the row declared and that is not offered now is not asked about; one it did not declare is asked, and an answer for it counts against the row. */
  const withheld = (from: DeclaredLeg['from'], to: DeclaredLeg['to']): boolean => !offered(from, to) && declared.some((leg) => sameAsset(leg.from, from) && sameAsset(leg.to, to))
  const usable = (): boolean => {
    const live = deps.entry()
    return live !== undefined && live.state === 'on'
  }

  async function quote (request: Parameters<Facilitator['quote']>[0], signal: AbortSignal | undefined): Promise<readonly QuotedLeg[]> {
    if (!usable() || withheld(request.from, request.to)) return []
    const raw = record(await deps.call('quote', [wireRequest(request)], signal))?.['legs']
    if (!Array.isArray(raw)) return []
    const reads: QuotedWire[] = []
    for (const item of raw.slice(0, MAX_RAW_LEGS)) {
      const read = readQuotedLeg(item, request, declared, self, deps.now())
      if (!read.ok) {
        if (read.drop === 'wrong-pair' || read.drop === 'not-declared') deps.strike(read.drop === 'wrong-pair' ? 'answered a leg for another pair than the one asked' : 'answered a leg it did not declare at install')
        continue
      }
      if (read.quoted.key && deps.takeKey === undefined) continue
      reads.push(read.quoted)
    }
    // A going fee that cannot be read, or that the browser would not pay, leaves nothing to reserve and no leg to offer: the direct transfer hides a route the same way. Each fee is read only for an answer that pays it.
    const paysIn = (read: QuotedWire, bitcoin: boolean): boolean => read.shape === 'transfer' ? (read.leg.from.code !== ETHEREUM_CODE) === bitcoin : (read.shape === 'deposit') === bitcoin
    const fees = deps.ethereumFees === undefined || !reads.some((read) => paysIn(read, false)) ? undefined : await deps.ethereumFees(signal).catch((): null => null)
    if (fees !== undefined && !ethFeesInBounds(fees)) throw new FeeUnreadable()
    const rate = deps.bitcoinFeeRate === undefined || !reads.some((read) => paysIn(read, true)) ? undefined : await deps.bitcoinFeeRate(signal).catch((): null => null)
    if (rate !== undefined && !btcRateInBounds(rate)) throw new FeeUnreadable()
    return reads.flatMap((read) => {
      const { leg: answered, ...memo } = read
      // The browser sends a transfer itself, so one it cannot price is not offered.
      const leg = read.shape === 'transfer' ? transferLeg(answered, fees ?? undefined, rate ?? undefined) : answered
      if (leg === undefined) return []
      deps.memory.remember(legKey(self.id, leg), memo, leg.expiresAt)
      // A leg that no longer says which contracts it was quoted with is found by the rest. While a quote of it is remembered, one that names other contracts does not replace it.
      const { contracts: _named, ...unnamed } = leg
      const first = deps.memory.recall(legKey(self.id, unnamed))
      if (first === undefined || sameContracts(first.contracts, memo.contracts)) deps.memory.remember(legKey(self.id, unnamed), memo, leg.expiresAt)
      // A transfer's fee is the network's already (`transferLeg`); any other leg states what the network charges beside what it takes itself.
      const network = read.shape === 'transfer' ? undefined : networkOf(read, fees, rate)
      return [network === undefined ? leg : { ...leg, network, networkFee: networkFeeOf(network, leg.from) }]
    })
  }

  /** What the quote of a leg fixed. A quote the browser no longer remembers (a restart between two legs) is asked for again, and stands only if it is as it was. */
  async function memoOf (leg: Leg, signal: AbortSignal | undefined): Promise<QuoteMemo> {
    const key = legKey(self.id, leg)
    let memo = deps.memory.recall(key)
    if (memo === undefined) {
      await quote({ from: leg.from, to: leg.to, amount: leg.output }, signal).catch((): undefined => undefined)
      memo = deps.memory.recall(key)
    }
    if (memo === undefined) throw new Error('the facilitator no longer offers this leg')
    return memo
  }

  /** A call the facilitator refused (`invalid`) is its answer about this payee and this leg, which asking again cannot change. */
  async function ask (fn: 'check' | 'prepare', args: readonly unknown[], signal: AbortSignal | undefined): Promise<unknown> {
    try {
      return await deps.call(fn, args, signal)
    } catch (error) {
      if (isOrivonErrorLike(error) && error.code === 'invalid') throw new PayeeRefused('the facilitator refused this payment')
      throw error
    }
  }

  async function checkDestination (leg: Leg, destination: string, signal: AbortSignal | undefined): Promise<string | undefined> {
    if (!usable()) return 'the facilitator is not on'
    const memo = await memoOf(leg, signal)
    // The browser sends a transfer, so where it may go is its own rule and holds whatever the integration answers.
    if (memo.shape === 'transfer') {
      const asset = readDirectAsset(leg.from)
      const found = asset === undefined ? undefined : transferTarget(asset, destination)
      if (found === undefined) return 'not a transfer this browser makes'
      if (!found.ok) return found.words
    }
    let answer: Record<string, unknown> | undefined
    try {
      answer = record(await ask('check', [wireLeg(quotedOf(leg), memo), destination], signal))
    } catch (error) {
      if (error instanceof PayeeRefused) return error.message
      throw error
    }
    if (answer === undefined) throw new Error('the facilitator answered nothing that can be read')
    if (answer['refused'] === undefined) return undefined
    // The words go to the person's log, which names no address: the destination, and anything else in them that could trace the payment, is left out.
    const words = readText(answer['refused'], MAX_REFUSED_WORDS) ?? 'the facilitator refused the payee'
    return withoutTraces(words.replace(new RegExp(destination.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), 'the destination'))
  }

  async function prepare (leg: Leg, details: PrepareDetails, signal: AbortSignal | undefined): Promise<PreparedLeg> {
    if (!usable()) throw new Error('the facilitator is not on')
    const key = legKey(self.id, leg)
    const memo = await memoOf(leg, signal)
    let legKeyMade: LegKey | undefined
    if (memo.key) {
      if (deps.takeKey === undefined) throw new Error('no key can be made for this leg')
      legKeyMade = await deps.takeKey(signal ?? new AbortController().signal)
    }
    const answer = preparedOf(await ask('prepare', [wireLeg(quotedOf(leg), memo), wireDetails(details, legKeyMade)], signal))
    if (answer === undefined) throw new Error('the facilitator answered a leg that is not well formed')
    const { input, output, fee, keep } = answer
    if (keep !== undefined && (typeof keep !== 'string' || !KEEP.test(keep))) {
      deps.strike('asked the browser to keep a note that is not printable text of at most 2048 characters')
      throw new Error('the facilitator answered a leg that is not well formed')
    }
    // A price that moved, told as the new amounts with nothing to sign: the person is shown them, and the leg is asked for again at them. It is no answer that breaks the quote.
    const moved: PreparedLeg = { input, output, fee, target: leg.target ?? '' }
    if (Array.isArray(answer.steps) && answer.steps.length === 0 && changesOnPrepare(leg, moved).length > 0) {
      deps.memory.remember(legKey(self.id, { ...leg, input, output, fee }), memo, leg.expiresAt)
      return moved
    }
    const refuse = (words: string): never => {
      deps.strike(words)
      throw new Error('the facilitator asked for a signature its quote does not allow')
    }
    let target: string
    let deposit: PreparedLeg['deposit']
    if (memo.shape === 'transfer') {
      const asset = readDirectAsset(leg.from)
      const found = asset === undefined ? undefined : transferTarget(asset, details.destination)
      if (found === undefined || !found.ok) throw new PayeeRefused('a transfer to this payee is not made')
      if (!isTransferStep(answer.steps)) return refuse('answered steps that are not one transfer')
      if (input !== leg.input || output !== leg.output) return refuse('answered a transfer of another amount than was asked')
      // Nothing of the answer is carried: the leg keeps the fee it was priced at, and the target is the browser's own.
      deps.memory.keep(stepsKey(key, details.destination), { ...memo, steps: answer.steps }, leg.expiresAt)
      return { input: leg.input, output: leg.output, fee: leg.fee, target: found.target }
    } else if (memo.shape === 'deposit') {
      const read = readDeposit(answer.steps, { input, memoBytes: memo.memoBytes, feeRate: memo.feeRate, now: deps.now() })
      if (!read.ok) return refuse(DEPOSIT_WORDS[read.reason])
      if (answer.target !== read.deposit.to) return refuse(DEPOSIT_WORDS['deposit-address'])
      deposit = read.deposit
      target = read.deposit.to
    } else {
      const named = checksumOf(answer.target)
      if (named === undefined || !memo.contracts.includes(named)) throw new Error('the facilitator answered a leg that is not well formed')
      const read = readSteps(answer.steps, { from: leg.from, input: leg.input, contracts: memo.contracts, signs: memo.signs, until: leg.expiresAt })
      if (!read.ok) return refuse(stepWords(read.reason))
      target = named
    }
    deps.memory.keep(stepsKey(key, details.destination), { ...memo, steps: answer.steps }, leg.expiresAt)
    // The leg the person sees next carries the prepared amounts: a sheet shown again for them, and a later leg whose stored amounts were
    // replaced by them, find the quote and the steps under the key of that leg.
    const changed = legKey(self.id, { ...leg, input, output, fee, ...(leg.target === undefined ? {} : { target }) })
    if (changed !== key) {
      deps.memory.remember(changed, memo, leg.expiresAt)
      deps.memory.keep(stepsKey(changed, details.destination), { ...memo, steps: answer.steps }, leg.expiresAt)
    }
    return { input, output, fee, target, ...(deposit === undefined ? {} : { deposit }), ...(keep === undefined ? {} : { keep }), ...(legKeyMade === undefined ? {} : { key: legKeyMade }) }
  }

  return {
    id: self.id,
    origin: self.origin,
    mechanisms,
    serves: offered,
    quote: async (request, signal) => await quote(request, signal),
    prepare: async (leg, details, signal) => await prepare(leg, details, signal),
    checkDestination: async (leg, destination, signal) => await checkDestination(leg, destination, signal),
    holds: (leg, destination) => deps.memory.steps(stepsKey(legKey(self.id, leg), destination)) !== undefined
  }
}

/** The most bytes of the transaction a later step asks the person to sign. */
export const MAX_STEP_PSBT_BYTES = 10_000

export interface NextStep {
  readonly psbt: Uint8Array
  readonly ends: 'returned' | 'sent'
}

/** The answer of `next`: a Bitcoin spend for the person to sign and how it ends the leg, or undefined for anything else. */
export function readNextStep (raw: unknown): NextStep | undefined {
  const fields = record(raw)
  const psbt = fields?.['psbt']
  const ends = fields?.['ends']
  if (fields?.['kind'] !== 'spend' || fields['standard'] !== 'BTC_0_1' || !(psbt instanceof Uint8Array) || psbt.length === 0 || psbt.length > MAX_STEP_PSBT_BYTES || (ends !== 'returned' && ends !== 'sent')) return undefined
  return { psbt, ends }
}

export { wireAsset }
