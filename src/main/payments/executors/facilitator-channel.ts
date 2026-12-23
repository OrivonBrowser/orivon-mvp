// The executor of the legs of a facilitator the person installed. The facilitator's page chose what the leg needs, but only the browser
// signs, and only after each transaction is held to what the quote named: the signature goes through the Account like any other, so the
// person reads Orivon's own decoding of it. A leg is Ethereum calls, or a Bitcoin deposit to an address the page gave. Every call but the
// last is signed, sent and waited for here (an allowance the last one needs); the last, or the deposit, is held unsent for the runner, as
// every executor does. The leg is over when its payout is shown: a token by a Transfer the person's own node proves, Ether or Bitcoin by
// the transaction the facilitator names being in a block, an invoice by the proof the facilitator gives, which the browser keeps unread.
// The facilitator's word that it is returned, that it failed, or that the person must sign a later step is taken.

import { bytesToHex } from '@noble/hashes/utils.js'
import { NATIVE_SYMBOL, readDirectAsset } from '../../../payments/assets.js'
import { decodeBolt11 } from '../../../payments/bolt11.js'
import type { PreparedLeg } from '../../../payments/facilitator.js'
import { readSteps } from '../../../payments/facilitator-steps.js'
import { STEP_GAS_LIMIT } from '../../../payments/fees.js'
import type { AssetRef, Leg, PayeeJudge } from '../../../payments/types.js'
import { sameAsset } from '../../../payments/types.js'
import { isPinnedContract } from '../../../trust/claimed-calls.js'
import { parseAddress, toChecksumAddress } from '../../../trust/evm-address.js'
import { isTokenContract, MAINNET_CHAIN_ID } from '../../../trust/payment-pins.js'
import { unitsAt } from '../holdings.js'
import { payeeJudge } from '../payee-judge.js'
import type { StepsMemo } from '../facilitator-channel.js'
import { createCryptoPort, followedStep, lineReads } from './crypto-port.js'
import type { CryptoPort, MoneyFor } from './crypto-port.js'
import { abandonTransfer, adoptPlace, advanceTransfer, SEEN_STEP_MS, watchTransfer } from './chain-transfer.js'
import { signedOut } from './chain-port.js'
import type { SendSigned } from './chain-port.js'
import type { TransferDeps } from './chain-transfer.js'
import { checkCancelled, costOf, moneyOf, signInLine, signOverCoins } from './move-signer.js'
import type { Line, MoveSignerDeps, SignedTransaction, SignOperation, SourceFor, Turn } from './move-signer.js'
import type { Move } from '../../wallet/crypto-money.js'
import type { PayingSource } from '../../wallet/paying-source.js'
import { transferNames } from '../leg-names.js'
import type { PaymentPorts } from './ports.js'
import type { ConfirmedLeg, Expected, Graces, LegExecutor, LegState, Payer, PendingStep, SentReport } from './executor.js'
import { createGraces, isAbsorbing, isConfirmedLeg, LegError, refuse, RefundAccountError, refuseFee, reportSent, sendRecorded, undelivered } from './executor.js'
import { callOf, isFeeRefusal, LATER_STEP_TRIES, plannedSteps } from './planned-steps.js'
import type { PlannedStep } from './planned-steps.js'
import { adoptStep, holdLeg, keyOfLeg, holdStep, releaseHold, settleHold, stepHeld, unholdStep } from './place-holds.js'
import type { PlaceLedger } from './place-ledger.js'
import { createPlaceLedger } from './place-ledger.js'
import { payout, settled, transfersTo } from './facilitator-payout.js'
import type { PayoutDeps } from './facilitator-payout.js'
import type { EthLog } from './ports.js'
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
  /** How signed bytes are sent, whatever coin they are of: a leg's own, and those of a transaction it sends ahead of its own. */
  readonly send: SendSigned
  /** The money of the Crypto of a coin, which says what became of a leg's transaction and where the line of its address stands. */
  readonly money: MoneyFor
  /** The address a payment is made from, with the keys its Crypto may ask for. */
  readonly source: SourceFor
  /** Has the wallet show a transaction to the person and the Account sign it. */
  readonly sign: SignOperation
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
  readonly port: CryptoPort
  readonly payer: Payer
  readonly signer: MoveSignerDeps
  readonly source: PayingSource
  readonly line: Line
  readonly leg: Leg
  readonly signal: AbortSignal
  /** Tells the runner of a step before the last before it goes to the network. */
  readonly report: SentReport
}

/** The line of an address on a chain, by the name the ledger has it under. */
const lineOf = (chainId: number, from: string): Line => ({ chainId, key: keyOfLeg({ chainId, from }) })

function checkTime (run: Pick<Run, 'deps' | 'leg' | 'signal'>): void {
  checkCancelled(run.signal)
  if (run.deps.now() >= run.leg.expiresAt - MIN_LEFT_MS) refuse('the quote has ended; ask for the payment again')
}

/**
 * Signs one step at the sequence's turn of the ledger. A signature made after the quote ended is used for nothing. The steps ahead of a later one were sent, so a fee it cannot be signed at is waited
 * out, `LATER_STEP_TRIES` times and while the quote lasts, before the leg ends for it.
 */
async function signStep (run: Run, turn: Turn, step: PlannedStep): Promise<SignedTransaction & { readonly place: number }> {
  const inTime = (): void => { if (run.deps.now() >= run.leg.expiresAt) throw new LegError('refused', 'the quote ended before the signature was made') }
  for (let tries = 0; ; tries += 1) {
    try {
      return await signInLine(run.signer, { ...step, code: run.leg.from.code, source: run.source, payer: run.payer, inTime }, run.line, turn, run.signal)
    } catch (error) {
      if (step.most === undefined || !isFeeRefusal(error) || tries === LATER_STEP_TRIES) throw error
      await (run.deps.sleep ?? wait)(POLL_MS * 2 ** tries, run.signal)
      if (run.signal.aborted || run.deps.now() >= run.leg.expiresAt - MIN_LEFT_MS) throw error
    }
  }
}

/**
 * A transaction the next one depends on: signed, sent once and waited for until a verified receipt shows it went through. From its send it holds the address, and it
 * goes on holding it when the quote ends before a block has it: the leg ends, its record keeps the transaction, and a payment from the address waits until the chain
 * shows it gone.
 */
async function sendAndWait (run: Run, turn: Turn, step: PlannedStep): Promise<void> {
  checkTime(run)
  const signed = await signStep(run, turn, step)
  const pending: PendingStep = { chainId: run.line.chainId, from: run.source.address, nonce: signed.place, txid: signed.txid, sentAt: run.deps.now(), signedHex: bytesToHex(signed.raw) }
  const unsent = (why: string, kind: 'unavailable' | 'refused' = 'unavailable'): never => {
    unholdStep(run.nonces, pending)
    run.nonces.release(run.line.key, signed.place)
    turn.floor = signed.place
    throw new LegError(kind, why)
  }
  // Recorded before the send: a quit inside a send whose outcome is not known must leave the record, and a record that cannot be kept sends nothing, and ends the
  // payment at once: asking the person to sign again would fail the same way.
  if (!run.report.announce('step', pending)) return unsent('the payment could not be saved before a transaction it needs was sent', 'refused')
  const sent = followedStep(pending, run.payer.origin)
  holdStep(run.nonces, lineReads(run.port, sent), run.graces, pending, true)
  const answer = await run.deps.send({ code: run.leg.from.code, raw: bytesToHex(signed.raw), payer: run.payer.origin }, run.signal)
  // A send whose outcome is not known may still be mined: the receipt decides. One the network refused, or that reached nobody, ends the payment.
  if (answer === 'refused' || answer === 'unsent') {
    run.report.refused()
    return unsent('the network did not take a transaction the payment needs')
  }
  run.report.went('step')
  const sleep = run.deps.sleep ?? wait
  while (!run.signal.aborted && run.deps.now() < run.leg.expiresAt) {
    const seen = await run.port.look(sent, run.signal)
    if (seen?.proven === true && (seen.state === 'mined' || seen.state === 'failed')) {
      run.report.mined()
      unholdStep(run.nonces, pending)
      if (seen.state === 'mined') return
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
  if (isPinnedContract(destination)) return { refused: 'that address is a contract that cannot give funds back' }
  return { address: toChecksumAddress(bytes) }
}

/** The payee of a payment, EIP-55, or a refusal when funds sent there could not be taken back. */
function payableAddress (destination: string): string {
  const payee = readPayee(destination)
  return 'refused' in payee ? refuse(`the payee is not one that can be paid: ${payee.refused}`) : payee.address
}

/** Who says whether an address of a coin can be paid, for this payer: the active Crypto of the coin. */
const judgeFor = (deps: ChannelExecutorDeps, payer: Payer): PayeeJudge => payeeJudge((code, signal) => deps.money(code, payer.origin, signal))

/** The payee of a payout in a coin whose addresses the browser does not read, as its Crypto judges it. A Crypto that does not answer has said nothing of it. */
async function judgedPayee (judge: PayeeJudge, asset: AssetRef, destination: string): Promise<string> {
  const verdict = await judge(asset, destination)
  if (verdict === 'unjudged') throw new LegError('unavailable', 'no Crypto of the coin said whether the payee can be paid')
  return verdict === 'refused' ? refuse('the payee is not a Bitcoin address') : destination
}

/** What the leg must pay out, from its output asset and destination; an invoice is kept by its payment hash. */
async function expectedOf (judge: PayeeJudge, leg: Leg, destination: string, inputChain: number | undefined, contracts: readonly string[]): Promise<Expected> {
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
  if (out.kind === 'bitcoin') return { kind: 'bitcoin', to: await judgedPayee(judge, leg.to, destination), amount }
  if (out.test || (inputChain !== undefined && out.chainId !== inputChain)) return refuse('the leg is not between assets that can be carried out here')
  const payee = payableAddress(destination)
  if (out.kind === 'ether') return { kind: 'ether', to: payee, amount }
  // A token the quote named (the one that goes in, for its approval) is never a contract whose Transfer pays out. A deposit's quote names no contract at all, and then none is asked of the sender.
  return { kind: 'token', to: payee, amount, token: out.token.contract, ...(contracts.length === 0 ? {} : { senders: contracts.filter((named) => !isTokenContract(named)) }) }
}

/** The key of the leg must still be the one the main Account gives at its index: nothing is signed with another Account. */
async function checkKey (ports: PaymentPorts, prepared: PreparedLeg, payer: Payer, signal: AbortSignal): Promise<void> {
  const { key } = prepared
  if (key === undefined) return
  if (bytesToHex(await ports.btc.legKey(key.index, payer, signal)) !== key.publicKey) throw new RefundAccountError(key.account)
}

/** Whether the transaction of a leg is of a test network, whose blocks no node proves. */
const isTestLeg = (state: LegState): boolean => state.chainId !== undefined && state.chainId !== MAINNET_CHAIN_ID

const tooLate = (now: number, sendBy: number | undefined): boolean => sendBy !== undefined && now >= sendBy

const kept = (prepared: PreparedLeg): Pick<LegState, 'keep' | 'key' | 'sendBy'> => ({
  ...(prepared.keep === undefined ? {} : { keep: prepared.keep }),
  ...(prepared.key === undefined ? {} : { key: prepared.key }),
  ...(prepared.deposit?.sendBy === undefined ? {} : { sendBy: prepared.deposit.sendBy })
})

/** The coins a signed transaction with no place in line spends, as its record keeps them. */
const coinsOf = ({ spends }: SignedTransaction): Pick<LegState, 'spends'> => spends === undefined || spends.length === 0 ? {} : { spends }

async function beginDeposit (deps: ChannelExecutorDeps, signer: MoveSignerDeps, facilitator: string, input: ConfirmedLeg, signal: AbortSignal): Promise<LegState> {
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
  const expected = await expectedOf(judgeFor(deps, payer), leg, input.destination, undefined, memo?.contracts ?? [])
  if (expected.kind !== 'bitcoin' && !deps.receiptsProvable()) return refuse('the payment could not be checked: Helios, the Ethereum light client, is off')
  if (tooLate(deps.now(), sendBy)) return refuse('the time to send this deposit has passed')
  const checkLeft = (): void => { if (sendBy === undefined) checkTime({ deps, leg, signal }); else checkCancelled(signal) }
  checkLeft()
  const ports = deps.portsFor(payer.origin)
  await checkKey(ports, prepared, payer, signal)
  const feeRate = Math.max(deposit.feeRate ?? 0, memo?.feeRate ?? 0)
  const { code } = leg.from
  const source = await deps.source(code, payer, signal)
  const move: Move = { kind: 'deposit', to: deposit.to, amount: leg.input.toString(), ...(deposit.memo === undefined ? {} : { memo: deposit.memo }), ...(feeRate === 0 ? {} : { feeRate: String(feeRate) }) }
  await costOf(moneyOf(deps.money, code, payer, signal), [move], source)
  const signed = await signOverCoins(signer, { code, move, source, payer }, signal)
  checkLeft()
  if (tooLate(deps.now(), sendBy)) throw new LegError('refused', 'the time to send this deposit passed before it was signed')
  return {
    executor: CHANNEL_EXECUTOR_ID,
    phase: 'signed',
    network: 'bitcoin',
    payer: payer.origin,
    from: source.address,
    signedHex: bytesToHex(signed.raw),
    txid: signed.txid,
    ...coinsOf(signed),
    expected,
    signedAt: deps.now(),
    ...kept(prepared)
  }
}

/**
 * A plain transfer, whoever offered it, is the browser's own send: what it moves, to whom and how much are the confirmed leg's, its transaction is the one the coin's Crypto builds of that, and it is
 * done when the chain shows it moved the asset.
 */
async function beginTransfer (deps: ChannelExecutorDeps, signer: MoveSignerDeps, input: ConfirmedLeg, signal: AbortSignal): Promise<LegState> {
  const { leg, prepared, payer, destination } = input
  const { code } = leg.from
  const asset = readDirectAsset(leg.from)
  if (asset === undefined || !sameAsset(leg.from, leg.to)) return refuse('not an asset a transfer moves')
  if (prepared.deposit !== undefined || prepared.key !== undefined || prepared.keep !== undefined) return refuse('the prepared leg asks for more than a transfer')
  const amount = leg.output
  if (leg.input !== amount || prepared.input !== amount || prepared.output !== amount) return refuse('the amounts of the leg do not match')
  const numbered = asset.kind === 'bitcoin' ? undefined : asset
  if (numbered?.test === true && deps.testNetworks?.() !== true) return refuse('test networks are off')
  if (numbered?.test === false && !deps.receiptsProvable()) return refuse('the payment could not be checked: Helios, the Ethereum light client, is off')
  const to = numbered === undefined ? destination : payableAddress(destination)
  const target = asset.kind === 'token' ? asset.token.contract : to
  // Whether the address is one of the coin's is the Crypto's to say: it refuses to build a transfer to any other.
  if (numbered === undefined ? prepared.target !== target : prepared.target.toLowerCase() !== target.toLowerCase()) return refuse('the prepared leg is not for this payee')
  const expected: Expected = { kind: asset.kind, to, amount: amount.toString(), ...(asset.kind === 'token' ? { token: asset.token.contract } : {}) }

  const source = await deps.source(code, payer, signal)
  const order = { code, source, payer, move: { kind: 'transfer', asset: leg.from.asset, to, amount: amount.toString() } as const }
  await costOf(moneyOf(deps.money, code, payer, signal), [order.move], source)
  const held = (signed: SignedTransaction, line?: { readonly chainId: number, readonly nonce: number }): LegState => ({
    executor: CHANNEL_EXECUTOR_ID,
    phase: 'signed',
    network: line === undefined ? 'bitcoin' : 'ethereum',
    payer: payer.origin,
    ...line,
    from: source.address,
    signedHex: bytesToHex(signed.raw),
    txid: signed.txid,
    ...(line === undefined ? coinsOf(signed) : {}),
    expected,
    signedAt: deps.now(),
    ...transferNames(code, leg.from.asset, expected)
  })
  if (numbered === undefined) return held(await signOverCoins(signer, order, signal))
  const { chainId } = numbered
  const line = lineOf(chainId, source.address)
  return await signer.places.exclusive(line.key, async (floor) => {
    const signed = await signInLine(signer, order, line, { floor }, signal)
    const state = held(signed, { chainId, nonce: signed.place })
    // Held from the signature to a block, still inside the turn: no payment is let in between.
    holdLeg(signer.places, state, state.signedAt)
    return state
  }, signal, input.waiting)
}

async function begin (deps: ChannelExecutorDeps, port: CryptoPort, signer: MoveSignerDeps, graces: Graces, facilitator: string, input: ConfirmedLeg, signal: AbortSignal): Promise<LegState> {
  if (!isConfirmedLeg(input)) return refuse('a payment starts only from a route the person confirmed')
  const { leg, prepared, payer } = input
  const asset = readDirectAsset(leg.from)
  if (leg.facilitator !== facilitator) return refuse('not a leg of this facilitator')
  if (leg.input !== prepared.input || prepared.output < leg.output) return refuse('the prepared leg is not the one that was confirmed')
  if (leg.mechanism === 'transfer') return await beginTransfer(deps, signer, input, signal)
  if (asset?.kind === 'bitcoin') return await beginDeposit(deps, signer, facilitator, input, signal)
  if (asset === undefined || asset.test || prepared.deposit !== undefined) return refuse('the leg is not between assets that can be carried out here')
  if (!deps.receiptsProvable()) return refuse('the payment could not be checked: Helios, the Ethereum light client, is off')
  const memo = deps.stepsOf(facilitator, leg, input.destination)
  if (memo === undefined) return refuse('the steps of this payment are no longer at hand; ask for the payment again')
  const expected = await expectedOf(judgeFor(deps, payer), leg, input.destination, asset.chainId, memo.contracts)
  const read = readSteps(memo.steps, { from: leg.from, input: leg.input, contracts: memo.contracts, signs: memo.signs, until: leg.expiresAt })
  if (!read.ok) return refuse('the steps of this payment are not within what its quote allowed')

  const ports = deps.portsFor(payer.origin)
  if (await ports.eth.chainId(signal) !== asset.chainId) return refuse('the wallet is not on the network of this payment')
  const { code } = leg.from
  const nonces = signer.places
  const source = await deps.source(code, payer, signal)
  const from = source.address
  const line = lineOf(asset.chainId, from)
  const run: Run = { deps, nonces, graces, ports, port, payer, signer, source, line, leg, signal, report: reportSent(input.sent) }
  checkTime(run)
  await checkKey(ports, prepared, payer, signal)

  const moved = read.steps.reduce((sum, step) => sum + step.value, 0n)
  const caps = read.steps.map((_, at) => memo.gas?.[at] === undefined ? STEP_GAS_LIMIT : BigInt(memo.gas[at]))
  // Every step is signed at up to its cap, and the last cannot be simulated before the ones ahead of it are mined: the Ether must cover all of them before the first is sent.
  const moves = read.steps.map((step, at) => callOf(step, caps[at] as bigint))
  const money = moneyOf(deps.money, code, payer, signal)
  const { reserve: feeCap } = await costOf(money, moves, source)
  const steps = plannedSteps(moves, caps, feeCap)
  const last = steps[steps.length - 1] as PlannedStep
  // The steps are one turn of the ledger: a payment held unsent cannot be put between them. The quote's time and the balance a payment that went before may
  // have spent are read at the turn, after any wait for an earlier payment from the address.
  const signed = await nonces.exclusive(line.key, async (floor) => {
    checkTime(run)
    const [coin, held] = await Promise.all([unitsAt(money, [source], NATIVE_SYMBOL, signal), asset.kind === 'token' ? unitsAt(money, [source], leg.from.asset, signal) : 0n])
    if (coin === undefined || held === undefined) throw new LegError('unavailable', 'what the paying address holds could not be read')
    if (asset.kind === 'token' && held < leg.input) return refuseFee('input')
    if (asset.kind === 'token' ? coin < feeCap : coin < moved + feeCap) return refuseFee()
    const turn: Turn = { floor }
    for (const step of steps.slice(0, -1)) await sendAndWait(run, turn, step)
    checkTime(run)
    const final = await signStep(run, turn, last)
    // Held from the signature to a block, still inside the turn: no payment is let in between.
    holdLeg(nonces, { chainId: asset.chainId, from, nonce: final.place, signedAt: deps.now(), txid: final.txid }, deps.now())
    return final
  }, signal, input.waiting)
  return {
    executor: CHANNEL_EXECUTOR_ID,
    phase: 'signed',
    network: 'ethereum',
    payer: payer.origin,
    chainId: asset.chainId,
    from,
    nonce: signed.place,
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
  const port = createCryptoPort({ send: async (leg, signal) => await deps.send(signedOut(leg), signal), money: deps.money, graces, unresolved })
  const signer: MoveSignerDeps = { money: deps.money, sign: deps.sign, places: nonces, unresolved, fate: port.fate }
  /** The one sender of every leg. `testNetworks` is asked only for a plain transfer: a facilitator's own leg is never of a test network. */
  const sender: TransferDeps = { now: deps.now, graces, places: nonces, unresolved, port, unproven: (leg) => leg.move !== undefined && isTestLeg(leg) && deps.testNetworks?.() === true }
  const tracked = (state: LegState, signal?: AbortSignal): LegState => {
    if (state.network === 'bitcoin') unresolved.track(state, sendRecorded(state, graces), signal)
    return state
  }
  const judged = async (state: LegState, ownBlock: number, signal: AbortSignal): Promise<LegState> => {
    const mined = state.depositMined ?? { block: ownBlock, at: deps.now() }
    return settled({ ...state, depositMined: mined }, await payout(deps, claims, facilitator, state, ownBlock, signal))
  }

  /** One step of a leg, which holds its address again after it when it has a place in line. */
  const stepping = async (state: LegState, signal: AbortSignal, step: () => Promise<LegState>): Promise<LegState> =>
    state.network === 'bitcoin' ? await step() : await stepHeld({ nonces, now: deps.now, eth: lineReads(port, state) }, state, step, signal)

  /** The step of a plain transfer: the chain alone says what became of it. */
  const stepTransfer = async (state: LegState, signal: AbortSignal): Promise<LegState> => await stepping(state, signal, async () => tracked(await advanceTransfer(sender, state, signal), signal))

  /**
   * The step of a leg a facilitator carries on. The sender is shown it as a plain send of nothing, so that a transaction a block has is all it judges, and what the leg is for is judged here, from
   * the payout. Past its time the bytes are never sent, nor sent again.
   */
  async function stepPaid (state: LegState, signal: AbortSignal): Promise<LegState> {
    const plain = { ...state, expected: { kind: state.network === 'bitcoin' ? 'bitcoin' as const : 'ether' as const, to: state.expected.to, amount: '0' } }
    const sent = await advanceTransfer(sender, plain, signal, tooLate(deps.now(), state.sendBy) ? { send: false } : {})
    // A step that changed nothing hands back the state it was given.
    if (sent === plain) return tracked(state, signal)
    const next = tracked({ ...undelivered(sent), expected: state.expected }, signal)
    if (next.phase !== 'done') return next
    if (next.network === 'bitcoin') {
      const seenAt = next.seenAt === undefined || deps.now() - next.seenAt >= SEEN_STEP_MS ? deps.now() : next.seenAt
      return await judged({ ...next, phase: 'confirming', seenAt }, 0, signal)
    }
    const own = next.chainId === undefined ? null : await deps.portsFor(next.payer).eth.receipt(next.txid, next.chainId, signal).catch(() => null)
    const leg = { ...next, phase: 'confirming' as const }
    if (own === null || !own.verified || own.receipt.status !== 1 || own.receipt.transactionHash.toLowerCase() !== next.txid) return leg
    const { token, to, amount } = leg.expected
    const direct = token === undefined ? 0n : paidTo(own.receipt.logs, token, to)
    const ownBlock = own.receipt.blockNumber
    if (token !== undefined && direct >= BigInt(amount)) return settled({ ...leg, depositMined: leg.depositMined ?? { block: ownBlock, at: deps.now() } }, { outcome: 'paid', amount: direct })
    return await judged(leg, ownBlock, signal)
  }

  return {
    id: CHANNEL_EXECUTOR_ID,
    async start (input, signal) {
      try {
        return await begin(deps, port, signer, graces, facilitator, input, signal)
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
      return await stepping(state, signal, async () => await stepPaid(state, signal))
    },
    async abandon (state, signal) {
      if (state.executor !== CHANNEL_EXECUTOR_ID) return refuse('not a leg of an installed facilitator')
      const ended = await abandonTransfer(sender, state, signal)
      settleHold(nonces, ended ?? state, deps.now())
      return ended === undefined ? undefined : tracked(ended, signal)
    },
    async watch (state, signal) {
      return state.executor === CHANNEL_EXECUTOR_ID && state.network === 'bitcoin' ? await watchTransfer(sender, state, signal) : state
    },
    adopt: (state) => {
      adoptPlace(nonces, state)
      settleHold(nonces, state, deps.now())
      if (state.executor === CHANNEL_EXECUTOR_ID) tracked(state)
      if (state.payout !== undefined) claims.add(state.payout)
    },
    adoptStep: (step, payer) => { adoptStep(nonces, lineReads(port, followedStep(step, payer)), graces, step) },
    // A deposit that may have reached the network keeps holding its coins unless the person dismissed it.
    release: (state, dismissed) => {
      if (state.executor !== CHANNEL_EXECUTOR_ID) return
      if (state.network !== 'bitcoin') releaseHold(nonces, state, graces)
      else if (dismissed === true || !sendRecorded(state, graces)) unresolved.forget(state.txid)
    }
  }
}
