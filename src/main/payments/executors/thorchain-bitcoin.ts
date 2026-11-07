// The Bitcoin half of a THORChain deposit. The wallet builds the PSBT; it is read back before anything is signed, against the rules
// THORChain's UTXO deposits are made by: the vault is output 0, exactly one data output carries the memo this build wrote, anything
// else is the person's own change, every input is one of the person's coins (THORChain refunds to the address of the first input), and the
// fee is the inputs less the outputs, never below THORChain's rate. The finished transaction is read once more before it is kept.

import { bytesToHex } from '@noble/hashes/utils.js'
import { heldDepositDoubt } from '../../../payments/facilitators/thorchain-checks.js'
import { MAX_OP_RETURN_BYTES } from '../../../payments/facilitators/thorchain-memo.js'
import { btcRateInBounds, MAX_BTC_FEE_RATE } from '../../../payments/fees.js'
import { bitcoinCovers, heldCoinsOf } from '../../../payments/network-fee.js'
import { decodeAddress } from '../../../wallet/btc/btc-address.js'
import { dataScriptOf } from '../../../wallet/btc/btc-build.js'
import { readSignedBitcoinTransaction } from '../../../wallet/btc/btc-signed.js'
import { estimateVSize, readPsbt, viewInputsForFee, viewOutputs } from '../../../wallet/btc/psbt-inspect.js'
import { advanceBitcoin, unshownSend } from './bitcoin-transfer.js'
import type { ConfirmedLeg, Ending, Graces } from './executor.js'
import { LegError, refuse, refuseFee, refuseFeeBounds, sendRecorded, sentLately } from './executor.js'
import type { Coin } from './ports.js'
import { buildAgainst, heldFor, psbtInputs, spendsVetted } from './unresolved-sends.js'
import type { UnresolvedSends } from './unresolved-sends.js'
import type { ThorchainPorts } from './thorchain-ports.js'
import { DEPOSIT_VALID_MS, MAX_REFUND_ADDRESSES, THORCHAIN_EXECUTOR_ID } from './thorchain-state.js'
import type { SwapPayout, ThorchainState } from './thorchain-state.js'

/** The share of THORChain's fee rate a deposit must pay, in percent: the size of a transaction is estimated before it is signed, so a hair under the rate is not a refusal. */
const RATE_FLOOR_PERCENT = 95n

export interface BitcoinDepositPlan {
  /** The vault THORChain lists for Bitcoin now. */
  readonly vault: string
  /** The memo this build wrote. */
  readonly memo: string
  readonly amountSats: bigint
  /** THORChain's rate for Bitcoin in satoshis per virtual byte. */
  readonly gasRate: number
}

export interface BitcoinDepositDeps {
  readonly now: () => number
  /** See `BitcoinDeps`. */
  readonly graces: Graces
  readonly ports: ThorchainPorts
  /** See `BitcoinDeps`. */
  readonly unresolved?: UnresolvedSends
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])

/** The text a data output carries (`OP_RETURN` and one push), or null for any other script. */
export function dataOutputText (script: Uint8Array): string | null {
  const direct = script[0] === 0x6a && script.length >= 2 && (script[1] ?? 0) <= 75 && script.length === 2 + (script[1] ?? 0)
  const pushed = script[0] === 0x6a && script[1] === 0x4c && script.length === 3 + (script[2] ?? 0)
  if (!direct && !pushed) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(script.subarray(direct ? 2 : 3))
  } catch {
    return null
  }
}

export interface CheckedDeposit {
  readonly outputs: readonly { readonly script: Uint8Array, readonly amount: bigint }[]
  /** The addresses of the coins the deposit spends: where a refund would come back to. */
  readonly spentFrom: readonly string[]
  /** The coins it spends, as `<txid>:<index>`. */
  readonly inputs: readonly string[]
}

/** The refusal for a PSBT that is not the deposit the plan describes, or what it spends and pays. */
export function checkDeposit (built: { readonly psbt: Uint8Array, readonly changeAddress: string | null }, plan: BitcoinDepositPlan, fed: readonly Coin[]): CheckedDeposit | string {
  const tx = readPsbt(built.psbt)
  if (tx === null) return 'the wallet built a payment that cannot be read'
  const views = viewInputsForFee(tx)
  if (views.length === 0 || views.some((view) => view.amount === null || view.proof === 'none' || view.contradictory)) return 'the fee of the payment cannot be known'
  const own = new Map(fed.map((coin) => [`${coin.txid}:${String(coin.index)}`, coin]))
  const spentFrom = new Set<string>()
  for (const view of views) {
    const coin = own.get(view.outpoint)
    const script = coin === undefined ? null : decodeAddress(coin.address)?.script
    if (coin === undefined || script === null || script === undefined || view.script === null || !sameBytes(script, view.script) || view.amount !== BigInt(coin.sats)) return 'the payment spends a coin that is not the person\'s'
    spentFrom.add(coin.address)
  }
  if (spentFrom.size > MAX_REFUND_ADDRESSES) return 'the payment spends coins from more addresses than a refund can be kept for'
  const outputs = viewOutputs(tx)
  const vault = decodeAddress(plan.vault)
  const [first, second, ...rest] = outputs
  if (vault === null || first === undefined || !sameBytes(first.script, vault.script) || first.amount !== plan.amountSats) return 'the payment does not pay the vault first'
  if (second === undefined || second.amount !== 0n || !sameBytes(second.script, dataScriptOf(new TextEncoder().encode(plan.memo)))) return 'the payment does not carry the memo in its one data output'
  const change = built.changeAddress === null ? null : decodeAddress(built.changeAddress)
  if (rest.length > 1 || (rest[0] !== undefined && (change === null || !sameBytes(rest[0].script, change.script)))) return 'the payment pays something besides the vault and the person\'s change'
  const fee = views.reduce((sum, view) => sum + (view.amount ?? 0n), 0n) - outputs.reduce((sum, output) => sum + output.amount, 0n)
  const size = BigInt(estimateVSize(tx, views))
  if (fee < 0n || fee > BigInt(MAX_BTC_FEE_RATE) * size) return 'the fee of the payment is above what Orivon pays'
  if (fee * 100n < BigInt(Math.ceil(plan.gasRate)) * size * RATE_FLOOR_PERCENT) return 'the fee of the payment is below the rate THORChain asks'
  return { outputs, spentFrom: [...spentFrom], inputs: views.map((view) => view.outpoint) }
}

/**
 * Whether a deposit still held, not yet known to the network, may be sent: the vault is read again from the operators, because one named long ago
 * may be retired since and funds sent to a retired vault are lost, and it is sent only while they still name it. `stop` says why not; `wait` is a
 * read that failed, operators that do not agree for now, or a stop inside the grace of a send that may have been made (a grace after the last send
 * recorded, or after signing when none is, and after the executor began: the bytes may be about to show), so nothing is decided and nothing is sent. A transaction the network already knows is let through, which covers a crash between the send and the save.
 */
export async function bitcoinDepositRefusal (deps: BitcoinDepositDeps, state: ThorchainState, signal: AbortSignal): Promise<{ readonly stop: string, readonly ending?: Ending } | { readonly wait: true } | undefined> {
  if (state.phase !== 'signed') return undefined
  const seen = await deps.ports.btc.confirmations(state.txid, signal).catch(() => undefined)
  if (seen === undefined) return { wait: true }
  if (seen !== null) return undefined
  const doubt = await heldDoubt(deps, state, signal)
  if (doubt === undefined || !('stop' in doubt)) return doubt
  if (sentLately(state, deps.graces)) return { wait: true }
  // A deposit that was sent is not sent again to a vault that is no longer named, but it may still be mined: it is ended only as a send that was tried is.
  if (!sendRecorded(state, deps.graces)) return doubt
  const kept = await unshownSend({ now: deps.now, graces: deps.graces, btc: deps.ports.btc, ...(deps.unresolved === undefined ? {} : { unresolved: deps.unresolved }) }, state, signal)
  return kept.phase === 'failed' && kept.failure !== undefined ? { stop: kept.failure, ...(kept.ending === undefined ? {} : { ending: kept.ending }) } : { wait: true }
}

async function heldDoubt (deps: BitcoinDepositDeps, state: ThorchainState, signal: AbortSignal): Promise<{ readonly stop: string, readonly ending?: Ending } | { readonly wait: true } | undefined> {
  // Waiting for the operators ends here too: a deposit signed too long ago is never sent.
  if (deps.now() - state.signedAt > DEPOSIT_VALID_MS) return { stop: 'the deposit was signed too long ago to be sent' }
  const listed = await deps.ports.thornode.inboundAddresses(signal).catch(() => undefined)
  if (listed === undefined) return { wait: true }
  return heldDepositDoubt(listed, { chain: 'BTC', vault: state.expected.to, payoutChain: state.swap.payout.chain })
}

export async function startBitcoinDeposit (deps: BitcoinDepositDeps, input: ConfirmedLeg, plan: BitcoinDepositPlan, payout: SwapPayout, signal: AbortSignal): Promise<ThorchainState> {
  const { ports } = deps
  const { payer } = input
  const memo = new TextEncoder().encode(plan.memo)
  if (memo.length > MAX_OP_RETURN_BYTES) return refuse('the memo does not fit in a Bitcoin data output')
  if (plan.amountSats <= 0n || plan.amountSats > BigInt(Number.MAX_SAFE_INTEGER)) return refuse('the amount cannot be paid')
  const from = await ports.btc.address(payer, signal)
  const wallet = await ports.btc.feeRate(signal)
  if (!btcRateInBounds(wallet)) return refuseFeeBounds(wallet)
  const rate = Math.max(wallet, plan.gasRate)
  if (!btcRateInBounds(rate)) return refuseFeeBounds(rate, 'THORChain asks a fee rate above what Orivon pays')
  const coins = await ports.btc.coins(from, signal)
  // Before anything is built: an earlier send of these coins whose coin is no longer listed is read again, and a deposit from other coins is not built while it may be mined.
  const held = await heldFor({ btc: ports.btc, ...(deps.unresolved === undefined ? {} : { unresolved: deps.unresolved }) }, from, coins, signal)
  // The same selection the wallet's build makes, with the vault and the memo's data output the build will be asked for, at the rate it will be asked at, over every coin: a deposit held to
  // the coins of an earlier send is built from the others when those cannot pay it, and when none can the refusal is the ledger's.
  const owned = heldCoinsOf(coins)
  const vault = decodeAddress(plan.vault)
  if (vault === null) return refuse('the vault is not a Bitcoin address')
  if (owned === undefined && coins.length > 0) return refuse('the coins at the paying address are at addresses of both kinds, or of a kind a payment is not built from, and cannot be spent together')
  if (owned === undefined || !bitcoinCovers(owned, plan.amountSats, rate, vault.script, [dataScriptOf(memo)])) return refuseFee()

  const { built, pool } = await buildAgainst(coins, held, plan.amountSats, async (spendable) => await ports.buildDeposit([{ address: plan.vault, amountSats: Number(plan.amountSats) }, { data: bytesToHex(memo) }], rate, spendable, payer, signal), (made) => psbtInputs(made.psbt))
  const checked = checkDeposit(built, plan, pool)
  if (typeof checked === 'string') return refuse(checked)

  const raw = await ports.sign.bitcoin(built.psbt, payer, signal)
  const read = readSignedBitcoinTransaction(raw)
  const same = read !== null && read.outputs.length === checked.outputs.length && checked.outputs.every((output, at) => read.outputs[at]?.amount === output.amount && sameBytes(read.outputs[at]?.script ?? new Uint8Array(), output.script))
  if (read === null || !same || !spendsVetted(raw, checked.inputs)) throw new LegError('refused', 'the signed transaction is not the payment that was confirmed')
  return {
    executor: THORCHAIN_EXECUTOR_ID,
    phase: 'signed',
    network: 'bitcoin',
    payer: payer.origin,
    from,
    signedHex: bytesToHex(raw),
    txid: read.txid,
    expected: { kind: 'bitcoin', to: plan.vault, amount: plan.amountSats.toString() },
    signedAt: deps.now(),
    swap: { stage: 'deposit', source: 'BTC', payout, refundTo: checked.spentFrom }
  }
}

/**
 * One step forward of a Bitcoin deposit the network may not know yet: the steps of a Bitcoin send (`advanceBitcoin`), which stamp a send that timed out, that the node took, that
 * answered `unavailable`, or that it refused, since any of those may have left. A deposit it keeps refusing is waited on like any send the network does not show.
 */
export async function advanceBitcoinDeposit (deps: BitcoinDepositDeps, state: ThorchainState, signal: AbortSignal): Promise<ThorchainState> {
  const stepped = await advanceBitcoin({ now: deps.now, graces: deps.graces, btc: deps.ports.btc, sign: deps.ports.sign, ...(deps.unresolved === undefined ? {} : { unresolved: deps.unresolved }) }, state, signal)
  return { ...stepped, swap: state.swap }
}
