// A payment that must spend given coins: the coins of every send that may still be mined, so that at most one of this payment and each of them can be. Every such coin is spent; other coins are
// added only when those do not pay, the most valuable first. With no coin to spend the build is the one every other payment has (`buildTransaction`).
import { Transaction } from '@scure/btc-signer'
import { dustLimit, inputVBytes, outputVBytes, scriptKind, decodeAddress, xOnlyOf } from '../../../../wallet/btc/btc-address.js'
import { MAX_PROOF_READS, paymentVBytes } from '../../../../wallet/btc/btc-build.js'
import { feeFor } from '../../../../wallet/btc/coin-select.js'
import { btcPath, KIND_OF_PURPOSE } from '../../../../wallet/btc/btc-paths.js'
import type { BtcPath } from '../../../../wallet/btc/btc-paths.js'
import { attachProof, MAX_PSBT_INPUTS, pathSegments } from '../../../../wallet/btc/psbt-inspect.js'
import type { OwnCoin } from './coins.js'

/** The person's key behind the address of a coin. */
export interface CoinKey {
  readonly script: Uint8Array
  readonly parts: BtcPath
  readonly publicKey: Uint8Array
}

export interface HeldPlan {
  readonly held: readonly OwnCoin[]
  readonly others: readonly OwnCoin[]
  readonly outputs: readonly { readonly script: Uint8Array, readonly amount: bigint }[]
  readonly feeRate: number
  readonly change: CoinKey
  /** The key of an address by its script in hex, or undefined for one that is not the person's. */
  readonly keyOf: (address: string) => CoinKey | undefined
}

const SEQUENCE_REPLACEABLE = 0xfffffffd

function derivation (parts: BtcPath, publicKey: Uint8Array): Record<string, unknown> {
  const path = pathSegments(btcPath(parts)) ?? []
  if (parts.purpose === 84) return { bip32Derivation: [[publicKey, { fingerprint: 0, path }]] }
  const internal = xOnlyOf(publicKey) ?? new Uint8Array()
  return { tapInternalKey: internal, tapBip32Derivation: [[internal, { hashes: [], der: { fingerprint: 0, path } }]] }
}

/** The coins taken and what is left for change, or null when they cannot pay. */
function choose (plan: HeldPlan): { readonly picked: readonly OwnCoin[], readonly change: number } | null {
  const kind = KIND_OF_PURPOSE[plan.change.parts.purpose]
  const scripts = plan.outputs.map((output) => output.script)
  const target = Number(plan.outputs.reduce((sum, output) => sum + output.amount, 0n))
  const worth = (coin: OwnCoin): number => coin.sats - feeFor(inputVBytes(kind), plan.feeRate)
  const rest = [...plan.others].filter((coin) => worth(coin) > 0).sort((a, b) => worth(b) - worth(a))
  const picked: OwnCoin[] = [...plan.held]
  for (;;) {
    if (picked.length > MAX_PSBT_INPUTS) return null
    const paid = picked.reduce((sum, coin) => sum + coin.sats, 0)
    const whole = feeFor(paymentVBytes({ inputs: picked.length, kind, outputScripts: scripts, changeScript: plan.change.script }), plan.feeRate)
    const left = paid - target - whole
    if (left >= dustLimit(plan.change.script)) return { picked, change: left }
    const bare = whole - feeFor(outputVBytes(plan.change.script), plan.feeRate)
    if (paid - target >= bare) return { picked, change: 0 }
    const next = rest.shift()
    if (next === undefined) return null
    picked.push(next)
  }
}

/** The PSBT, or null when the coins cannot pay or an address of one is not the person's. */
export async function buildHolding (plan: HeldPlan, getTransaction: (txid: string) => Promise<Uint8Array | null>): Promise<Uint8Array | null> {
  const chosen = choose(plan)
  if (chosen === null) return null
  const kind = KIND_OF_PURPOSE[plan.change.parts.purpose]
  const tx = new Transaction({ allowUnknownOutputs: true, disableScriptCheck: true })
  for (const coin of chosen.picked) {
    const key = plan.keyOf(coin.address)
    const script = decodeAddress(coin.address)?.script
    if (key === undefined || script === undefined || script === null || scriptKind(script) !== kind) return null
    tx.addInput({ txid: coin.txid, index: coin.index, sequence: SEQUENCE_REPLACEABLE, witnessUtxo: { script: key.script, amount: BigInt(coin.sats) }, ...derivation(key.parts, key.publicKey) })
  }
  for (const output of plan.outputs) tx.addOutput({ script: output.script, amount: output.amount })
  if (chosen.change > 0) tx.addOutput({ script: plan.change.script, amount: BigInt(chosen.change), ...derivation(plan.change.parts, plan.change.publicKey) })
  // A segwit v0 signature commits only to the amount of its own input, so each input carries the transaction that proves it.
  if (kind === 'p2wpkh') {
    const reads = new Map<string, Uint8Array | null>()
    for (const [position, coin] of chosen.picked.entries()) {
      if (!reads.has(coin.txid) && reads.size < MAX_PROOF_READS) reads.set(coin.txid, await getTransaction(coin.txid).catch(() => null))
      const raw = reads.get(coin.txid)
      if (raw !== undefined && raw !== null) attachProof(tx, position, raw)
    }
  }
  return tx.toPSBT(0)
}
