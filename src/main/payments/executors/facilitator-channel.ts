// The executor of the legs of a facilitator the person installed. The facilitator's page chose what the leg needs, but only the browser
// signs, and only after each transaction is held to what the quote named: the signature goes through the Account like any other, so the
// person reads Orivon's own decoding of it. A leg is Ethereum calls, or a Bitcoin deposit to an address the page gave. Every call but the
// last is signed, sent and waited for here (an allowance the last one needs); the last, or the deposit, is held unsent for the runner, as
// every executor does. The leg is over when its payout is shown: a token by a Transfer the person's own node proves, Ether or Bitcoin by
// the transaction the facilitator names being in a block, an invoice by the proof the facilitator gives, which the browser keeps unread.
// The facilitator's word that it is returned, that it failed, or that the person must sign a later step is taken.

import { bytesToHex } from '@noble/hashes/utils.js'
import { readDirectAsset } from '../../../payments/assets.js'
import { decodeBolt11 } from '../../../payments/bolt11.js'
import type { PreparedLeg } from '../../../payments/facilitator.js'
import { readSteps } from '../../../payments/facilitator-steps.js'
import type { SignStep } from '../../../payments/facilitator-steps.js'
import { ethFeesInBounds, STEP_GAS_LIMIT } from '../../../payments/fees.js'
import type { EthFees } from '../../../payments/fees.js'
import { gasReserve } from '../../../payments/gas-reserve.js'
import type { AssetRef, Leg } from '../../../payments/types.js'
import { sameAsset } from '../../../payments/types.js'
import { decodeAddress } from '../../../wallet/btc/btc-address.js'
import { readSignedTransaction } from '../../../wallet/eth/eth-signed.js'
import { isPinnedContract } from '../../../wallet/eth/tokens.js'
import { isPinnedContract as isContractOfTheBrowser } from '../../../wallet/eth/claimed-selectors.js'
import { parseAddress, toChecksumAddress } from '../../../wallet/sign-payloads/eth-address.js'
import type { StepsMemo } from '../facilitator-channel.js'
import { abandonBitcoin, advanceBitcoin, DEPOSIT_LATE_FAILURE, SEEN_STEP_MS, signDeposit, startBitcoin, watchSend } from './coins-transfer.js'
import type { BitcoinDeps } from './coins-transfer.js'
import { transferNames } from '../leg-names.js'
import type { PaymentPorts } from './direct-transfer.js'
import { abandonEthereum, adoptEthereum, advanceEthereum, startEthereum } from './numbered-transfer.js'
import type { EthereumDeps } from './numbered-transfer.js'
import type { ConfirmedLeg, Expected, Graces, LegExecutor, LegState, Payer, PendingStep, SentReport } from './executor.js'
import { createGraces, failed, isAbsorbing, isConfirmedLeg, LegError, refuse, RefundAccountError, refuseFee, refuseFeeBounds, reportSent, sendRecorded, undelivered } from './executor.js'
import { adoptStep, holdLeg, holdStep, releaseHold, settleHold, stepHeld, unholdStep } from './place-holds.js'
import type { PlaceLedger } from './place-ledger.js'
import { createPlaceLedger } from './place-ledger.js'
import { payout, settled, transfersTo } from './facilitator-payout.js'
import type { PayoutDeps } from './facilitator-payout.js'
import type { EthLog } from './ports.js'
import { PortError } from './ports.js'
import { createUnresolvedSends } from './unresolved-sends.js'
import type { UnresolvedSends } from './unresolved-sends.js'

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
  /** Whether the person has test networks on: a plain transfer of a test asset is signed only then. Left out, they are off. */
  readonly testNetworks?: () => boolean
  readonly portsFor: (origin: string) => PaymentPorts
  readonly nonces?: PlaceLedger
  /** The Bitcoin sends that were tried and that no node shows, which a deposit is built against; shared with every executor that sends Bitcoin for the same coins. */
  readonly unresolved?: UnresolvedSends
  /** Waits `ms`; ends early, quietly, when `signal` aborts. */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  /** What the facilitator answered at `prepare` for this leg and destination, or undefined once it is forgotten. */
  readonly stepsOf: (facilitator: string, leg: Leg, destination: string) => StepsMemo | undefined
  /** Payouts a facilitator named that already ended a leg (`<txid>:<position>`), shared by every facilitator's executor so one payout ends one leg. */
  readonly claims?: Set<string>
  readonly statusOf: PayoutDeps['statusOf']
}

const hexOf = (value: bigint): string => `0x${value.toString(16)}`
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
  readonly nonces: PlaceLedger
  readonly graces: Graces
  readonly ports: PaymentPorts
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

function checkCancelled (signal: AbortSignal): void {
  if (signal.aborted) throw new LegError('unavailable', 'the payment was cancelled before it was signed')
}

function checkTime (run: Pick<Run, 'deps' | 'leg' | 'signal'>): void {
  checkCancelled(run.signal)
  if (run.deps.now() >= run.leg.expiresAt - MIN_LEFT_MS) refuse('the quote has ended; ask for the payment again')
}

/** The gas of a transaction: the node's estimate with a quarter more, bounded by the cap the quote stated for this signature. */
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
  checkCancelled(run.signal)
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

/** A Lightning invoice is a destination of its own kind: nothing the browser reads shows it paid. */
const isInvoice = (asset: AssetRef): boolean => asset.code === 'LN_0_1' && asset.asset === 'BTC'

/** The payee as an address, or why funds sent there could not be taken back: not an address, the zero address, or a contract the browser pins (a token, a router, a stand-in a router reads). */
function readPayee (destination: string): { readonly address: string } | { readonly refused: string } {
  const bytes = parseAddress(destination)
  if (bytes === null) return { refused: 'not an Ethereum address' }
  if (bytes.every((byte) => byte === 0)) return { refused: 'the zero address cannot give funds back' }
  if (isContractOfTheBrowser(destination)) return { refused: 'that address is a contract that cannot give funds back' }
  return { address: toChecksumAddress(bytes) }
}

/** What the leg must pay out, from its output asset and destination; an invoice is kept by its payment hash. */
function expectedOf (leg: Leg, destination: string, inputChain: number | undefined, contracts: readonly string[]): Expected {
  const amount = leg.output.toString()
  if (isInvoice(leg.to)) {
    try {
      return { kind: 'bitcoin', to: bytesToHex(decodeBolt11(destination).paymentHash), amount }
    } catch {
      return refuse('the invoice cannot be read')
    }
  }
  const out = readDirectAsset(leg.to)
  if (out === undefined) return refuse('the leg is not between assets that can be carried out here')
  if (out.kind === 'bitcoin') return decodeAddress(destination) === null ? refuse('the payee is not a Bitcoin address') : { kind: 'bitcoin', to: destination, amount }
  if (out.test || (inputChain !== undefined && out.chainId !== inputChain)) return refuse('the leg is not between assets that can be carried out here')
  const payee = readPayee(destination)
  if ('refused' in payee) return refuse(`the payee is not one that can be paid: ${payee.refused}`)
  if (out.kind === 'ether') return { kind: 'ether', to: payee.address, amount }
  // A token the quote named (the one that goes in, for its approval) is never a contract whose Transfer pays out. A deposit's quote names no contract at all, and then none is asked of the sender.
  return { kind: 'token', to: payee.address, amount, token: out.token.contract, ...(contracts.length === 0 ? {} : { senders: contracts.filter((named) => !isPinnedContract(named)) }) }
}

/** The key of the leg must still be the one the main Account gives at its index: nothing is signed with another Account. */
async function checkKey (ports: PaymentPorts, prepared: PreparedLeg, payer: Payer, signal: AbortSignal): Promise<void> {
  const { key } = prepared
  if (key === undefined) return
  if (bytesToHex(await ports.btc.legKey(key.index, payer, signal)) !== key.publicKey) throw new RefundAccountError(key.account)
}

const tooLate = (now: number, sendBy: number | undefined): boolean => sendBy !== undefined && now >= sendBy

const kept = (prepared: PreparedLeg): Pick<LegState, 'keep' | 'key' | 'sendBy'> => ({
  ...(prepared.keep === undefined ? {} : { keep: prepared.keep }),
  ...(prepared.key === undefined ? {} : { key: prepared.key }),
  ...(prepared.deposit?.sendBy === undefined ? {} : { sendBy: prepared.deposit.sendBy })
})

async function beginDeposit (deps: ChannelExecutorDeps, unresolved: UnresolvedSends, graces: Graces, facilitator: string, input: ConfirmedLeg, signal: AbortSignal): Promise<LegState> {
  const { leg, prepared, payer } = input
  const { deposit } = prepared
  if (deposit === undefined || prepared.target !== deposit.to) return refuse('the prepared leg names no deposit for this Bitcoin payment')
  const { sendBy } = deposit
  // The browser forgets the steps at the end of the quote and at a restart. A deposit was held to its quote when it was prepared and is stored whole with the leg, so one that says
  // until when it may be sent stands without them, and is held to that time in place of its quote's: an Account may take minutes to sign.
  const memo = deps.stepsOf(facilitator, leg, input.destination)
  if (memo === undefined && sendBy === undefined) return refuse('the steps of this payment are no longer at hand; ask for the payment again')
  if (memo !== undefined && memo.shape !== 'deposit') return refuse('the quote did not say this leg is paid by a deposit')
  if (memo?.memoBytes !== undefined && new TextEncoder().encode(deposit.memo ?? '').length > memo.memoBytes) return refuse('the deposit memo is longer than the quote said')
  const expected = expectedOf(leg, input.destination, undefined, memo?.contracts ?? [])
  if (expected.kind !== 'bitcoin' && !deps.receiptsProvable()) return refuse('the payment could not be checked: Helios, the Ethereum light client, is off')
  if (tooLate(deps.now(), sendBy)) return refuse('the time to send this deposit has passed')
  const checkLeft = (): void => { if (sendBy === undefined) checkTime({ deps, leg, signal }); else checkCancelled(signal) }
  checkLeft()
  const ports = deps.portsFor(payer.origin)
  await checkKey(ports, prepared, payer, signal)
  const feeRate = Math.max(deposit.feeRate ?? 0, memo?.feeRate ?? 0)
  const signed = await signDeposit({ now: deps.now, graces, btc: ports.btc, sign: ports.sign, unresolved }, {
    payer, to: deposit.to, amount: leg.input, ...(deposit.memo === undefined ? {} : { memo: deposit.memo }), ...(feeRate === 0 ? {} : { feeRate })
  }, signal)
  checkLeft()
  if (tooLate(deps.now(), sendBy)) throw new LegError('refused', 'the time to send this deposit passed before it was signed')
  return {
    executor: CHANNEL_EXECUTOR_ID,
    phase: 'signed',
    network: 'bitcoin',
    payer: payer.origin,
    from: signed.from,
    signedHex: bytesToHex(signed.raw),
    txid: signed.txid,
    expected,
    signedAt: deps.now(),
    ...kept(prepared)
  }
}

/** A plain transfer, whoever offered it, is the browser's own send: its transaction is built, bounded and read back here, and it is done when the chain shows it moved the asset. */
async function beginTransfer (ethereum: EthereumDeps, bitcoin: BitcoinDeps, input: ConfirmedLeg, signal: AbortSignal): Promise<LegState> {
  const { leg, prepared } = input
  const asset = readDirectAsset(leg.from)
  if (asset === undefined || !sameAsset(leg.from, leg.to)) return refuse('not an asset a transfer moves')
  if (prepared.deposit !== undefined || prepared.key !== undefined || prepared.keep !== undefined) return refuse('the prepared leg asks for more than a transfer')
  const signed = asset.kind === 'bitcoin' ? await startBitcoin(bitcoin, input, signal) : await startEthereum(ethereum, input, asset, signal)
  return { ...signed, executor: CHANNEL_EXECUTOR_ID, ...transferNames(leg.from.code, leg.from.asset, signed.expected) }
}

async function begin (deps: ChannelExecutorDeps, nonces: PlaceLedger, unresolved: UnresolvedSends, graces: Graces, facilitator: string, input: ConfirmedLeg, signal: AbortSignal): Promise<LegState> {
  if (!isConfirmedLeg(input)) return refuse('a payment starts only from a route the person confirmed')
  const { leg, prepared, payer } = input
  const asset = readDirectAsset(leg.from)
  if (leg.facilitator !== facilitator) return refuse('not a leg of this facilitator')
  if (leg.input !== prepared.input || prepared.output < leg.output) return refuse('the prepared leg is not the one that was confirmed')
  if (leg.mechanism === 'transfer') {
    const { eth, btc, sign } = deps.portsFor(payer.origin)
    const shared = { now: deps.now, graces, sign }
    return await beginTransfer({ ...shared, eth, nonces, receiptsProvable: deps.receiptsProvable, testNetworks: deps.testNetworks ?? (() => false) }, { ...shared, btc, unresolved }, input, signal)
  }
  if (asset?.kind === 'bitcoin') return await beginDeposit(deps, unresolved, graces, facilitator, input, signal)
  if (asset === undefined || asset.test || prepared.deposit !== undefined) return refuse('the leg is not between assets that can be carried out here')
  if (!deps.receiptsProvable()) return refuse('the payment could not be checked: Helios, the Ethereum light client, is off')
  const memo = deps.stepsOf(facilitator, leg, input.destination)
  if (memo === undefined) return refuse('the steps of this payment are no longer at hand; ask for the payment again')
  const expected = expectedOf(leg, input.destination, asset.chainId, memo.contracts)
  const read = readSteps(memo.steps, { from: leg.from, input: leg.input, contracts: memo.contracts, signs: memo.signs, until: leg.expiresAt })
  if (!read.ok) return refuse('the steps of this payment are not within what its quote allowed')

  const ports = deps.portsFor(payer.origin)
  if (await ports.eth.chainId(signal) !== asset.chainId) return refuse('the wallet is not on the network of this payment')
  const from = await ports.eth.address(payer, signal)
  const fees = await ports.eth.fees(signal)
  if (!ethFeesInBounds(fees)) return refuseFeeBounds(fees)
  const run: Run = { deps, nonces, graces, ports, payer, chainId: asset.chainId, from, fees, leg, signal, report: reportSent(input.sent) }
  checkTime(run)
  await checkKey(ports, prepared, payer, signal)

  const moved = read.steps.reduce((sum, step) => sum + step.value, 0n)
  const caps = read.steps.map((_, at) => memo.gas?.[at] === undefined ? STEP_GAS_LIMIT : BigInt(memo.gas[at]))
  // Every step is signed at up to its cap, and the last cannot be simulated before the ones ahead of it are mined: the Ether must cover all of them before the first is sent.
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
    for (const [at, step] of read.steps.slice(0, -1).entries()) await sendAndWait(run, turn, step, caps[at] as bigint)
    checkTime(run)
    const final = await signStep(run, turn, last, await gasFor(run, last, caps[caps.length - 1] as bigint))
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
    expected,
    signedAt: deps.now(),
    ...kept(prepared)
  }
}

/** The executor of one installed facilitator's legs. */
export function createChannelExecutor (deps: ChannelExecutorDeps, facilitator: string): LegExecutor {
  const nonces = deps.nonces ?? createPlaceLedger(deps.monotonic)
  const claims = deps.claims ?? new Set<string>()
  const graces = createGraces(deps.now, deps.monotonic)
  const unresolved = deps.unresolved ?? createUnresolvedSends()
  const ethereumFor = (origin: string): EthereumDeps => {
    const { eth, sign } = deps.portsFor(origin)
    return { now: deps.now, graces, testNetworks: () => false, receiptsProvable: deps.receiptsProvable, eth, sign, nonces }
  }
  const bitcoinFor = (origin: string): BitcoinDeps => {
    const { btc, sign } = deps.portsFor(origin)
    return { now: deps.now, graces, btc, sign, unresolved }
  }
  const tracked = (state: LegState, signal?: AbortSignal): LegState => {
    if (state.network === 'bitcoin') unresolved.track(state, sendRecorded(state, graces), signal)
    return state
  }
  const judged = async (state: LegState, ownBlock: number, signal: AbortSignal): Promise<LegState> => {
    const mined = state.depositMined ?? { block: ownBlock, at: deps.now() }
    return settled({ ...state, depositMined: mined }, await payout(deps, claims, facilitator, state, ownBlock, signal))
  }

  /** The step of a plain transfer: the chain alone says what became of it. */
  async function stepTransfer (state: LegState, signal: AbortSignal): Promise<LegState> {
    if (state.network === 'bitcoin') return tracked(await advanceBitcoin(bitcoinFor(state.payer), state, signal), signal)
    const ethereum = { ...ethereumFor(state.payer), testNetworks: deps.testNetworks ?? (() => false) }
    return await stepHeld({ nonces, now: deps.now, eth: ethereum.eth }, state, async () => await advanceEthereum(ethereum, state, signal), signal)
  }

  async function stepBitcoin (state: LegState, signal: AbortSignal): Promise<LegState> {
    const late = tooLate(deps.now(), state.sendBy)
    // The send is the direct transfer's; it is shown the leg as a plain send, so that a mined deposit is all it judges.
    const next = await advanceBitcoin(bitcoinFor(state.payer), { ...state, expected: { kind: 'bitcoin', to: state.expected.to, amount: '0' } }, signal, late ? { send: false } : {})
    const leg = tracked({ ...undelivered(next), expected: state.expected }, signal)
    if (next.phase !== 'done') return leg
    const seenAt = leg.seenAt === undefined || deps.now() - leg.seenAt >= SEEN_STEP_MS ? deps.now() : leg.seenAt
    return await judged({ ...leg, phase: 'confirming', seenAt }, 0, signal)
  }

  async function stepEthereum (state: LegState, signal: AbortSignal): Promise<LegState> {
    const ethereum = ethereumFor(state.payer)
    return await stepHeld({ nonces, now: deps.now, eth: ethereum.eth }, state, async () => {
      let current = state
      let sender = ethereum
      if (tooLate(deps.now(), current.sendBy)) {
        // Past its time the bytes are never sent, nor sent again.
        sender = { ...ethereum, eth: { ...ethereum.eth, send: async () => { throw new PortError('unavailable') } } }
        if (current.phase === 'signed' && !sendRecorded(current, graces)) {
          const gone = await abandonEthereum(ethereum, current, signal)
          if (gone === undefined) return current
          if (gone.phase === 'failed') return { ...gone, failure: DEPOSIT_LATE_FAILURE }
          current = { ...gone, phase: 'broadcast' }
        }
      }
      // The send and the person's own receipt are the direct transfer's; it is shown the leg as a plain Ether send so that a mined
      // transaction is all it judges, and what the leg is for is judged here, from the payout.
      const mined = await advanceEthereum(sender, { ...current, expected: { kind: 'ether', to: current.expected.to, amount: '0' } }, signal)
      const next: LegState = { ...mined, expected: current.expected }
      if (next.phase !== 'done') return next
      const { eth } = deps.portsFor(next.payer)
      const own = next.chainId === undefined ? null : await eth.receipt(next.txid, next.chainId, signal).catch(() => null)
      if (own === null || !own.verified || own.receipt.status !== 1 || own.receipt.transactionHash.toLowerCase() !== next.txid) return { ...next, phase: 'confirming' }
      const leg = { ...undelivered(next), phase: 'confirming' as const }
      const { token, to, amount } = leg.expected
      const direct = token === undefined ? 0n : paidTo(own.receipt.logs, token, to)
      const ownBlock = own.receipt.blockNumber
      if (token !== undefined && direct >= BigInt(amount)) return settled({ ...leg, depositMined: leg.depositMined ?? { block: ownBlock, at: deps.now() } }, { outcome: 'paid', amount: direct })
      return await judged(leg, ownBlock, signal)
    }, signal)
  }

  return {
    id: CHANNEL_EXECUTOR_ID,
    async start (input, signal) {
      try {
        return await begin(deps, nonces, unresolved, graces, facilitator, input, signal)
      } catch (error) {
        throw asLegError(error)
      }
    },
    async advance (state, signal) {
      if (state.executor !== CHANNEL_EXECUTOR_ID) return refuse('not a leg of an installed facilitator')
      // A signed later step is sent and followed by the one that takes it; a leg whose coins came back has nothing left.
      if (isAbsorbing(state.phase) || state.phase === 'refunded' || state.step !== undefined) return state
      if (state.move !== undefined) return await stepTransfer(state, signal)
      if (state.phase === 'refund-pending') {
        const found = settled(state, await payout(deps, claims, facilitator, state, state.depositMined?.block ?? 0, signal))
        return found.phase === 'done' || found.phase === 'refunded' ? found : state
      }
      return state.network === 'bitcoin' ? await stepBitcoin(state, signal) : await stepEthereum(state, signal)
    },
    async abandon (state, signal) {
      if (state.executor !== CHANNEL_EXECUTOR_ID) return refuse('not a leg of an installed facilitator')
      if (state.network === 'bitcoin') {
        const gone = await abandonBitcoin(bitcoinFor(state.payer), state, signal)
        return gone === undefined ? undefined : tracked(gone, signal)
      }
      const ended = await abandonEthereum(ethereumFor(state.payer), state, signal)
      settleHold(nonces, ended ?? state, deps.now())
      return ended
    },
    async watch (state, signal) {
      return state.executor === CHANNEL_EXECUTOR_ID && state.network === 'bitcoin' ? await watchSend(bitcoinFor(state.payer), state, signal) : state
    },
    adopt: (state) => {
      adoptEthereum(nonces, state)
      settleHold(nonces, state, deps.now())
      if (state.executor === CHANNEL_EXECUTOR_ID) tracked(state)
      if (state.payout !== undefined) claims.add(state.payout)
    },
    adoptStep: (step, payer) => { adoptStep(nonces, ethereumFor(payer).eth, graces, step) },
    // A deposit that may have reached the network keeps holding its coins unless the person dismissed it.
    release: (state, dismissed) => {
      if (state.executor !== CHANNEL_EXECUTOR_ID) return
      if (state.network !== 'bitcoin') releaseHold(nonces, state, graces)
      else if (dismissed === true || !sendRecorded(state, graces)) unresolved.forget(state.txid)
    }
  }
}
