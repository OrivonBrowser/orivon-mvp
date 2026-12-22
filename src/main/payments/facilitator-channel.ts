// A payment facilitator the person installed, as the planner knows a facilitator: it quotes a leg for a pair and an amount and prepares it
// after Pay, but every call goes over the integration channel to a page that has no network of its own, and every answer is believed only
// as far as the quote that came first allows. `quote` carries the pair and the amount and nothing else; `prepare` is the one call that
// carries where the leg's output goes. What the quote named (the contracts a signature may go to, how many signatures there are) is kept
// here until the leg is prepared, and what `prepare` answered for the steps is kept until the executor signs them.

import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { readDeclaredLegs } from '../../payments/declared-legs.js'
import type { DeclaredLeg } from '../../payments/declared-legs.js'
import { FeeUnreadable } from '../../payments/facilitator.js'
import type { Facilitator, LegKey, PreparedLeg, PrepareDetails } from '../../payments/facilitator.js'
import { checksumOf, readSteps } from '../../payments/facilitator-steps.js'
import type { StepRefusal } from '../../payments/facilitator-steps.js'
import { readQuotedLeg, readWireAsset, readWireUnits, wireAsset, wireLeg, wireRequest } from '../../payments/facilitator-wire.js'
import { ethFeesInBounds } from '../../payments/fees.js'
import type { EthFees } from '../../payments/fees.js'
import { gasReserve } from '../../payments/gas-reserve.js'
import { ethereumAsset, NATIVE_SYMBOL } from '../../payments/assets.js'
import type { Leg, LegFee, Mechanism, QuotedLeg } from '../../payments/types.js'
import { assetKey } from '../../payments/types.js'

/** One call of `FACILITATOR_0_1` to the integration behind a row, answered as the channel checked it. */
export type ChannelCall = (fn: 'quote' | 'prepare' | 'status', args: readonly unknown[], signal: AbortSignal | undefined) => Promise<unknown>

/** What the quote fixed for a leg. */
export interface QuoteMemo {
  /** Whether the leg is signed as Ethereum calls or paid as a Bitcoin deposit. */
  readonly shape: 'calls' | 'deposit'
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

/** What identifies a quote: the facilitator and the fields `prepare` is handed back, so the amounts the person saw are the ones prepared. */
export const legKey = (facilitator: string, leg: Pick<QuotedLeg, 'from' | 'to' | 'mechanism' | 'input' | 'output' | 'fee' | 'target'>): string =>
  [facilitator, assetKey(leg.from), assetKey(leg.to), leg.mechanism, leg.input.toString(), leg.output.toString(), assetKey(leg.fee.asset), leg.fee.amount.toString(), leg.target ?? ''].join('|')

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
  'bad-data': 'asked for a signature with calldata that is not well formed or is too long'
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
 * What the executor will need on top of a leg's input: the most gas it signs for each transaction, at the fee cap, in the Ether of the leg's chain. The facilitator says
 * how many signatures; the browser's own cap and the going fee are the rest, so an answer cannot lower the reserve. A declaration admits only the legs the executor carries
 * out (Ether or a pinned token of the mainnet in, a pinned token out: `declared-legs.ts`), so every leg here is paid for in the Ether of that chain.
 */
const networkOf = (signs: number, fees: EthFees): Pick<QuotedLeg, 'network'> =>
  ({ network: { kind: 'gas', asset: ethereumAsset('mainnet', NATIVE_SYMBOL), amount: gasReserve({ kind: 'steps', count: signs }, fees) } })

function feeOf (value: unknown): LegFee | undefined {
  const fields = record(value)
  const asset = readWireAsset(fields?.['asset'])
  const amount = readWireUnits(fields?.['amount'], true)
  return asset === undefined || amount === undefined ? undefined : { asset, amount }
}

const wireDetails = (details: PrepareDetails): Record<string, unknown> => ({
  destination: details.destination,
  ...(details.refund?.kind === 'address' ? { refundAddress: details.refund.address } : {}),
  ...(details.refund?.kind === 'public-key' ? { refundKey: details.refund.key } : {})
})

/** What a prepared answer is, before the steps in it are held to the quote. */
function preparedOf (raw: unknown): { readonly prepared: PreparedLeg, readonly steps: unknown } | undefined {
  const fields = record(raw)
  const input = readWireUnits(fields?.['input'])
  const output = readWireUnits(fields?.['output'])
  const fee = feeOf(fields?.['fee'])
  const target = checksumOf(fields?.['target'])
  return fields === undefined || input === undefined || output === undefined || fee === undefined || target === undefined ? undefined : { prepared: { input, output, fee, target }, steps: fields['steps'] }
}

export function createChannelFacilitator (deps: ChannelFacilitatorDeps): Facilitator {
  const row = deps.entry()
  if (row === undefined || row.origin === undefined) throw new Error('a facilitator is made from a row of the registry')
  const declared = declaredLegsOf(row)
  const mechanisms = [...new Set(declared.map((leg): Mechanism => leg.mechanism))]
  const self = { id: row.id, origin: row.origin, mechanisms }
  const usable = (): boolean => {
    const live = deps.entry()
    return live !== undefined && live.state === 'on'
  }

  async function quote (request: Parameters<Facilitator['quote']>[0], signal: AbortSignal | undefined): Promise<readonly QuotedLeg[]> {
    if (!usable()) return []
    const raw = await deps.call('quote', [wireRequest(request)], signal)
    if (!Array.isArray(raw)) return []
    const legs: QuotedLeg[] = []
    // A going fee that cannot be read, or that the browser would not pay, leaves no gas to reserve and no leg to offer: the direct transfer and the Boltz lockup hide a route the same way.
    const fees = deps.ethereumFees === undefined ? undefined : await deps.ethereumFees(signal).catch((): null => null)
    if (fees !== undefined && !ethFeesInBounds(fees)) throw new FeeUnreadable()
    for (const item of raw.slice(0, MAX_RAW_LEGS)) {
      const read = readQuotedLeg(item, request, declared, self, deps.now())
      if (!read.ok) {
        if (read.drop === 'wrong-pair' || read.drop === 'not-declared') deps.strike(read.drop === 'wrong-pair' ? 'answered a leg for another pair than the one asked' : 'answered a leg it did not declare at install')
        continue
      }
      deps.memory.remember(legKey(self.id, read.quoted.leg), { shape: 'calls', contracts: read.quoted.contracts, signs: read.quoted.signs, key: false }, read.quoted.leg.expiresAt)
      legs.push({ ...read.quoted.leg, ...(fees === undefined ? {} : networkOf(read.quoted.signs, fees)) })
    }
    return legs
  }

  async function prepare (leg: Leg, details: PrepareDetails, signal: AbortSignal | undefined): Promise<PreparedLeg> {
    if (!usable()) throw new Error('the facilitator is not on')
    const quoted = quotedOf(leg)
    const key = legKey(self.id, leg)
    // A quote the browser no longer remembers (a restart between two legs) is asked for again, and prepared only if it stands as it was.
    let memo = deps.memory.recall(key)
    if (memo === undefined) {
      await quote({ from: leg.from, to: leg.to, amount: leg.output }, signal).catch((): undefined => undefined)
      memo = deps.memory.recall(key)
    }
    if (memo === undefined) throw new Error('the facilitator no longer offers this leg')
    const answer = preparedOf(await deps.call('prepare', [wireLeg(quoted, memo.contracts, memo.signs), wireDetails(details)], signal))
    if (answer === undefined || !memo.contracts.includes(answer.prepared.target)) throw new Error('the facilitator answered a leg that is not well formed')
    const read = readSteps(answer.steps, { from: leg.from, input: leg.input, contracts: memo.contracts, signs: memo.signs })
    if (!read.ok) {
      deps.strike(stepWords(read.reason))
      throw new Error('the facilitator asked for a signature its quote does not allow')
    }
    deps.memory.keep(stepsKey(key, details.destination), { ...memo, steps: answer.steps }, leg.expiresAt)
    // The leg the person sees next carries the prepared amounts: a sheet shown again for them, and a later leg whose stored amounts were
    // replaced by them, find the quote and the steps under the key of that leg.
    const { input, output, fee, target } = answer.prepared
    const changed = legKey(self.id, { ...leg, input, output, fee, ...(leg.target === undefined ? {} : { target }) })
    if (changed !== key) {
      deps.memory.remember(changed, { shape: memo.shape, contracts: memo.contracts, signs: memo.signs, key: memo.key }, leg.expiresAt)
      deps.memory.keep(stepsKey(changed, details.destination), { ...memo, steps: answer.steps }, leg.expiresAt)
    }
    return answer.prepared
  }

  return {
    id: self.id,
    origin: self.origin,
    mechanisms,
    serves: (from, to) => declared.some((leg) => leg.from.code === from.code && leg.from.asset === from.asset && leg.to.code === to.code && leg.to.asset === to.asset),
    quote: async (request, signal) => await quote(request, signal),
    prepare: async (leg, details, signal) => await prepare(leg, details, signal)
  }
}

/** What a facilitator says of a leg whose first transaction the browser sent. `sent` names the transaction it says paid the destination; the browser reads that for itself. */
export type FacilitatorStatus = { readonly state: 'waiting' } | { readonly state: 'failed' } | { readonly state: 'sent', readonly transaction: string }

const TXID = /^0x[0-9a-f]{64}$/

/** The answer of `status`, or `waiting` for anything that is not one of the three: an answer the browser cannot read moves nothing. */
export function readStatus (raw: unknown): FacilitatorStatus {
  const fields = record(raw)
  if (fields?.['state'] === 'failed') return { state: 'failed' }
  const transaction = fields?.['transaction']
  if (fields?.['state'] === 'sent' && typeof transaction === 'string' && TXID.test(transaction.toLowerCase())) return { state: 'sent', transaction: transaction.toLowerCase() }
  return { state: 'waiting' }
}

export { wireAsset }
