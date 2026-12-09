// The executor of the Uniswap facilitator: a confirmed swap leg becomes one signed router call. A coin pays inside the call; a token first lets
// Permit2 take exactly the cap and Permit2 let the router take it until the quote ends (two transactions that are sent and mined here, each
// confirmed by the person, and harmless to repeat). Only the router call is held unsent for the runner: `advance` is the direct transfer's, and
// the leg is done when the light client shows the token reach the payee for exactly the amount asked.

import { bytesToHex } from '@noble/hashes/utils.js'
import { APPROVAL_GAS_LIMIT, priceRoutes, readPayee, SWAP_GAS_LIMIT, UNISWAP_ID } from '../../../payments/facilitators/uniswap.js'
import type { PricedRoute } from '../../../payments/facilitators/uniswap.js'
import { amountInMaxOf, approvalsFor, readSwapPair, swapCall, tokenAllowanceCall } from '../../../payments/facilitators/uniswap-swap.js'
import type { Approval, SwapPair } from '../../../payments/facilitators/uniswap-swap.js'
import { ethFeesInBounds } from '../../../payments/fees.js'
import type { EthFees } from '../../../payments/fees.js'
import { gasReserve } from '../../../payments/gas-reserve.js'
import { readSignedTransaction } from '../../../wallet/eth/eth-signed.js'
import { decodePermit2Allowance, encodePermit2Allowance, firstWord } from '../../../wallet/eth/uniswap-calls.js'
import { PERMIT2 } from '../../../wallet/eth/eth-known.js'
import { MSG_SENDER } from '../../../wallet/eth/uniswap-contracts.js'
import type { PaymentPorts } from './direct-transfer.js'
import { abandonEthereum, adoptEthereum, advanceEthereum } from './ethereum-transfer.js'
import type { EthereumDeps } from './ethereum-transfer.js'
import type { ConfirmedLeg, Graces, LegExecutor, LegState, Payer, PendingStep, SentReport } from './executor.js'
import { createGraces, isConfirmedLeg, LegError, refuse, refuseFee, refuseFeeBounds, reportSent } from './executor.js'
import { adoptStep, holdLeg, holdStep, releaseHold, settleHold, stepHeld, unholdStep } from './ethereum-holds.js'
import type { NonceLedger } from './nonce-ledger.js'
import { createNonceLedger } from './nonce-ledger.js'
import { PortError } from './ports.js'

export const UNISWAP_EXECUTOR_ID = 'uniswap'

/** `eth_call` through the person's node for the paying site. */
export type CallPort = (to: string, data: Uint8Array, signal: AbortSignal) => Promise<Uint8Array>

export type UniswapPorts = Pick<PaymentPorts, 'eth' | 'sign'> & { readonly call: CallPort }

export interface UniswapExecutorDeps {
  readonly now: () => number
  /** A clock a step of the wall clock cannot move (`performance.now`): the grace after a send is measured on both. */
  readonly monotonic: () => number
  /** Whether a mainnet receipt can be proven: provisionally, that the person's first Ethereum node is on and working (`../receipts-provable.ts`). */
  readonly receiptsProvable: () => boolean
  readonly portsFor: (origin: string) => UniswapPorts
  readonly nonces?: NonceLedger
  /** Waits `ms`; ends early, quietly, when `signal` aborts. */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>
}

/** How long the quote must still have left before anything is signed, and how often a receipt is looked for. */
export const MIN_LEFT_MS = 20_000
export const POLL_MS = 3_000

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

interface Run {
  readonly deps: UniswapExecutorDeps
  readonly nonces: NonceLedger
  readonly graces: Graces
  readonly ports: UniswapPorts
  readonly payer: Payer
  readonly chainId: number
  readonly from: string
  readonly fees: EthFees
  readonly leg: ConfirmedLeg['leg']
  readonly signal: AbortSignal
  /** Tells the runner of an allowance before it goes to the network. */
  readonly report: SentReport
}

const keyOf = (run: Run): string => `${String(run.chainId)}:${run.from.toLowerCase()}`

function checkTime (run: Run): void {
  if (run.signal.aborted) throw new LegError('unavailable', 'the payment was cancelled before it was signed')
  if (run.deps.now() >= run.leg.expiresAt - MIN_LEFT_MS) refuse('the quote has ended; ask for the payment again')
}

/** The gas of a call: the node's estimate with a quarter more, bounded. */
async function gasFor (run: Run, call: { readonly to: string, readonly data: Uint8Array, readonly value?: bigint }, limit: bigint): Promise<bigint> {
  let estimate: bigint
  try {
    estimate = BigInt(await run.ports.eth.estimateGas({ from: run.from, to: call.to, data: call.data, ...(call.value === undefined || call.value === 0n ? {} : { value: call.value }) }, run.signal))
  } catch {
    throw new LegError('unavailable', 'the transaction could not be simulated: the price may have moved past the limit, or the network did not answer')
  }
  if (estimate < 21_000n || estimate > limit) return refuse('the transaction asks for more gas than a swap needs')
  const gas = estimate * 5n / 4n
  return gas > limit ? limit : gas
}

/** The lowest nonce free for the next signature of a sequence that holds one turn of the ledger: each signature moves it past the nonce it took. */
interface Turn { floor: number }

/** Signs one call at the sequence's turn of the nonce ledger and checks the bytes that came back are that call and no other. */
async function signCall (run: Run, turn: Turn, call: { readonly to: string, readonly data: Uint8Array, readonly value: bigint }, gas: bigint): Promise<{ readonly raw: Uint8Array, readonly txid: string, readonly nonce: number }> {
  if (run.signal.aborted) throw new LegError('unavailable', 'the payment was cancelled before it was signed')
  const nonce = run.nonces.free(keyOf(run), Math.max(await run.ports.eth.transactionCount(run.from, run.signal), turn.floor))
  const raw = await run.ports.sign.ethereum({
    from: run.from, to: call.to, ...(call.value === 0n ? {} : { value: hexOf(call.value) }), data: call.data, nonce, gas: Number(gas),
    maxFeePerGas: hexOf(run.fees.maxFeePerGas), maxPriorityFeePerGas: hexOf(run.fees.maxPriorityFeePerGas), chainId: run.chainId
  }, run.payer, run.signal)
  if (run.deps.now() >= run.leg.expiresAt) throw new LegError('refused', 'the quote ended before the signature was made')
  const read = readSignedTransaction(raw)
  const is = read !== null && read.chainId === run.chainId && read.nonce === nonce && read.to === call.to.toLowerCase() && read.value === call.value && read.gas === gas &&
    read.maxFeePerGas === run.fees.maxFeePerGas && sameBytes(read.data, call.data)
  if (!is) throw new LegError('refused', 'the signed transaction is not the one that was confirmed')
  run.nonces.take(keyOf(run), nonce)
  turn.floor = run.nonces.free(keyOf(run), nonce + 1)
  return { raw, txid: read.txid, nonce }
}

/**
 * An allowance, signed, sent once and waited for until a verified receipt shows it went through. From its send it holds the address, and it goes on holding it when
 * the quote ends before a block has it: the leg ends, its record keeps the transaction, and a payment from the address waits until the chain shows it gone.
 */
async function approve (run: Run, turn: Turn, approval: Approval): Promise<void> {
  checkTime(run)
  const call = { to: approval.to, data: approval.data, value: 0n }
  const signed = await signCall(run, turn, call, await gasFor(run, call, APPROVAL_GAS_LIMIT))
  const step: PendingStep = { chainId: run.chainId, from: run.from, nonce: signed.nonce, txid: signed.txid, sentAt: run.deps.now() }
  const unsent = (why: string, kind: 'unavailable' | 'refused' = 'unavailable'): never => {
    unholdStep(run.nonces, step)
    run.nonces.release(keyOf(run), signed.nonce)
    turn.floor = signed.nonce
    throw new LegError(kind, why)
  }
  // Recorded before the send: a quit inside a send whose outcome is not known must leave the record, and a record that cannot be kept sends nothing, and ends the
  // payment at once: asking the person to sign again would fail the same way.
  if (!run.report.announce('allowance', step)) return unsent('the payment could not be saved before the allowance was sent', 'refused')
  holdStep(run.nonces, run.ports.eth, run.graces, step, true)
  try {
    await run.ports.eth.send(signed.raw, run.signal)
  } catch (error) {
    // A send whose outcome is not known may still be mined: the receipt decides. One the network refused, or never took, ends the payment.
    if (!(error instanceof PortError) || error.kind !== 'unknown') {
      run.report.refused()
      return unsent('the network did not take the allowance')
    }
  }
  run.report.went('allowance')
  const sleep = run.deps.sleep ?? wait
  while (!run.signal.aborted && run.deps.now() < run.leg.expiresAt) {
    const found = await run.ports.eth.receipt(signed.txid, run.chainId, run.signal).catch(() => null)
    if (found !== null && found.verified && found.receipt.transactionHash.toLowerCase() === signed.txid) {
      run.report.mined()
      unholdStep(run.nonces, step)
      if (found.receipt.status === 1) return
      return refuse('an allowance the swap needs did not go through')
    }
    await sleep(POLL_MS, run.signal)
  }
  throw new LegError('unavailable', 'the allowance was not mined before the quote ended')
}

/** The approvals this swap lacks, read from the chain: the token's allowance of Permit2, and Permit2's of the router until the quote ends. */
async function missingApprovals (run: Run, pair: SwapPair, cap: bigint, deadline: bigint): Promise<readonly Approval[]> {
  const planned = approvalsFor(pair, cap, deadline)
  const allowance = tokenAllowanceCall(pair, run.from)
  if (planned === undefined || allowance === undefined) return []
  const [token, permit2] = await Promise.all([
    run.ports.call(allowance.to, allowance.data, run.signal),
    run.ports.call(PERMIT2, encodePermit2Allowance(run.from, allowance.to, pair.deployment.router), run.signal)
  ]).catch(() => { throw new LegError('unavailable', 'the allowances could not be read') })
  const held = firstWord(token)
  const lent = decodePermit2Allowance(permit2)
  if (held === null || lent === null) throw new LegError('unavailable', 'the allowances could not be read')
  return [...held >= cap ? [] : [planned.token], ...lent.amount >= cap && lent.expiration >= deadline ? [] : [planned.permit2]]
}

async function begin (deps: UniswapExecutorDeps, nonces: NonceLedger, graces: Graces, input: ConfirmedLeg, signal: AbortSignal): Promise<LegState> {
  if (!isConfirmedLeg(input)) return refuse('a payment starts only from a route the person confirmed')
  const { leg, prepared, payer } = input
  const pair = readSwapPair(leg.from, leg.to)
  if (leg.facilitator !== UNISWAP_ID || leg.mechanism !== 'swap' || pair === undefined) return refuse('not a leg of Uniswap')
  const router = pair.deployment.router
  if (leg.input !== prepared.input || leg.output !== prepared.output || !sameAddress(prepared.target, router)) return refuse('the prepared leg is not the one that was confirmed')
  if (!deps.receiptsProvable()) return refuse('the payment could not be checked: Helios, the Ethereum light client, is off')
  const payee = readPayee(input.destination)
  if ('reason' in payee) return refuse(`the payee is not one that can be paid: ${payee.message}`)

  const ports = deps.portsFor(payer.origin)
  const chainId = pair.deployment.chainId
  if (await ports.eth.chainId(signal) !== chainId) return refuse('the wallet is not on the network of this payment')
  const from = await ports.eth.address(payer, signal)
  const fees = await ports.eth.fees(signal)
  if (!ethFeesInBounds(fees)) return refuseFeeBounds(fees)
  const run: Run = { deps, nonces, graces, ports, payer, chainId, from, fees, leg, signal, report: reportSent(input.sent) }
  checkTime(run)

  // The allowances and the swap are one turn of the ledger: a payment held unsent cannot be put between them. Everything the signatures depend on is read at the
  // turn, after any wait for an earlier payment from the address: the quote's time, the price with the cap the person confirmed, the allowances the swap lacks and
  // the balance a payment that went before may have spent.
  const signed = await nonces.exclusive(keyOf(run), async (floor) => {
    checkTime(run)
    const priced: PricedRoute | null = await priceRoutes(async (to, data) => await ports.call(to, data, signal).catch(() => null), pair, leg.output, signal)
    if (priced === null) throw new LegError('unavailable', 'no pool prices the swap now')
    if (priced.amountIn > leg.input) return refuse('the price has moved past the limit that was confirmed')

    // What the swap may spend is the confirmed limit or, when the price is lower now, that price and its margin: no wrap and no allowance is above the fresh quote.
    const cap = amountInMaxOf(priced.amountIn) < leg.input ? amountInMaxOf(priced.amountIn) : leg.input
    const deadline = BigInt(Math.floor(leg.expiresAt / 1000))
    const swap = swapCall({ pair, route: priced.route, amountOut: leg.output, amountInMax: cap, recipient: sameAddress(payee.address, from) ? MSG_SENDER : payee.address, deadline })
    const approvals = await missingApprovals(run, pair, cap, deadline)
    const [coin, held] = await Promise.all([ports.eth.balance(from, signal), pair.input.kind === 'token' ? ports.eth.tokenBalance(pair.input.token.contract, from, signal) : Promise.resolve(0n)])
    // A coin is paid inside the call, which can be simulated now. A token's call can only be simulated once its allowances are mined, so before the first of them is sent the
    // Ether must cover every transaction of the leg at the most each may be given: the same figure the planner reserved, for the allowances this swap lacks.
    const early = pair.input.kind === 'coin' ? await gasFor(run, swap, SWAP_GAS_LIMIT) : undefined
    const feeCap = early === undefined ? gasReserve({ kind: 'swap', approvals: approvals.length }, fees) : early * fees.maxFeePerGas
    if (pair.input.kind === 'token' && held < cap) return refuseFee('input')
    if (pair.input.kind === 'coin' ? coin < swap.value + feeCap : coin < feeCap) return refuseFee()

    const turn: Turn = { floor }
    for (const approval of approvals) await approve(run, turn, approval)
    checkTime(run)
    const gas = early ?? await gasFor(run, swap, SWAP_GAS_LIMIT)
    const last = await signCall(run, turn, swap, gas)
    // Held from the signature to a block, still inside the turn: no payment is let in between.
    holdLeg(nonces, { chainId, from, nonce: last.nonce, signedAt: deps.now(), txid: last.txid }, deps.now())
    return last
  }, signal, input.waiting)
  return {
    executor: UNISWAP_EXECUTOR_ID,
    phase: 'signed',
    network: 'ethereum',
    payer: payer.origin,
    chainId,
    from,
    nonce: signed.nonce,
    signedHex: bytesToHex(signed.raw),
    txid: signed.txid,
    expected: { kind: 'token', to: payee.address, amount: leg.output.toString(), token: pair.output.contract },
    signedAt: deps.now()
  }
}

export function createUniswapExecutor (deps: UniswapExecutorDeps): LegExecutor {
  const nonces = deps.nonces ?? createNonceLedger(deps.monotonic)
  const graces = createGraces(deps.now, deps.monotonic)
  const ethereumFor = (origin: string): EthereumDeps => {
    const { eth, sign } = deps.portsFor(origin)
    return { now: deps.now, graces, testNetworks: () => false, receiptsProvable: deps.receiptsProvable, eth, sign, nonces }
  }
  return {
    id: UNISWAP_EXECUTOR_ID,
    async start (input, signal) {
      try {
        return await begin(deps, nonces, graces, input, signal)
      } catch (error) {
        throw asLegError(error)
      }
    },
    async advance (state, signal) {
      if (state.executor !== UNISWAP_EXECUTOR_ID) return refuse('not a leg of Uniswap')
      const ethereum = ethereumFor(state.payer)
      return await stepHeld({ nonces, now: deps.now, eth: ethereum.eth }, state, async () => await advanceEthereum(ethereum, state, signal), signal)
    },
    async abandon (state, signal) {
      if (state.executor !== UNISWAP_EXECUTOR_ID) return refuse('not a leg of Uniswap')
      const ended = await abandonEthereum(ethereumFor(state.payer), state, signal)
      settleHold(nonces, ended ?? state, deps.now())
      return ended
    },
    adopt: (state) => { adoptEthereum(nonces, state); settleHold(nonces, state, deps.now()) },
    adoptStep: (step, payer) => { adoptStep(nonces, ethereumFor(payer).eth, graces, step) },
    release: (state) => { if (state.executor === UNISWAP_EXECUTOR_ID) releaseHold(nonces, state, graces) }
  }
}
