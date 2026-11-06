// The Bitcoin half of a THORChain deposit. The wallet builds the PSBT; it is read back before anything is signed, against the rules
// THORChain's UTXO deposits are made by: the vault is output 0, exactly one data output carries the memo this build wrote, anything
// else is the person's own change, every input is one of the person's coins (THORChain refunds to the address of the first input), and the
// fee is the inputs less the outputs, never below THORChain's rate. The finished transaction is read once more before it is kept.

import { bytesToHex } from '@noble/hashes/utils.js'
import { heldDepositDoubt } from '../../../payments/facilitators/thorchain-checks.js'
import { MAX_OP_RETURN_BYTES } from '../../../payments/facilitators/thorchain-memo.js'
import { btcRateInBounds, MAX_BTC_FEE_RATE } from '../../../payments/fees.js'
import { decodeAddress } from '../../../wallet/btc/btc-address.js'
import { dataScriptOf } from '../../../wallet/btc/btc-build.js'
import { readSignedBitcoinTransaction } from '../../../wallet/btc/btc-signed.js'
import { estimateVSize, readPsbt, viewInputsForFee, viewOutputs } from '../../../wallet/btc/psbt-inspect.js'
import { advanceBitcoin, unshownSend } from './bitcoin-transfer.js'
import type { ConfirmedLeg, Graces } from './executor.js'
import { LegError, refuse, sendRecorded, sentLately, stampSend } from './executor.js'
import { PortError } from './ports.js'
import type { Coin } from './ports.js'
import { NOT_REPLACING_REFUSAL, poolFor, spendsEvery, UNRESOLVED_REFUSAL } from './unresolved-sends.js'
import type { UnresolvedSends } from './unresolved-sends.js'
import type { ThorchainPorts } from './thorchain-ports.js'
import { DEPOSIT_VALID_MS, THORCHAIN_EXECUTOR_ID } from './thorchain-state.js'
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
export async function bitcoinDepositRefusal (deps: BitcoinDepositDeps, state: ThorchainState, signal: AbortSignal): Promise<{ readonly stop: string } | { readonly wait: true } | undefined> {
  if (state.phase !== 'signed') return undefined
  const seen = await deps.ports.btc.confirmations(state.txid, signal).catch(() => undefined)
  if (seen === undefined) return { wait: true }
  if (seen !== null) return undefined
  const doubt = await heldDoubt(deps, state, signal)
  if (doubt === undefined || !('stop' in doubt)) return doubt
  if (sentLately(state, deps.graces)) return { wait: true }
  // A deposit that was sent is not sent again to a vault that is no longer named, but it may still be mined: it is ended only as a send that was tried is.
  if (!sendRecorded(state, deps.graces)) return doubt
  const kept = await unshownSend({ now: deps.now, graces: deps.graces, btc: deps.ports.btc }, state, signal)
  return kept.phase === 'failed' && kept.failure !== undefined ? { stop: kept.failure } : { wait: true }
}

async function heldDoubt (deps: BitcoinDepositDeps, state: ThorchainState, signal: AbortSignal): Promise<{ readonly stop: string } | { readonly wait: true } | undefined> {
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
  if (!btcRateInBounds(wallet)) return refuse('the network asks a fee above what Orivon pays')
  const rate = Math.max(wallet, plan.gasRate)
  if (!btcRateInBounds(rate)) return refuse('THORChain asks a fee rate above what Orivon pays')
  const coins = await ports.btc.coins(from, signal)
  if (coins.reduce((sum, coin) => sum + BigInt(coin.sats), 0n) < plan.amountSats) return refuse('the paying address does not hold enough for this payment')

  const held = deps.unresolved?.coins() ?? new Map<string, string>()
  const pool = poolFor(coins, held, plan.amountSats)
  if (!pool.ok) return refuse(pool.reason)

  const built = await ports.buildDeposit([{ address: plan.vault, amountSats: Number(plan.amountSats) }, { data: bytesToHex(memo) }], rate, pool.coins, payer, signal).catch((error: unknown) => {
    throw pool.bound.size > 0 && error instanceof LegError && error.kind === 'refused' ? new LegError('refused', UNRESOLVED_REFUSAL) : error
  })
  const checked = checkDeposit(built, plan, pool.coins)
  if (typeof checked === 'string') return refuse(checked)
  if (!spendsEvery(checked.inputs, held, pool.bound)) return refuse(NOT_REPLACING_REFUSAL)

  const raw = await ports.sign.bitcoin(built.psbt, payer, signal)
  const read = readSignedBitcoinTransaction(raw)
  const same = read !== null && read.outputs.length === checked.outputs.length && checked.outputs.every((output, at) => read.outputs[at]?.amount === output.amount && sameBytes(read.outputs[at]?.script ?? new Uint8Array(), output.script))
  if (read === null || !same) throw new LegError('refused', 'the signed transaction is not the payment that was confirmed')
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
 * One step forward of a Bitcoin deposit the network may not know yet. `advanceBitcoin` stamps a send that timed out or that the node took, and a later doubt
 * waits out the grace after that stamp. A send that failed any other way but a refusal (`unavailable` sent nothing, by the router's account) is stamped here
 * as well, as the Ethereum deposit's allowance is: the stamp only makes a later doubt wait one grace before it ends the deposit unsent. A send the node refused
 * is no send and stamps nothing, so a deposit it keeps refusing is ended unsent a grace after its signature.
 */
export async function advanceBitcoinDeposit (deps: BitcoinDepositDeps, state: ThorchainState, signal: AbortSignal): Promise<ThorchainState> {
  let refused = false
  const send = deps.ports.btc.send
  const btc = { ...deps.ports.btc, send: async (raw: Uint8Array, at: AbortSignal) => await send(raw, at).catch((error: unknown) => { refused = error instanceof PortError && error.kind === 'rejected'; throw error }) }
  const stepped = await advanceBitcoin({ now: deps.now, graces: deps.graces, btc, sign: deps.ports.sign, ...(deps.unresolved === undefined ? {} : { unresolved: deps.unresolved }) }, state, signal)
  return { ...(stepped.phase === 'signed' && !refused ? stampSend(deps.graces, stepped) : stepped), swap: state.swap }
}
