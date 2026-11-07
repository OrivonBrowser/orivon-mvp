// The Ethereum half of the direct transfer: Ether, or a pinned token's `transfer`. Every number of the transaction is chosen here and
// bounded (the nonce, the gas, the fee cap), checked as the bytes it will sign and again as the bytes that came back, and the leg is
// done only when a receipt read through the light client shows it mined with status 1 and, for a token, its Transfer log.

import { bytesToHex } from '@noble/hashes/utils.js'
import type { DirectAsset } from '../../../payments/assets.js'
import { ethFeesInBounds, ETHER_TRANSFER_GAS, gasLimitOf, TOKEN_TRANSFER_GAS_LIMIT } from '../../../payments/fees.js'
import { decodeTransfer, encodeTransfer, isTransferTo } from '../../../wallet/eth/eth-token-calls.js'
import { readSignedTransaction } from '../../../wallet/eth/eth-signed.js'
import { isPinnedContract } from '../../../wallet/eth/tokens.js'
import { parseAddress, toChecksumAddress } from '../../../wallet/sign-payloads/eth-address.js'
import type { ConfirmedLeg, Graces, LegState } from './executor.js'
import { failed, isAbsorbing, LegError, NOT_SENT_FAILURE, refuse, refuseFee, refuseFeeBounds, sendRecorded, sentLately, stampSend } from './executor.js'
import { holdLeg } from './ethereum-holds.js'
import type { NonceLedger } from './nonce-ledger.js'
import type { EthPort, EthReceipt, SignPort, EthTransaction } from './ports.js'
import { PortError } from './ports.js'
import { isThorchainState } from './thorchain-state.js'

export const EXECUTOR_ID = 'direct-transfer'

export interface EthereumDeps {
  readonly now: () => number
  /** What the grace after a send is measured on: a quit or a crash cuts a send off before its stamp is saved, and a clock can be stepped. */
  readonly graces: Graces
  readonly testNetworks: () => boolean
  readonly receiptsProvable: () => boolean
  readonly eth: EthPort
  readonly sign: SignPort
  readonly nonces: NonceLedger
}

type Ethereum = Exclude<DirectAsset, { readonly kind: 'bitcoin' }>

const hexOf = (value: bigint): string => `0x${value.toString(16)}`
const keyOf = (chainId: number, from: string): string => `${String(chainId)}:${from.toLowerCase()}`
const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** The payee as bytes, or a refusal: an address that is not one, the zero address and a token contract all lose the funds. */
function payeeOf (destination: string): string {
  const bytes = parseAddress(destination)
  if (bytes === null) return refuse('the payee is not an Ethereum address')
  if (bytes.every((byte) => byte === 0) || isPinnedContract(destination)) return refuse('funds sent to this address could not be taken back')
  return toChecksumAddress(bytes)
}

export async function startEthereum (deps: EthereumDeps, input: ConfirmedLeg, asset: Ethereum, signal: AbortSignal): Promise<LegState> {
  const { leg, prepared, payer } = input
  const amount = leg.output
  if (leg.input !== amount || prepared.input !== amount || prepared.output !== amount) return refuse('the amounts of the leg do not match')
  if (asset.test && !deps.testNetworks()) return refuse('test networks are off')
  if (!asset.test && !deps.receiptsProvable()) return refuse('the payment could not be checked: Helios, the Ethereum light client, is off')
  const payee = payeeOf(input.destination)
  const expectedTo = asset.kind === 'token' ? asset.token.contract : payee
  if (!sameAddress(prepared.target, expectedTo)) return refuse('the prepared leg is not for this payee')

  if (await deps.eth.chainId(signal) !== asset.chainId) return refuse('the wallet is not on the network of this payment')
  const from = await deps.eth.address(payer, signal)
  const fees = await deps.eth.fees(signal)
  if (!ethFeesInBounds(fees)) return refuseFeeBounds(fees)
  const data = asset.kind === 'token' ? encodeTransfer(payee, amount) : undefined

  // The gas is the node's estimate with a quarter more, bounded: a payee that is a contract can need more than a plain transfer's 21,000. The quote reserves the same limit for a plain transfer.
  const estimate = BigInt(await deps.eth.estimateGas({ from, to: expectedTo, ...(data === undefined ? { value: amount } : { data }) }, signal))
  const floor = asset.kind === 'ether' ? ETHER_TRANSFER_GAS : 1n
  if (estimate < floor || estimate > TOKEN_TRANSFER_GAS_LIMIT) return refuse('the payment asks for more gas than a transfer needs')
  const gas = gasLimitOf(estimate, TOKEN_TRANSFER_GAS_LIMIT)
  const feeCap = gas * fees.maxFeePerGas
  // Read at the payment's turn on the ledger: a payment that held the address meanwhile may have spent what was there.
  const enough = async (): Promise<void> => {
    const [coin, held] = await Promise.all([deps.eth.balance(from, signal), asset.kind === 'token' ? deps.eth.tokenBalance(asset.token.contract, from, signal) : Promise.resolve(0n)])
    if (asset.kind === 'token' && held < amount) refuseFee('input')
    if (asset.kind === 'token' ? coin < feeCap : coin < amount + feeCap) refuseFee()
  }

  // Decoded before it is signed: the recipient and the amount of what the Account will be asked to sign are the leg's.
  if (data !== undefined) {
    const read = decodeTransfer(data)
    if (read === null || !sameAddress(read.to, payee) || read.amount !== amount) return refuse('the transaction does not pay what the leg says')
  }

  const key = keyOf(asset.chainId, from)
  return await deps.nonces.exclusive(key, async (floor) => {
    if (signal.aborted) throw new LegError('unavailable', 'the payment was cancelled before it was signed')
    await enough()
    const nonce = deps.nonces.free(key, Math.max(await deps.eth.transactionCount(from, signal), floor))
    const transaction: EthTransaction = {
      from,
      to: expectedTo,
      ...(asset.kind === 'ether' ? { value: hexOf(amount) } : {}),
      ...(data === undefined ? {} : { data }),
      nonce,
      gas: Number(gas),
      maxFeePerGas: hexOf(fees.maxFeePerGas),
      maxPriorityFeePerGas: hexOf(fees.maxPriorityFeePerGas),
      chainId: asset.chainId
    }
    const raw = await deps.sign.ethereum(transaction, payer, signal)
    const read = readSignedTransaction(raw)
    const pays = read !== null && read.chainId === asset.chainId && read.nonce === nonce && read.to === expectedTo.toLowerCase() && read.gas === gas && read.maxFeePerGas === fees.maxFeePerGas &&
      (asset.kind === 'ether' ? read.value === amount && read.data.length === 0 : read.value === 0n && decodeTransfer(read.data)?.amount === amount && sameAddress(decodeTransfer(read.data)?.to ?? '', payee))
    if (!pays) throw new LegError('refused', 'the signed transaction is not the payment that was confirmed')
    deps.nonces.take(key, nonce)
    // Held from the signature to a block, still inside the turn: no payment is let in between.
    const signedAt = deps.now()
    holdLeg(deps.nonces, { chainId: asset.chainId, from, nonce, signedAt, txid: read.txid }, signedAt)
    return {
      executor: EXECUTOR_ID,
      phase: 'signed',
      network: 'ethereum',
      payer: payer.origin,
      chainId: asset.chainId,
      from,
      nonce,
      signedHex: bytesToHex(raw),
      txid: read.txid,
      expected: { kind: asset.kind, to: payee, amount: amount.toString(), ...(asset.kind === 'token' ? { token: asset.token.contract } : {}) },
      signedAt
    }
  }, signal, input.waiting)
}

/** What a receipt says of the leg: done, failed, or nothing yet. */
function judge (state: LegState, receipt: EthReceipt, verified: boolean, testNetwork: boolean): LegState | undefined {
  if (receipt.transactionHash.toLowerCase() !== state.txid) return undefined
  if (!verified && !testNetwork) return undefined
  if (receipt.status === null) return undefined
  if (receipt.status !== 1) return failed(state, 'the transaction was mined and did not go through')
  if (state.expected.kind === 'token') {
    const token = state.expected.token ?? ''
    const moved = receipt.logs.some((log) => log.removed !== true && isTransferTo(log, token, state.expected.to, BigInt(state.expected.amount)))
    if (!moved) return failed(state, 'the token did not move to the payee')
  }
  // The receipt shows the signed amount reach the payee: it is what the next leg of a route may spend.
  return { ...state, phase: 'done', delivered: state.expected.amount }
}

/**
 * A leg the network will not carry: its nonce goes back to the ledger when it was the last one given out, so the next payment does not queue behind a gap. A leg the
 * person let go of ends its let-go with it, and the nonces of its leg signed before it (the allowance of a deposit) go back with its own, the highest first. The allowance
 * of a deposit that was not let go goes back with it only when the deposit never reached the network and no node lists the allowance: a deposit that was sent may still be
 * queued where the servers Orivon asks do not see it, and the next payment, signed at the allowance's number, would make it minable beside that payment. Its allowance keeps
 * its nonce, so the next payment signs at the deposit's own number and only one of the two can be mined.
 */
async function dropped (deps: EthereumDeps, state: LegState, why: string, signal: AbortSignal): Promise<LegState> {
  if (state.chainId !== undefined && state.nonce !== undefined) {
    const key = keyOf(state.chainId, state.from)
    const spoken = deps.nonces.letGoNonces(state.txid)
    if (spoken.length > 0) deps.nonces.unhold(key, state.nonce, state.txid)
    const allowance = spoken.length > 0 || !neverSent(deps, state) ? [] : await unlistedAllowance(deps, state, signal)
    const gone = spoken.length > 0 ? spoken : [state.nonce, ...allowance]
    for (const nonce of [...gone].sort((a, b) => b - a)) deps.nonces.release(key, nonce)
  }
  return failed(state, why)
}

/** Whether a leg signed in this launch never reached the network: no send of it was recorded, in the file or by this process (`releaseHold` decides the same way). */
const neverSent = (deps: EthereumDeps, state: LegState): boolean => state.phase === 'signed' && !sendRecorded(state, deps.graces) && state.signedAt >= deps.graces.startedAt

/** The nonce of the allowance signed ahead of a deposit when no node lists the allowance's transaction, else none. */
async function unlistedAllowance (deps: EthereumDeps, state: LegState, signal: AbortSignal): Promise<readonly number[]> {
  const approval = isThorchainState(state) ? state.swap.approval : undefined
  if (approval === undefined) return []
  return await deps.eth.isKnown(approval.txid, signal).then((known) => known ? [] : [approval.nonce], (): readonly number[] => [])
}

/**
 * Whether a leg the network refuses and does not list may be called dropped. One the person let go of its address waits behind a nonce that is missing and may be queued where
 * the servers Orivon asks do not see it, so it is followed while the chain's count is below the lowest nonce it may be mined at: another transaction is ahead of it. Once the count
 * has reached that nonce it is first in line and the ordinary rule holds, with a last look at the network after the count and the receipt, since a block can come between the reads.
 */
async function mayBeDropped (deps: EthereumDeps, state: LegState, signal: AbortSignal): Promise<boolean> {
  if (deps.nonces.holdOn(state.txid)?.letGo === undefined) return true
  const first = Math.min(...deps.nonces.letGoNonces(state.txid))
  const count = await deps.eth.transactionCount(state.from, signal).catch((): undefined => undefined)
  if (count === undefined || count < first) return false
  const unseen = await deps.eth.receipt(state.txid, state.chainId ?? 0, signal).then((found) => found === null, () => false)
  return unseen && await deps.eth.isKnown(state.txid, signal).then((known) => !known, () => false)
}

export async function advanceEthereum (deps: EthereumDeps, state: LegState, signal: AbortSignal): Promise<LegState> {
  if (isAbsorbing(state.phase)) return state
  let current = state
  // Whether a send was made in this step, taken or timed out: the same bytes are not sent again in it.
  let tried = false
  const raw = Uint8Array.from(Buffer.from(current.signedHex, 'hex'))
  if (current.phase === 'signed') {
    try {
      await deps.eth.send(raw, signal)
      tried = true
      current = { ...stampSend(deps.graces, current), phase: 'broadcast' }
    } catch (error) {
      if (!(error instanceof PortError) || (error.kind !== 'unknown' && error.kind !== 'rejected')) return current
      if (error.kind === 'unknown') {
        // A send that timed out, or was cut off by the quit, may have been taken: the leg stays signed and stamped, the receipt is read at once (a first send that
        // was mined is paid), and neither a refusal of the next send nor a node that does not list the bytes yet ends it as never sent until a grace has passed.
        tried = true
        current = stampSend(deps.graces, current)
      } else {
        // A refusal can also mean the network already holds these very bytes (a restart between the send and the save), and a node
        // may not show a pending transaction yet: a read that fails, or finds nothing, is waited out before the leg is called failed.
        const known = await deps.eth.isKnown(current.txid, signal).catch(() => null)
        if (known === null) return current
        if (!known) return sentLately(current, deps.graces) ? current : await dropped(deps, current, 'the network did not accept the payment', signal)
        current = { ...current, phase: 'broadcast', broadcastAt: current.broadcastAt ?? deps.now() }
      }
    }
  }
  const found = await deps.eth.receipt(current.txid, current.chainId ?? 0, signal).catch(() => null)
  if (found === null) {
    // Not mined: the same bytes again when the node has dropped them, never a new signature.
    if (!tried && !(await deps.eth.isKnown(current.txid, signal).catch(() => true))) {
      try {
        await deps.eth.send(raw, signal)
        // The node took them again: a node that lags may go on saying it does not know them, and a refusal of the next send is then no sign that another took the nonce.
        return stampSend(deps.graces, current)
      } catch (error) {
        // A resend that timed out may have been taken too.
        if (error instanceof PortError && error.kind === 'unknown') return stampSend(deps.graces, current)
        // Bytes the network refuses again, long after the last send it took or may have taken and still unknown: another transaction took the nonce.
        if (error instanceof PortError && error.kind === 'rejected' && !sentLately(current, deps.graces) &&
          await deps.eth.isKnown(current.txid, signal).catch(() => null) === false && await mayBeDropped(deps, current, signal)) return await dropped(deps, current, 'the network dropped the payment', signal)
      }
    }
    return current
  }
  const test = current.chainId !== undefined && current.chainId !== 1
  return judge(current, found.receipt, found.verified, test && deps.testNetworks()) ?? current
}

/** A leg signed and never sent: given up, its nonce handed back, when the network does not know the bytes; as it is when it does; undefined when that cannot be read. */
export async function abandonEthereum (deps: EthereumDeps, state: LegState, signal: AbortSignal): Promise<LegState | undefined> {
  if (state.phase !== 'signed') return state
  // A send that timed out or a restart between a send and its save leaves the leg signed while the network may still be about to show it: inside the grace it waits.
  if (sentLately(state, deps.graces)) return undefined
  const known = await deps.eth.isKnown(state.txid, signal).catch(() => undefined)
  if (known === undefined) return undefined
  return known ? state : await dropped(deps, state, NOT_SENT_FAILURE, signal)
}

export function adoptEthereum (nonces: NonceLedger, state: LegState): void {
  if (state.network !== 'ethereum' || state.chainId === undefined || state.nonce === undefined || isAbsorbing(state.phase)) return
  nonces.take(keyOf(state.chainId, state.from), state.nonce)
}

