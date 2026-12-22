// The executor of the legs of a facilitator the person installed. The facilitator's page chose which transactions the leg needs, but
// only the browser signs them, and only after each one is held to what the quote named: the signature goes through the Account like
// any other, so the person reads Orivon's own decoding of it. Every transaction but the last is signed, sent and waited for here (an
// allowance the last one needs); the last is held unsent for the runner, as every executor does. The leg is done only when the
// person's own node shows the output token reach the destination, in the person's transaction or in one the facilitator names as its
// payout and that carries the person's deposit; what the facilitator says of its progress moves nothing but a wish to look.

import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { readDirectAsset } from '../../../payments/assets.js'
import { readPayee } from '../../../payments/facilitators/uniswap.js'
import { readSteps } from '../../../payments/facilitator-steps.js'
import type { SignStep } from '../../../payments/facilitator-steps.js'
import { ethFeesInBounds, STEP_GAS_LIMIT } from '../../../payments/fees.js'
import type { EthFees } from '../../../payments/fees.js'
import { gasReserve } from '../../../payments/gas-reserve.js'
import type { Leg } from '../../../payments/types.js'
import { readSignedTransaction } from '../../../wallet/eth/eth-signed.js'
import { isPinnedContract } from '../../../wallet/eth/tokens.js'
import type { StepsMemo } from '../facilitator-channel.js'
import { readStatus } from '../facilitator-channel.js'
import type { PaymentPorts } from './direct-transfer.js'
import { abandonEthereum, adoptEthereum, advanceEthereum } from './ethereum-transfer.js'
import type { EthereumDeps } from './ethereum-transfer.js'
import type { ConfirmedLeg, Graces, LegExecutor, LegState, Payer, PendingStep, SentReport } from './executor.js'
import { createGraces, failed, isAbsorbing, isConfirmedLeg, LegError, refuse, refuseFee, refuseFeeBounds, reportSent } from './executor.js'
import { adoptStep, holdLeg, holdStep, releaseHold, settleHold, stepHeld, unholdStep } from './ethereum-holds.js'
import type { NonceLedger } from './nonce-ledger.js'
import { createNonceLedger } from './nonce-ledger.js'
import { containsBytes, logsCarry, transfersTo } from './facilitator-payout.js'
import type { EthLog, EthPort, EthReceipt } from './ports.js'
import { PortError } from './ports.js'

/** The executor id every installed facilitator's legs are stored under. */
export const CHANNEL_EXECUTOR_ID = 'facilitator-channel'

/** How long the quote must still have left before anything is signed, and how often a receipt is looked for. */
export const MIN_LEFT_MS = 20_000
export const POLL_MS = 3_000

export interface ChannelExecutorDeps {
  readonly now: () => number
  /** A clock a step of the wall clock cannot move (`performance.now`): the grace after a send is measured on both. */
  readonly monotonic: () => number
  /** Whether a mainnet receipt can be proven: provisionally, that the person's first Ethereum node is on and working (`../receipts-provable.ts`). */
  readonly receiptsProvable: () => boolean
  readonly portsFor: (origin: string) => Pick<PaymentPorts, 'eth' | 'sign'>
  readonly nonces?: NonceLedger
  /** Waits `ms`; ends early, quietly, when `signal` aborts. */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  /** What the facilitator answered at `prepare` for this leg and destination, or undefined once it is forgotten. */
  readonly stepsOf: (facilitator: string, leg: Leg, destination: string) => StepsMemo | undefined
  /** Payouts a facilitator named that already ended a leg (`<txid>:<position>`), shared by every facilitator's executor so one payout ends one leg. */
  readonly claims?: Set<string>
  /** `status` of the facilitator for the person's transaction, on behalf of the paying site; rejects when it cannot be asked. */
  readonly statusOf: (facilitator: string, origin: string, transaction: string, signal: AbortSignal) => Promise<unknown>
}

const hexOf = (value: bigint): string => `0x${value.toString(16)}`
const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, index) => byte === b[index])
const asLegError = (error: unknown): LegError => error instanceof LegError ? error : new LegError('unavailable', 'a service the payment needs did not answer')

const wait = async (ms: number, signal: AbortSignal): Promise<void> => await new Promise<void>((resolve) => {
  const timer = setTimeout(done, ms)
  signal.addEventListener('abort', done, { once: true })
  function done (): void {
    clearTimeout(timer)
    signal.removeEventListener('abort', done)
    resolve()
  }
})

/** What the logs show of `token` reaching `to`: the sum of its Transfer events to that address. */
export function paidTo (logs: readonly EthLog[], token: string, to: string): bigint {
  return transfersTo(logs, token, to).reduce((sum, found) => sum + found.amount, 0n)
}

interface Run {
  readonly deps: ChannelExecutorDeps
  readonly nonces: NonceLedger
  readonly graces: Graces
  readonly ports: Pick<PaymentPorts, 'eth' | 'sign'>
  readonly payer: Payer
  readonly chainId: number
  readonly from: string
  readonly fees: EthFees
  readonly leg: Leg
  readonly signal: AbortSignal
  /** Tells the runner of a step before the last before it goes to the network. */
  readonly report: SentReport
}

const keyOf = (run: Run): string => `${String(run.chainId)}:${run.from.toLowerCase()}`

function checkTime (run: Run): void {
  if (run.signal.aborted) throw new LegError('unavailable', 'the payment was cancelled before it was signed')
  if (run.deps.now() >= run.leg.expiresAt - MIN_LEFT_MS) refuse('the quote has ended; ask for the payment again')
}

/** The gas of a transaction: the node's estimate with a quarter more, bounded. */
async function gasFor (run: Run, step: SignStep, cap: bigint): Promise<bigint> {
  let estimate: bigint
  try {
    estimate = BigInt(await run.ports.eth.estimateGas({ from: run.from, to: step.to, data: step.data, ...(step.value === 0n ? {} : { value: step.value }) }, run.signal))
  } catch {
    throw new LegError('unavailable', 'the transaction could not be simulated: the price may have moved, or the network did not answer')
  }
  if (estimate < 21_000n || estimate > cap) return refuse('the transaction asks for more gas than a payment step needs')
  const gas = estimate * 5n / 4n
  return gas > cap ? cap : gas
}

/** The lowest nonce free for the next signature of a sequence that holds one turn of the ledger: each signature moves it past the nonce it took. */
interface Turn { floor: number }

/** Signs one transaction at the sequence's turn of the nonce ledger and checks the bytes that came back are that transaction and no other. */
async function signStep (run: Run, turn: Turn, step: SignStep, gas: bigint): Promise<{ readonly raw: Uint8Array, readonly txid: string, readonly nonce: number }> {
  if (run.signal.aborted) throw new LegError('unavailable', 'the payment was cancelled before it was signed')
  const nonce = run.nonces.free(keyOf(run), Math.max(await run.ports.eth.transactionCount(run.from, run.signal), turn.floor))
  const raw = await run.ports.sign.ethereum({
    from: run.from, to: step.to, ...(step.value === 0n ? {} : { value: hexOf(step.value) }), data: step.data, nonce, gas: Number(gas),
    maxFeePerGas: hexOf(run.fees.maxFeePerGas), maxPriorityFeePerGas: hexOf(run.fees.maxPriorityFeePerGas), chainId: run.chainId
  }, run.payer, run.signal)
  if (run.deps.now() >= run.leg.expiresAt) throw new LegError('refused', 'the quote ended before the signature was made')
  const read = readSignedTransaction(raw)
  const is = read !== null && read.chainId === run.chainId && read.nonce === nonce && read.to === step.to.toLowerCase() && read.value === step.value && read.gas === gas &&
    read.maxFeePerGas === run.fees.maxFeePerGas && sameBytes(read.data, step.data)
  if (!is) throw new LegError('refused', 'the signed transaction is not the one that was confirmed')
  run.nonces.take(keyOf(run), nonce)
  turn.floor = run.nonces.free(keyOf(run), nonce + 1)
  return { raw, txid: read.txid, nonce }
}

/**
 * A transaction the next one depends on: signed, sent once and waited for until a verified receipt shows it went through. From its send it holds the address, and it
 * goes on holding it when the quote ends before a block has it: the leg ends, its record keeps the transaction, and a payment from the address waits until the chain
 * shows it gone.
 */
async function sendAndWait (run: Run, turn: Turn, step: SignStep, cap: bigint): Promise<void> {
  checkTime(run)
  const signed = await signStep(run, turn, step, await gasFor(run, step, cap))
  const pending: PendingStep = { chainId: run.chainId, from: run.from, nonce: signed.nonce, txid: signed.txid, sentAt: run.deps.now() }
  const unsent = (why: string, kind: 'unavailable' | 'refused' = 'unavailable'): never => {
    unholdStep(run.nonces, pending)
    run.nonces.release(keyOf(run), signed.nonce)
    turn.floor = signed.nonce
    throw new LegError(kind, why)
  }
  // Recorded before the send: a quit inside a send whose outcome is not known must leave the record, and a record that cannot be kept sends nothing, and ends the
  // payment at once: asking the person to sign again would fail the same way.
  if (!run.report.announce('step', pending)) return unsent('the payment could not be saved before a transaction it needs was sent', 'refused')
  holdStep(run.nonces, run.ports.eth, run.graces, pending, true)
  try {
    await run.ports.eth.send(signed.raw, run.signal)
  } catch (error) {
    // A send whose outcome is not known may still be mined: the receipt decides. One the network refused, or never took, ends the payment.
    if (!(error instanceof PortError) || error.kind !== 'unknown') {
      run.report.refused()
      return unsent('the network did not take a transaction the payment needs')
    }
  }
  run.report.went('step')
  const sleep = run.deps.sleep ?? wait
  while (!run.signal.aborted && run.deps.now() < run.leg.expiresAt) {
    const found = await run.ports.eth.receipt(signed.txid, run.chainId, run.signal).catch(() => null)
    if (found !== null && found.verified && found.receipt.transactionHash.toLowerCase() === signed.txid) {
      run.report.mined()
      unholdStep(run.nonces, pending)
      if (found.receipt.status === 1) return
      return refuse('a transaction the payment needs did not go through')
    }
    await sleep(POLL_MS, run.signal)
  }
  throw new LegError('unavailable', 'a transaction the payment needs was not mined before the quote ended')
}

async function begin (deps: ChannelExecutorDeps, nonces: NonceLedger, graces: Graces, facilitator: string, input: ConfirmedLeg, signal: AbortSignal): Promise<LegState> {
  if (!isConfirmedLeg(input)) return refuse('a payment starts only from a route the person confirmed')
  const { leg, prepared, payer } = input
  const asset = readDirectAsset(leg.from)
  const out = readDirectAsset(leg.to)
  if (leg.facilitator !== facilitator) return refuse('not a leg of this facilitator')
  if (asset === undefined || asset.kind === 'bitcoin' || asset.test || out === undefined || out.kind !== 'token' || out.test || out.chainId !== asset.chainId) return refuse('the leg is not between assets of Ethereum that can be carried out here')
  if (leg.input !== prepared.input || prepared.output < leg.output) return refuse('the prepared leg is not the one that was confirmed')
  if (!deps.receiptsProvable()) return refuse('the payment could not be checked: Helios, the Ethereum light client, is off')
  const payee = readPayee(input.destination)
  if ('reason' in payee) return refuse(`the payee is not one that can be paid: ${payee.message}`)
  const memo = deps.stepsOf(facilitator, leg, input.destination)
  if (memo === undefined) return refuse('the steps of this payment are no longer at hand; ask for the payment again')
  const read = readSteps(memo.steps, { from: leg.from, input: leg.input, contracts: memo.contracts, signs: memo.signs, until: leg.expiresAt })
  if (!read.ok) return refuse('the steps of this payment are not within what its quote allowed')

  const ports = deps.portsFor(payer.origin)
  if (await ports.eth.chainId(signal) !== asset.chainId) return refuse('the wallet is not on the network of this payment')
  const from = await ports.eth.address(payer, signal)
  const fees = await ports.eth.fees(signal)
  if (!ethFeesInBounds(fees)) return refuseFeeBounds(fees)
  const run: Run = { deps, nonces, graces, ports, payer, chainId: asset.chainId, from, fees, leg, signal, report: reportSent(input.sent) }
  checkTime(run)

  const moved = read.steps.reduce((sum, step) => sum + step.value, 0n)
  // Every step is signed at up to the cap, and the last cannot be simulated before the ones ahead of it are mined: the Ether must cover all of them before the first is sent.
  const caps = memo.gas?.map(BigInt) ?? []
  const capOf = (at: number): bigint => caps[at] ?? STEP_GAS_LIMIT
  const feeCap = gasReserve({ kind: 'steps', count: read.steps.length, caps }, fees)
  const last = read.steps[read.steps.length - 1] as SignStep
  // The steps are one turn of the ledger: a payment held unsent cannot be put between them. The quote's time and the balance a payment that went before may
  // have spent are read at the turn, after any wait for an earlier payment from the address.
  const signed = await nonces.exclusive(keyOf(run), async (floor) => {
    checkTime(run)
    const [coin, held] = await Promise.all([ports.eth.balance(from, signal), asset.kind === 'token' ? ports.eth.tokenBalance(asset.token.contract, from, signal) : Promise.resolve(0n)])
    if (asset.kind === 'token' && held < leg.input) return refuseFee('input')
    if (asset.kind === 'token' ? coin < feeCap : coin < moved + feeCap) return refuseFee()
    const turn: Turn = { floor }
    for (const [at, step] of read.steps.slice(0, -1).entries()) await sendAndWait(run, turn, step, capOf(at))
    checkTime(run)
    const final = await signStep(run, turn, last, await gasFor(run, last, capOf(read.steps.length - 1)))
    // Held from the signature to a block, still inside the turn: no payment is let in between.
    holdLeg(nonces, { chainId: asset.chainId, from, nonce: final.nonce, signedAt: deps.now(), txid: final.txid }, deps.now())
    return final
  }, signal, input.waiting)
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
    // A token the quote named (the one that goes in, for its approval) is never a contract whose Transfer pays out.
    expected: { kind: 'token', to: payee.address, amount: leg.output.toString(), token: out.token.contract, senders: memo.contracts.filter((named) => !isPinnedContract(named)) },
    signedAt: deps.now()
  }
}

type Payout = { readonly outcome: 'paid', readonly amount: bigint, readonly ref?: string } | { readonly outcome: 'failed' } | { readonly outcome: 'waiting' }
const WAITING: Payout = { outcome: 'waiting' }

/**
 * Whether the payout carries the id of the person's deposit: in a log a contract the quote named wrote, or in the input of the transaction,
 * which is read through the light client like the receipt and counts only when it checked it. Another payer's transfer to the same payee
 * carries neither, whichever contract sent it.
 */
async function carriesDeposit (eth: EthPort, chainId: number, named: EthReceipt, senders: readonly string[], deposit: string, signal: AbortSignal): Promise<boolean> {
  const id = hexToBytes(deposit.slice(2))
  if (logsCarry(named.logs, senders, id)) return true
  const sent = await eth.input(named.transactionHash, chainId, signal).catch(() => null)
  return sent !== null && sent.verified && sent.transactionHash.toLowerCase() === named.transactionHash.toLowerCase() && containsBytes(sent.input, id)
}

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
  // person's, after it, carries the person's deposit, and holds one Transfer of the output to this destination, at least the amount, sent by
  // a contract the quote named and not already the payout that ended another leg: a busy payee receives other payers' payments of the same token.
  const senders = state.expected.senders
  if (senders === undefined || said.transaction === undefined || said.transaction === state.txid) return WAITING
  const named = await eth.receipt(said.transaction, state.chainId, signal).catch(() => null)
  if (named === null || !named.verified || named.receipt.status !== 1 || named.receipt.transactionHash.toLowerCase() !== said.transaction || named.receipt.blockNumber < own.receipt.blockNumber) return WAITING
  const found = transfersTo(named.receipt.logs, token, to, senders).find((candidate) => candidate.amount >= least && !claims.has(`${said.transaction}:${String(candidate.at)}`))
  if (found === undefined || !await carriesDeposit(eth, state.chainId, named.receipt, senders, state.txid, signal)) return WAITING
  const ref = `${said.transaction}:${String(found.at)}`
  claims.add(ref)
  return { outcome: 'paid', amount: found.amount, ref }
}

/** The executor of one installed facilitator's legs. */
export function createChannelExecutor (deps: ChannelExecutorDeps, facilitator: string): LegExecutor {
  const nonces = deps.nonces ?? createNonceLedger(deps.monotonic)
  const claims = deps.claims ?? new Set<string>()
  const graces = createGraces(deps.now, deps.monotonic)
  const ethereumFor = (origin: string): EthereumDeps => {
    const { eth, sign } = deps.portsFor(origin)
    return { now: deps.now, graces, testNetworks: () => false, receiptsProvable: deps.receiptsProvable, eth, sign, nonces }
  }
  return {
    id: CHANNEL_EXECUTOR_ID,
    async start (input, signal) {
      try {
        return await begin(deps, nonces, graces, facilitator, input, signal)
      } catch (error) {
        throw asLegError(error)
      }
    },
    async advance (state, signal) {
      if (state.executor !== CHANNEL_EXECUTOR_ID) return refuse('not a leg of an installed facilitator')
      if (isAbsorbing(state.phase)) return state
      const ethereum = ethereumFor(state.payer)
      return await stepHeld({ nonces, now: deps.now, eth: ethereum.eth }, state, async () => {
        // The send and the person's own receipt are the direct transfer's; it is shown the leg as a plain Ether send so that a mined
        // transaction is all it judges, and what the leg is for is judged here, from the payout.
        const mined = await advanceEthereum(ethereum, { ...state, expected: { kind: 'ether', to: state.expected.to, amount: '0' } }, signal)
        const next: LegState = { ...mined, expected: state.expected }
        if (next.phase !== 'done') return next
        const paid = await payout(deps, claims, facilitator, next, signal)
        if (paid.outcome === 'paid') return { ...next, phase: 'done', delivered: paid.amount.toString(), ...(paid.ref === undefined ? {} : { payout: paid.ref }) }
        if (paid.outcome === 'failed') return failed(next, 'the facilitator could not finish the payment')
        return { ...next, phase: 'confirming' }
      }, signal)
    },
    async abandon (state, signal) {
      if (state.executor !== CHANNEL_EXECUTOR_ID) return refuse('not a leg of an installed facilitator')
      const ended = await abandonEthereum(ethereumFor(state.payer), state, signal)
      settleHold(nonces, ended ?? state, deps.now())
      return ended
    },
    adopt: (state) => {
      adoptEthereum(nonces, state)
      settleHold(nonces, state, deps.now())
      if (state.payout !== undefined) claims.add(state.payout)
    },
    adoptStep: (step, payer) => { adoptStep(nonces, ethereumFor(payer).eth, graces, step) },
    release: (state) => { if (state.executor === CHANNEL_EXECUTOR_ID) releaseHold(nonces, state, graces) }
  }
}
