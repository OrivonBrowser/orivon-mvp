// The executor of the legs of a facilitator the person installed. The facilitator's page chose which transactions the leg needs, but
// only the browser signs them, and only after each one is held to what the quote named: the signature goes through the Account like
// any other, so the person reads Orivon's own decoding of it. Every transaction but the last is signed, sent and waited for here (an
// allowance the last one needs); the last is held unsent for the runner, as every executor does. The leg is done only when the
// person's own node shows the output token reach the destination, in the person's transaction or in the one the facilitator names as
// its payout; what the facilitator says of its progress moves nothing but a wish to look.

import { bytesToHex } from '@noble/hashes/utils.js'
import { readDirectAsset } from '../../../payments/assets.js'
import { readPayee } from '../../../payments/facilitators/uniswap.js'
import { readSteps } from '../../../payments/facilitator-steps.js'
import type { SignStep } from '../../../payments/facilitator-steps.js'
import { ethFeesInBounds } from '../../../payments/fees.js'
import type { EthFees } from '../../../payments/fees.js'
import type { Leg } from '../../../payments/types.js'
import { TRANSFER_TOPIC } from '../../../wallet/eth/eth-token-calls.js'
import { readSignedTransaction } from '../../../wallet/eth/eth-signed.js'
import type { StepsMemo } from '../facilitator-channel.js'
import { readStatus } from '../facilitator-channel.js'
import type { PaymentPorts } from './direct-transfer.js'
import { adoptEthereum, advanceEthereum } from './ethereum-transfer.js'
import type { EthereumDeps } from './ethereum-transfer.js'
import type { ConfirmedLeg, LegExecutor, LegState, Payer } from './executor.js'
import { failed, isAbsorbing, isConfirmedLeg, LegError, refuse } from './executor.js'
import type { NonceLedger } from './nonce-ledger.js'
import { createNonceLedger } from './nonce-ledger.js'
import type { EthLog } from './ports.js'
import { PortError } from './ports.js'

/** The executor id every installed facilitator's legs are stored under. */
export const CHANNEL_EXECUTOR_ID = 'facilitator-channel'

/** The most gas one transaction of a leg may ask for, and what the balance check assumes each costs (*provisional*). */
export const STEP_GAS_LIMIT = 500_000n
export const STEP_GAS_ESTIMATE = 250_000n

/** How long the quote must still have left before anything is signed, and how often a receipt is looked for. */
export const MIN_LEFT_MS = 20_000
export const POLL_MS = 3_000

export interface ChannelExecutorDeps {
  readonly now: () => number
  /** Whether a mainnet receipt can be proven: the built-in light client is on. */
  readonly receiptsProvable: () => boolean
  readonly portsFor: (origin: string) => Pick<PaymentPorts, 'eth' | 'sign'>
  readonly nonces?: NonceLedger
  /** Waits `ms`; ends early, quietly, when `signal` aborts. */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  /** What the facilitator answered at `prepare` for this leg and destination, or undefined once it is forgotten. */
  readonly stepsOf: (facilitator: string, leg: Leg, destination: string) => StepsMemo | undefined
  /** `status` of the facilitator for the person's transaction, on behalf of the paying site; rejects when it cannot be asked. */
  /** Payouts a facilitator named that already ended a leg (`<txid>:<position>`), shared by every facilitator's executor so one payout ends one leg. */
  readonly claims?: Set<string>
  readonly statusOf: (facilitator: string, origin: string, transaction: string, signal: AbortSignal) => Promise<unknown>
}

const hexOf = (value: bigint): string => `0x${value.toString(16)}`
const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, index) => byte === b[index])
const asLegError = (error: unknown): LegError => error instanceof LegError ? error : new LegError('unavailable', 'a service the payment needs did not answer')
const WORD = /^0x[0-9a-fA-F]{64}$/

const wait = async (ms: number, signal: AbortSignal): Promise<void> => await new Promise<void>((resolve) => {
  const timer = setTimeout(done, ms)
  signal.addEventListener('abort', done, { once: true })
  function done (): void {
    clearTimeout(timer)
    signal.removeEventListener('abort', done)
    resolve()
  }
})

/** The Transfer events of `token` to `to` in the logs, by their position; with `senders`, only those sent by one of them. */
function transfersTo (logs: readonly EthLog[], token: string, to: string, senders?: readonly string[]): ReadonlyArray<{ readonly at: number, readonly amount: bigint }> {
  const found: Array<{ readonly at: number, readonly amount: bigint }> = []
  for (const [at, log] of logs.entries()) {
    if (log.removed === true || !sameAddress(log.address, token) || log.topics.length !== 3 || log.data.length !== 32) continue
    const [topic, sender, recipient] = log.topics
    if (topic?.toLowerCase() !== TRANSFER_TOPIC || recipient === undefined || !WORD.test(recipient)) continue
    if (recipient.slice(2, 26) !== '0'.repeat(24) || !sameAddress(`0x${recipient.slice(26)}`, to)) continue
    if (senders !== undefined) {
      if (sender === undefined || !WORD.test(sender) || sender.slice(2, 26) !== '0'.repeat(24) || !senders.some((named) => sameAddress(named, `0x${sender.slice(26)}`))) continue
    }
    found.push({ at, amount: BigInt(`0x${bytesToHex(log.data)}`) })
  }
  return found
}

/** What the logs show of `token` reaching `to`: the sum of its Transfer events to that address. */
export function paidTo (logs: readonly EthLog[], token: string, to: string): bigint {
  return transfersTo(logs, token, to).reduce((sum, found) => sum + found.amount, 0n)
}

interface Run {
  readonly deps: ChannelExecutorDeps
  readonly nonces: NonceLedger
  readonly ports: Pick<PaymentPorts, 'eth' | 'sign'>
  readonly payer: Payer
  readonly chainId: number
  readonly from: string
  readonly fees: EthFees
  readonly leg: Leg
  readonly signal: AbortSignal
}

const keyOf = (run: Run): string => `${String(run.chainId)}:${run.from.toLowerCase()}`

function checkTime (run: Run): void {
  if (run.signal.aborted) throw new LegError('unavailable', 'the payment was cancelled before it was signed')
  if (run.deps.now() >= run.leg.expiresAt - MIN_LEFT_MS) refuse('the quote has ended; ask for the payment again')
}

/** The gas of a transaction: the node's estimate with a quarter more, bounded. */
async function gasFor (run: Run, step: SignStep): Promise<bigint> {
  let estimate: bigint
  try {
    estimate = BigInt(await run.ports.eth.estimateGas({ from: run.from, to: step.to, data: step.data, ...(step.value === 0n ? {} : { value: step.value }) }, run.signal))
  } catch {
    throw new LegError('unavailable', 'the transaction could not be simulated: the price may have moved, or the network did not answer')
  }
  if (estimate < 21_000n || estimate > STEP_GAS_LIMIT) return refuse('the transaction asks for more gas than a payment step needs')
  const gas = estimate * 5n / 4n
  return gas > STEP_GAS_LIMIT ? STEP_GAS_LIMIT : gas
}

/** Signs one transaction under the nonce ledger and checks the bytes that came back are that transaction and no other. */
async function signStep (run: Run, step: SignStep, gas: bigint): Promise<{ readonly raw: Uint8Array, readonly txid: string, readonly nonce: number }> {
  const key = keyOf(run)
  return await run.nonces.exclusive(key, async (floor) => {
    if (run.signal.aborted) throw new LegError('unavailable', 'the payment was cancelled before it was signed')
    const nonce = Math.max(await run.ports.eth.transactionCount(run.from, run.signal), floor)
    const raw = await run.ports.sign.ethereum({
      from: run.from, to: step.to, ...(step.value === 0n ? {} : { value: hexOf(step.value) }), data: step.data, nonce, gas: Number(gas),
      maxFeePerGas: hexOf(run.fees.maxFeePerGas), maxPriorityFeePerGas: hexOf(run.fees.maxPriorityFeePerGas), chainId: run.chainId
    }, run.payer, run.signal)
    if (run.deps.now() >= run.leg.expiresAt) throw new LegError('refused', 'the quote ended before the signature was made')
    const read = readSignedTransaction(raw)
    const is = read !== null && read.chainId === run.chainId && read.nonce === nonce && read.to === step.to.toLowerCase() && read.value === step.value && read.gas === gas &&
      read.maxFeePerGas === run.fees.maxFeePerGas && sameBytes(read.data, step.data)
    if (!is) throw new LegError('refused', 'the signed transaction is not the one that was confirmed')
    run.nonces.take(key, nonce)
    return { raw, txid: read.txid, nonce }
  })
}

/** A transaction the next one depends on: signed, sent once and waited for until a verified receipt shows it went through. */
async function sendAndWait (run: Run, step: SignStep): Promise<void> {
  checkTime(run)
  const signed = await signStep(run, step, await gasFor(run, step))
  try {
    await run.ports.eth.send(signed.raw, run.signal)
  } catch (error) {
    // A send whose outcome is not known may still be mined: the receipt decides. One the network refused, or never took, ends the payment.
    if (!(error instanceof PortError) || error.kind !== 'unknown') {
      run.nonces.release(keyOf(run), signed.nonce)
      throw new LegError('unavailable', 'the network did not take a transaction the payment needs')
    }
  }
  const sleep = run.deps.sleep ?? wait
  while (!run.signal.aborted && run.deps.now() < run.leg.expiresAt) {
    const found = await run.ports.eth.receipt(signed.txid, run.chainId, run.signal).catch(() => null)
    if (found !== null && found.verified && found.receipt.transactionHash.toLowerCase() === signed.txid) {
      if (found.receipt.status === 1) return
      return refuse('a transaction the payment needs did not go through')
    }
    await sleep(POLL_MS, run.signal)
  }
  throw new LegError('unavailable', 'a transaction the payment needs was not mined before the quote ended')
}

async function begin (deps: ChannelExecutorDeps, nonces: NonceLedger, facilitator: string, input: ConfirmedLeg, signal: AbortSignal): Promise<LegState> {
  if (!isConfirmedLeg(input)) return refuse('a payment starts only from a route the person confirmed')
  const { leg, prepared, payer } = input
  const asset = readDirectAsset(leg.from)
  const out = readDirectAsset(leg.to)
  if (leg.facilitator !== facilitator) return refuse('not a leg of this facilitator')
  if (asset === undefined || asset.kind === 'bitcoin' || asset.test || out === undefined || out.kind !== 'token' || out.test || out.chainId !== asset.chainId) return refuse('the leg is not between assets of Ethereum that can be carried out here')
  if (leg.input !== prepared.input || prepared.output < leg.output) return refuse('the prepared leg is not the one that was confirmed')
  if (!deps.receiptsProvable()) return refuse('the payment could not be checked: the light client is off')
  const payee = readPayee(input.destination)
  if ('reason' in payee) return refuse(`the payee is not one that can be paid: ${payee.message}`)
  const memo = deps.stepsOf(facilitator, leg, input.destination)
  if (memo === undefined) return refuse('the steps of this payment are no longer at hand; ask for the payment again')
  const read = readSteps(memo.steps, { from: leg.from, input: leg.input, contracts: memo.contracts, signs: memo.signs })
  if (!read.ok) return refuse('the steps of this payment are not within what its quote allowed')

  const ports = deps.portsFor(payer.origin)
  if (await ports.eth.chainId(signal) !== asset.chainId) return refuse('the wallet is not on the network of this payment')
  const from = await ports.eth.address(payer, signal)
  const fees = await ports.eth.fees(signal)
  if (!ethFeesInBounds(fees)) return refuse('the network asks a fee above what Orivon pays')
  const run: Run = { deps, nonces, ports, payer, chainId: asset.chainId, from, fees, leg, signal }
  checkTime(run)

  const moved = read.steps.reduce((sum, step) => sum + step.value, 0n)
  const feeCap = STEP_GAS_ESTIMATE * BigInt(read.steps.length) * fees.maxFeePerGas
  const [coin, held] = await Promise.all([ports.eth.balance(from, signal), asset.kind === 'token' ? ports.eth.tokenBalance(asset.token.contract, from, signal) : Promise.resolve(0n)])
  if (asset.kind === 'token' ? held < leg.input || coin < feeCap : coin < moved + feeCap) return refuse('the paying address does not hold enough for this payment')

  const last = read.steps[read.steps.length - 1] as SignStep
  for (const step of read.steps.slice(0, -1)) await sendAndWait(run, step)
  checkTime(run)
  const signed = await signStep(run, last, await gasFor(run, last))
  return {
    executor: CHANNEL_EXECUTOR_ID,
    phase: 'signed',
    network: 'ethereum',
    payer: payer.origin,
    chainId: asset.chainId,
    from,
    nonce: signed.nonce,
    signedHex: bytesToHex(signed.raw),
    txid: signed.txid,
    expected: { kind: 'token', to: payee.address, amount: leg.output.toString(), token: out.token.contract, senders: memo.contracts },
    signedAt: deps.now()
  }
}

type Payout = { readonly outcome: 'paid', readonly amount: bigint, readonly ref?: string } | { readonly outcome: 'failed' } | { readonly outcome: 'waiting' }
const WAITING: Payout = { outcome: 'waiting' }

/** What the person's node shows of the payout once the person's own transaction is mined. */
async function payout (deps: ChannelExecutorDeps, claims: Set<string>, facilitator: string, state: LegState, signal: AbortSignal): Promise<Payout> {
  const { token, to, amount } = { token: state.expected.token, to: state.expected.to, amount: state.expected.amount }
  if (token === undefined || state.chainId === undefined) return WAITING
  const { eth } = deps.portsFor(state.payer)
  const least = BigInt(amount)
  const own = await eth.receipt(state.txid, state.chainId, signal).catch(() => null)
  if (own === null || !own.verified || own.receipt.status !== 1 || own.receipt.transactionHash.toLowerCase() !== state.txid) return WAITING
  const direct = paidTo(own.receipt.logs, token, to)
  if (direct >= least) return { outcome: 'paid', amount: direct }

  const said = readStatus(await deps.statusOf(facilitator, state.payer, state.txid, signal).catch(() => undefined))
  if (said.state === 'failed') return { outcome: 'failed' }
  if (said.state !== 'sent') return WAITING
  // The transaction the facilitator names is read from the chain like any other. It counts only when it is another transaction than the
  // person's, after it, and carries one Transfer of the output to this destination, at least the amount, sent by a contract the quote named
  // and not already the payout that ended another leg: a busy payee receives other payers' payments of the same token.
  const senders = state.expected.senders
  if (senders === undefined || said.transaction === state.txid) return WAITING
  const named = await eth.receipt(said.transaction, state.chainId, signal).catch(() => null)
  if (named === null || !named.verified || named.receipt.status !== 1 || named.receipt.transactionHash.toLowerCase() !== said.transaction || named.receipt.blockNumber < own.receipt.blockNumber) return WAITING
  for (const found of transfersTo(named.receipt.logs, token, to, senders)) {
    const ref = `${said.transaction}:${String(found.at)}`
    if (found.amount < least || claims.has(ref)) continue
    claims.add(ref)
    return { outcome: 'paid', amount: found.amount, ref }
  }
  return WAITING
}

/** The executor of one installed facilitator's legs. */
export function createChannelExecutor (deps: ChannelExecutorDeps, facilitator: string): LegExecutor {
  const nonces = deps.nonces ?? createNonceLedger()
  const claims = deps.claims ?? new Set<string>()
  const ethereumFor = (origin: string): EthereumDeps => {
    const { eth, sign } = deps.portsFor(origin)
    return { now: deps.now, testNetworks: () => false, receiptsProvable: deps.receiptsProvable, eth, sign, nonces }
  }
  return {
    id: CHANNEL_EXECUTOR_ID,
    async start (input, signal) {
      try {
        return await begin(deps, nonces, facilitator, input, signal)
      } catch (error) {
        throw asLegError(error)
      }
    },
    async advance (state, signal) {
      if (state.executor !== CHANNEL_EXECUTOR_ID) return refuse('not a leg of an installed facilitator')
      if (isAbsorbing(state.phase)) return state
      try {
        // The send and the person's own receipt are the direct transfer's; it is shown the leg as a plain Ether send so that a mined
        // transaction is all it judges, and what the leg is for is judged here, from the payout.
        const mined = await advanceEthereum(ethereumFor(state.payer), { ...state, expected: { kind: 'ether', to: state.expected.to, amount: '0' } }, signal)
        const next: LegState = { ...mined, expected: state.expected }
        if (next.phase !== 'done') return next
        const paid = await payout(deps, claims, facilitator, next, signal)
        if (paid.outcome === 'paid') return { ...next, phase: 'done', delivered: paid.amount.toString(), ...(paid.ref === undefined ? {} : { payout: paid.ref }) }
        if (paid.outcome === 'failed') return failed(next, 'the facilitator could not finish the payment')
        return { ...next, phase: 'confirming' }
      } catch (error) {
        // A step that could not read leaves the state as it was: the runner asks again, and the bytes held are the same.
        if (error instanceof LegError && error.kind === 'refused') throw error
        return state
      }
    },
    adopt: (state) => {
      adoptEthereum(nonces, state)
      if (state.payout !== undefined) claims.add(state.payout)
    }
  }
}
