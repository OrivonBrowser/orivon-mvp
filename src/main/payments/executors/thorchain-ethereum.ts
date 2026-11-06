// The Ethereum half of a THORChain deposit: `depositWithExpiry` on the router pinned for the chain, and for USDC the exact allowance it
// pulls from, signed first and sent first. Every field is chosen here and bounded, read back from the bytes that were signed, and the
// deposit counts as taken only when a receipt through the light client shows status 1 and the router's own `Deposit` log for this vault,
// this asset and this amount.

import { bytesToHex } from '@noble/hashes/utils.js'
import type { ThorAsset } from '../../../payments/facilitators/thorchain-assets.js'
import { ethFeesInBounds } from '../../../payments/fees.js'
import { heldDepositDoubt } from '../../../payments/facilitators/thorchain-checks.js'
import { readRouterDeposit } from '../../../wallet/eth/decoders/thorchain-router.js'
import { readSignedTransaction } from '../../../wallet/eth/eth-signed.js'
import { MAINNET_CHAIN_ID } from '../../../wallet/eth/tokens.js'
import { decodeApprove, encodeApprove, encodeDepositWithExpiry, readDepositEvent } from '../../../wallet/eth/thorchain-calls.js'
import type { ConfirmedLeg, Graces, LegState } from './executor.js'
import { ALLOWANCE_SENT_FAILURE, failed, isAbsorbing, LegError, NOT_SENT_FAILURE, refuse, REFUSAL_GRACE_MS, sendRecorded, sentLately, stampSend, undelivered } from './executor.js'
import { advanceEthereum } from './ethereum-transfer.js'
import type { NonceLedger } from './nonce-ledger.js'
import type { EthReceipt, EthTransaction } from './ports.js'
import { PortError } from './ports.js'
import type { ThorchainPorts } from './thorchain-ports.js'
import { DEPOSIT_VALID_MS, isThorchainState, THORCHAIN_EXECUTOR_ID } from './thorchain-state.js'
import type { SwapPayout, ThorchainState } from './thorchain-state.js'

/** The most gas a deposit of Ether may be given, whatever the node estimates. */
export const DEPOSIT_GAS_LIMIT = 250_000n
/** What a token deposit and its allowance are given: the allowance does not exist yet when the deposit would be estimated. */
export const TOKEN_DEPOSIT_GAS = 250_000n
export const APPROVAL_GAS = 70_000n
/** The longest a person is given to sign one transaction in the wallet's sheet. */
export const SHEET_DEADLINE_MS = 60_000

export interface EthereumDepositPlan {
  readonly router: string
  readonly vault: string
  readonly memo: string
  /** Units of the asset on Ethereum. */
  readonly amount: bigint
  readonly asset: ThorAsset
  /** Seconds since 1970 after which the router refuses the deposit. */
  readonly expiration: bigint
}

export interface EthereumDepositDeps {
  readonly now: () => number
  /** See `EthereumDeps`. */
  readonly graces: Graces
  readonly receiptsProvable: () => boolean
  readonly ports: ThorchainPorts
  readonly nonces: NonceLedger
}

const hexOf = (value: bigint): string => `0x${value.toString(16)}`
const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
const keyOf = (from: string): string => `${String(MAINNET_CHAIN_ID)}:${from.toLowerCase()}`

/** What a hold lasts past the grace: the leg ends at the first step after its grace, and the address stays held until that step has had its turn. */
export const HOLD_STEP_MARGIN_MS = 60_000

/**
 * A deposit signed and not in a block holds its address for as long as it can still be sent or waited on: a grace and a step's margin past the latest of its
 * validity, the last send recorded and the time of this step, so a leg that stays signed or sent because its reads fail keeps the address, and the hold is given
 * again after every step.
 */
const holdDeposit = (nonces: NonceLedger, key: string, nonce: number, leg: Pick<LegState, 'signedAt' | 'broadcastAt'>, now: number): void => {
  nonces.hold(key, nonce, Math.max(leg.signedAt + DEPOSIT_VALID_MS, leg.broadcastAt ?? 0, now) + REFUSAL_GRACE_MS + HOLD_STEP_MARGIN_MS)
}

/**
 * Holds the address of a deposit that is signed or sent and not yet in a block, and lets it go once the deposit is in a block or has ended. The ledger's
 * readers ask for the balance at the latest block, which does not count a deposit that is only sent: a payment let in at the send would read a balance the
 * deposit is still to take, sign behind it, and be refused by the node for want of funds.
 */
export function settleHold (nonces: NonceLedger, state: ThorchainState, now: number): void {
  if (state.network !== 'ethereum' || state.nonce === undefined) return
  if (state.phase === 'signed' || state.phase === 'broadcast') holdDeposit(nonces, keyOf(state.from), state.nonce, state, now)
  else nonces.unhold(keyOf(state.from), state.nonce)
}

/** The ledger's key for the address a leg was signed from; a THORChain deposit is always on mainnet. */
const keyOfLeg = (leg: Pick<LegState, 'chainId' | 'from'>): string => `${String(leg.chainId ?? MAINNET_CHAIN_ID)}:${leg.from.toLowerCase()}`

/** Gives the nonces of a leg back to the ledger, the deposit's first so that each is the last one taken when it goes; an allowance the network holds keeps its own. */
function giveBack (nonces: NonceLedger, state: LegState, approvalHeld = false): void {
  const key = keyOfLeg(state)
  if (state.nonce !== undefined) nonces.release(key, state.nonce)
  const approval = isThorchainState(state) ? state.swap.approval : undefined
  if (approval !== undefined && !approvalHeld) nonces.release(key, approval.nonce)
}

/**
 * Lets go of a leg the runner ended with no step of its executor's, so the address is not held for a leg that will never be sent: every Ethereum executor that
 * keeps a leg signed and unsent decides here what goes back. A leg signed in this launch that no send was recorded for, in the file or by this process, never
 * reached the network, so its nonces go back as well, or the next payment would sign behind a gap. One signed before this launch, or one that is no longer
 * `signed`, may have been sent by a launch whose stamp was lost with it: it keeps its nonces, and the steps that follow decide.
 */
export function releaseHold (nonces: NonceLedger, state: LegState, graces: Graces): void {
  if (state.network !== 'ethereum' || state.nonce === undefined) return
  nonces.unhold(keyOfLeg(state), state.nonce)
  if (state.phase === 'signed' && !sendRecorded(state, graces) && state.signedAt >= graces.startedAt) giveBack(nonces, state)
}

export async function startEthereumDeposit (deps: EthereumDepositDeps, input: ConfirmedLeg, plan: EthereumDepositPlan, payout: SwapPayout, signal: AbortSignal): Promise<ThorchainState> {
  const { ports } = deps
  const { payer } = input
  const { eth } = ports
  const token = plan.asset.token?.contract ?? null
  const margin = (): void => {
    if (Number(plan.expiration) * 1000 - deps.now() < 2 * SHEET_DEADLINE_MS) refuse('the quote lapses before the signatures could be made')
  }
  margin()
  if (await eth.chainId(signal) !== MAINNET_CHAIN_ID) return refuse('the wallet is not on the network of this payment')
  const from = await eth.address(payer, signal)
  const fees = await eth.fees(signal)
  if (!ethFeesInBounds(fees)) return refuse('the network asks a fee above what Orivon pays')
  const data = encodeDepositWithExpiry(plan.vault, token, plan.amount, plan.memo, plan.expiration)
  const value = token === null ? plan.amount : 0n

  const depositGas = token === null ? await gasFor(deps, { from, to: plan.router, data, value }, signal) : TOKEN_DEPOSIT_GAS
  const total = depositGas + (token === null ? 0n : APPROVAL_GAS)
  // Read at the payment's turn on the ledger, with the quote's margin: a payment that held the address meanwhile may have spent what was there, and the wait took time.
  const enough = async (): Promise<void> => {
    margin()
    const [coin, held] = await Promise.all([eth.balance(from, signal), token === null ? Promise.resolve(0n) : eth.tokenBalance(token, from, signal)])
    if (token === null ? coin < plan.amount + total * fees.maxFeePerGas : held < plan.amount || coin < total * fees.maxFeePerGas) refuse('the paying address does not hold enough for this payment')
  }

  return await deps.nonces.exclusive(keyOf(from), async (floor) => {
    if (signal.aborted) throw new LegError('unavailable', 'the payment was cancelled before it was signed')
    await enough()
    const first = Math.max(await eth.transactionCount(from, signal), floor)
    const sign = async (to: string, nonce: number, gas: bigint, body: Uint8Array | undefined, sent: bigint): Promise<{ raw: Uint8Array, txid: string }> => {
      const transaction: EthTransaction = { from, to, ...(sent > 0n ? { value: hexOf(sent) } : {}), ...(body === undefined ? {} : { data: body }), nonce, gas: Number(gas), maxFeePerGas: hexOf(fees.maxFeePerGas), maxPriorityFeePerGas: hexOf(fees.maxPriorityFeePerGas), chainId: MAINNET_CHAIN_ID }
      const raw = await ports.sign.ethereum(transaction, payer, signal)
      const read = readSignedTransaction(raw)
      const asked = read !== null && read.chainId === MAINNET_CHAIN_ID && read.nonce === nonce && read.to === to.toLowerCase() && read.gas === gas && read.maxFeePerGas === fees.maxFeePerGas && read.value === sent && bytesToHex(read.data) === bytesToHex(body ?? new Uint8Array())
      if (read === null || !asked) throw new LegError('refused', 'the signed transaction is not the payment that was confirmed')
      return { raw, txid: read.txid }
    }

    // The allowance is exactly the amount deposited, so what the router can pull is what the person confirmed and nothing is left over.
    const approval = token === null ? undefined : await sign(token, first, APPROVAL_GAS, encodeApprove(plan.router, plan.amount), 0n)
    const nonce = approval === undefined ? first : first + 1
    const deposit = await sign(plan.router, nonce, depositGas, data, value)
    const read = readSignedTransaction(deposit.raw)
    const written = read === null ? null : readRouterDeposit(read.data)
    const asset = token === null ? null : token.toLowerCase()
    if (written === null || !sameAddress(written.vault, plan.vault) || (written.asset?.toLowerCase() ?? null) !== asset || written.amount !== plan.amount || written.memo !== plan.memo || written.expiration !== plan.expiration) throw new LegError('refused', 'the signed deposit is not the swap that was confirmed')
    if (approval !== undefined) {
      const allowance = decodeApprove(readSignedTransaction(approval.raw)?.data ?? new Uint8Array())
      if (allowance === null || !sameAddress(allowance.spender, plan.router) || allowance.amount !== plan.amount) throw new LegError('refused', 'the signed allowance is not the amount that was confirmed')
    }
    // The sheets take time: a deposit whose expiry has passed meanwhile is never kept, for the router would refuse it.
    if (deps.now() >= Number(plan.expiration) * 1000) throw new LegError('refused', 'the quote lapsed while the signatures were made')
    deps.nonces.take(keyOf(from), nonce)
    const signedAt = deps.now()
    holdDeposit(deps.nonces, keyOf(from), nonce, { signedAt }, signedAt)
    return {
      executor: THORCHAIN_EXECUTOR_ID,
      phase: 'signed',
      network: 'ethereum',
      payer: payer.origin,
      chainId: MAINNET_CHAIN_ID,
      from,
      nonce,
      signedHex: bytesToHex(deposit.raw),
      txid: deposit.txid,
      expected: { kind: 'ether', to: plan.router, amount: value.toString() },
      signedAt,
      swap: {
        stage: 'deposit',
        source: 'ETH',
        payout,
        refundTo: [from],
        deposit: { vault: plan.vault, asset: token, amount: plan.amount.toString(), router: plan.router, expiration: plan.expiration.toString() },
        ...(approval === undefined ? {} : { approval: { signedHex: bytesToHex(approval.raw), txid: approval.txid, nonce: first } })
      }
    }
  }, signal, input.waiting)
}

/** The node's estimate with a quarter more, between a plain transfer's cost and the limit: a router that does more than expected is refused, not paid for. */
async function gasFor (deps: EthereumDepositDeps, call: { readonly from: string, readonly to: string, readonly data: Uint8Array, readonly value: bigint }, signal: AbortSignal): Promise<bigint> {
  const estimate = BigInt(await deps.ports.eth.estimateGas(call, signal))
  if (estimate < 21_000n || estimate > DEPOSIT_GAS_LIMIT) return refuse('the deposit asks for more gas than a swap needs')
  return estimate * 5n / 4n > DEPOSIT_GAS_LIMIT ? DEPOSIT_GAS_LIMIT : estimate * 5n / 4n
}

/** Whether the router logged this deposit: its own `Deposit` event for the vault, the asset and the amount. */
function routerTookDeposit (receipt: EthReceipt, deposit: NonNullable<ThorchainState['swap']['deposit']>): boolean {
  return receipt.logs.some((log) => {
    if (log.removed === true || !sameAddress(log.address, deposit.router)) return false
    const event = readDepositEvent(log)
    return event !== null && event.vault === deposit.vault.toLowerCase() && event.asset === (deposit.asset?.toLowerCase() ?? null) && event.amount === BigInt(deposit.amount)
  })
}

/**
 * Sends the allowance bytes before the deposit, and again while the network does not hold them: `sent` once it knows them, `tried` when the send did not end in an
 * answer (it may have been taken), `wait` while a refusal cannot yet be believed, `dropped` when it long refused them and does not hold them.
 */
async function approvalSent (deps: EthereumDepositDeps, state: ThorchainState, signal: AbortSignal): Promise<'sent' | 'tried' | 'wait' | 'dropped'> {
  const approval = state.swap.approval
  if (approval === undefined) return 'sent'
  try {
    await deps.ports.eth.send(Uint8Array.from(Buffer.from(approval.signedHex, 'hex')), signal)
    return 'sent'
  } catch (error) {
    if (!(error instanceof PortError) || error.kind !== 'rejected') return 'tried'
    // The network may already hold these very bytes (a restart between the send and the save): a read that finds nothing is waited out first.
    const known = await deps.ports.eth.isKnown(approval.txid, signal).catch(() => null)
    if (known === true) return 'sent'
    return known === false && state.phase === 'signed' && !sentLately(state, deps.graces) ? 'dropped' : 'wait'
  }
}

/** The leg ends with nothing sent that the network keeps: both nonces go back to the ledger, the deposit's first, so the next leg does not sign behind a gap. An allowance the network holds keeps its nonce. */
function giveUp (deps: EthereumDepositDeps, state: ThorchainState, why: string, options: { readonly approvalHeld?: boolean } = {}): ThorchainState {
  giveBack(deps.nonces, state, options.approvalHeld === true)
  return { ...failed(state, why), swap: state.swap }
}

/**
 * The leg ends with the deposit unsent. An allowance the network holds keeps its nonce and is said in the failure; the answer is undefined while
 * that cannot be read. `why` is the failure when the deposit was stopped for a reason of its own, else the one for a site that stopped accepting it.
 */
async function endUnsent (deps: EthereumDepositDeps, state: ThorchainState, signal: AbortSignal, why?: string): Promise<ThorchainState | undefined> {
  const approval = state.swap.approval
  const approvalHeld = approval === undefined ? false : await deps.ports.eth.isKnown(approval.txid, signal).catch(() => undefined)
  if (approvalHeld === undefined) return undefined
  const failure = why === undefined ? (approvalHeld ? ALLOWANCE_SENT_FAILURE : NOT_SENT_FAILURE) : approvalHeld ? `${why}; its allowance was sent` : why
  return giveUp(deps, state, failure, { approvalHeld })
}

/** A deposit signed and never sent, once the site stops accepting the payment: given up when the network does not know it; as it is when it does; undefined when that cannot be read. */
export async function abandonEthereumDeposit (deps: EthereumDepositDeps, state: ThorchainState, signal: AbortSignal): Promise<ThorchainState | undefined> {
  if (state.phase !== 'signed') return state
  // A send that timed out or a restart between a send and its save leaves the leg signed while the network may still be about to show it: inside the grace it waits.
  if (sentLately(state, deps.graces)) return undefined
  const known = await deps.ports.eth.isKnown(state.txid, signal).catch(() => undefined)
  if (known === undefined) return undefined
  // An allowance sent ahead of the deposit may be in the network's hands: its nonce stays spoken for, and one that cannot be read waits.
  return known ? state : await endUnsent(deps, state, signal)
}

/**
 * A deposit signed and not yet sent is sent only on the vault and router the operators still name, for the chain it pays and the one it pays out
 * on: they are read again, because a vault named long ago may be retired and funds sent to one are lost. A deposit the network already knows is
 * let through (a crash between the send and the save). The leg waits while the operators do not agree or a read fails, and ends, with nothing
 * sent, when they name another vault or a chain is paused, or the leg does not say which vault it pays; that ending also waits out the grace of a
 * send that may have been made (the last one recorded, or signing when none is), for the network may be about to show it. `undefined` says the
 * deposit may go on.
 */
async function heldDepositRefusal (deps: EthereumDepositDeps, state: ThorchainState, signal: AbortSignal): Promise<ThorchainState | undefined> {
  if (state.phase !== 'signed') return undefined
  const known = await deps.ports.eth.isKnown(state.txid, signal).catch(() => null)
  if (known !== false) return known === null ? state : undefined
  const doubt = await vaultDoubt(deps, state, signal)
  if (doubt === undefined) return undefined
  return 'stop' in doubt && !sentLately(state, deps.graces) ? await endUnsent(deps, state, signal, doubt.stop) ?? state : state
}

async function vaultDoubt (deps: EthereumDepositDeps, state: ThorchainState, signal: AbortSignal): Promise<{ readonly stop: string } | { readonly wait: true } | undefined> {
  const deposit = state.swap.deposit
  if (deposit === undefined) return { stop: 'the leg does not say which vault it pays' }
  const listed = await deps.ports.thornode.inboundAddresses(signal).catch(() => undefined)
  if (listed === undefined) return { wait: true }
  return heldDepositDoubt(listed, { chain: 'ETH', vault: deposit.vault, router: deposit.router, payoutChain: state.swap.payout.chain })
}

/** One step of the deposit: the allowance first, then the deposit's own steps, and `swapping` once the router has taken it. */
export async function advanceEthereumDeposit (deps: EthereumDepositDeps, state: ThorchainState, signal: AbortSignal): Promise<ThorchainState> {
  if (isAbsorbing(state.phase)) return state
  const expiration = state.swap.deposit?.expiration
  if (state.phase === 'signed' && expiration !== undefined && deps.now() >= Number(expiration) * 1000) {
    // Held bytes are sent late only when the network already knows them (a crash between the send and the save); otherwise the router would refuse them and the allowance would be spent for nothing.
    const known = await deps.ports.eth.isKnown(state.txid, signal).catch(() => null)
    if (known === null || (known === false && sentLately(state, deps.graces))) return state
    if (!known) return await endUnsent(deps, state, signal, 'the deposit expired before it was sent') ?? state
  }
  const doubted = await heldDepositRefusal(deps, state, signal)
  if (doubted !== undefined) return doubted
  if (state.phase === 'signed' || state.phase === 'broadcast') {
    const sent = await approvalSent(deps, state, signal)
    // A send that did not end in an answer may have been taken: the network may be about to show it, and the deposit is not ended as never sent inside the grace of that.
    if (state.phase === 'signed' && sent === 'tried') return stampSend(deps.graces, state)
    // A refusal is an answer, and no send: the leg waits, and its grace runs from the last send recorded, or from signing.
    if (state.phase === 'signed' && sent === 'wait') return state
    if (sent === 'dropped') return giveUp(deps, state, 'the network did not accept the allowance')
  }
  let mined: EthReceipt | undefined
  const { eth } = deps.ports
  const watching = { ...eth, receipt: async (txid: string, chainId: number, stop: AbortSignal) => {
    const found = await eth.receipt(txid, chainId, stop)
    if (found !== null && found.receipt.transactionHash.toLowerCase() === state.txid) mined = found.receipt
    return found
  } }
  const stepped = await advanceEthereum({ now: deps.now, graces: deps.graces, testNetworks: () => false, receiptsProvable: deps.receiptsProvable, eth: watching, sign: deps.ports.sign, nonces: deps.nonces }, state, signal)
  // A step that ends with the deposit still signed tried to send it: the network may be about to show it.
  const result: ThorchainState = { ...(stepped.phase === 'signed' ? stampSend(deps.graces, stepped) : stepped), swap: state.swap }
  if (result.phase !== 'done') return result
  const deposit = state.swap.deposit
  if (deposit === undefined || mined === undefined || !routerTookDeposit(mined, deposit)) return { ...failed(undelivered(result), 'the router did not take the deposit'), swap: state.swap }
  return { ...undelivered(result), phase: 'confirming', swap: { ...state.swap, stage: 'swapping' } }
}
