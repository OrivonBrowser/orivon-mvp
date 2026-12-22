// A lock on a fake Bitcoin node: the deposit that made it, what spent it, what is in a block, and a Boltz that says what it is told to.
import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import { p2wpkh, Transaction } from '@scure/btc-signer'
import { decodeAddress, encodeAddress } from '../../../../wallet/btc/btc-address.js'
import { finishRefund, inspectSwapRefund, refundDigest } from '../../../../wallet/btc/swap-refund.js'
import { readSpendingTransaction } from '../../../../wallet/btc/swap-spend.js'
import { funding } from '../../../../wallet/btc/tests/psbt-fixtures.js'
import type { ChainReads, FollowDeps } from '../follow.js'
import { readKeep } from '../keep.js'
import type { Lock } from '../keep.js'
import { keepOf, PREIMAGE } from './swap-builder.js'

export const HEIGHT = 900_144
export const NOW = 1_800_000_000_000
export const REFUND_PRIVATE = new Uint8Array(32).fill(9)
const stranger = p2wpkh(secp256k1.getPublicKey(Uint8Array.from({ length: 32 }, (_, index) => index + 60), true))
const WALLET_KEY = Uint8Array.from({ length: 32 }, (_, index) => index + 1)
const own = p2wpkh(secp256k1.getPublicKey(WALLET_KEY, true))
export const OWN_ADDRESS = encodeAddress(own.script, 'mainnet') ?? ''

export const lock = readKeep(keepOf(HEIGHT)) as Lock
/** The person's signed deposit: its second output is the lock. */
const source = funding([{ script: own.script, amount: 200_000n }], 7)
function signedDeposit (): { readonly raw: Uint8Array, readonly txid: string } {
  const tx = new Transaction()
  tx.addInput({ txid: source.txid, index: 0, witnessUtxo: { script: own.script, amount: 200_000n } })
  tx.addOutput({ script: own.script, amount: 5_000n })
  tx.addOutput({ script: lock.outputScript, amount: BigInt(lock.lock) })
  tx.sign(WALLET_KEY)
  tx.finalize()
  return { raw: tx.extract(), txid: tx.id }
}
const deposit = signedDeposit()
export const TXID = deposit.txid

export interface Node {
  tip: number | undefined
  word: string | null
  down: boolean
  statusCalls: number
  historyCalls: number
  raws: Map<string, Uint8Array>
  confirmations: Map<string, number>
  /** The transactions of the swap address, and which of them no block has. */
  listed: string[]
  unmined: string[]
  /** The transactions of `listed` that paid the address instead of spending from it. */
  deposits: string[]
  utxos: { txid: string, index: number, sats: number }[]
  /** Reads that fail, by name. */
  unreadable: Set<'history' | 'unspent' | 'transaction' | 'tip'>
  now: number
}

export function node (): Node {
  return { tip: 900_000, word: 'transaction.confirmed', down: false, statusCalls: 0, historyCalls: 0, raws: new Map([[TXID, deposit.raw]]), confirmations: new Map([[TXID, 0]]), listed: [TXID], unmined: [TXID], deposits: [TXID], utxos: [{ txid: TXID, index: 1, sats: lock.lock }], unreadable: new Set(), now: NOW }
}

/** A block has the deposit. */
export function mine (n: Node): void {
  n.confirmations.set(TXID, 1)
  n.unmined = []
}

const fail = (n: Node, name: Parameters<Node['unreadable']['has']>[0]): void => { if (n.unreadable.has(name)) throw new Error('the node does not answer') }

export function chainOf (n: Node): ChainReads {
  return {
    tip: async () => { fail(n, 'tip'); if (n.tip === undefined) throw new Error('no tip'); return n.tip },
    unspent: async () => { fail(n, 'unspent'); return n.utxos },
    history: async () => {
      fail(n, 'history')
      n.historyCalls += 1
      return n.listed.map((txid) => ({ txid, sats: n.deposits.includes(txid) ? 1_000 : -1_000, height: n.unmined.includes(txid) ? null : 899_990 }))
    },
    transaction: async (txid) => {
      fail(n, 'transaction')
      const raw = n.raws.get(txid)
      return raw === undefined ? null : { raw, confirmations: n.confirmations.get(txid) ?? 0 }
    }
  }
}

export function depsOf (n: Node, skips: FollowDeps['skips'] = new Map()): FollowDeps {
  return {
    chain: chainOf(n),
    swapStatus: async () => {
      n.statusCalls += 1
      if (n.down) throw new Error('down')
      return n.word
    },
    now: () => n.now,
    skips
  }
}

/** Spends the lock through the claim leaf with `preimage`, as the service's claim shows on chain. */
export function claim (n: Node, preimage: Uint8Array = PREIMAGE): string {
  const tx = new Transaction({ allowUnknownOutputs: true, disableScriptCheck: true })
  tx.addInput({ txid: TXID, index: 1, witnessUtxo: { script: lock.outputScript, amount: BigInt(lock.lock) } })
  tx.addOutput({ script: stranger.script, amount: 90_000n })
  tx.updateInput(0, { finalScriptWitness: [new Uint8Array(64).fill(5), preimage, lock.claimLeaf, new Uint8Array(65).fill(6)] }, true)
  return spend(n, tx.extract())
}

/** The person's signature of a refund PSBT, made with the functions the Account uses. */
export function sign (psbt: Uint8Array): Uint8Array {
  const read = inspectSwapRefund(psbt, secp256k1.getPublicKey(REFUND_PRIVATE, true))
  if (!read.ok) throw new Error(`the wallet refuses this refund: ${read.reason}`)
  const finished = finishRefund(read, schnorr.sign(refundDigest(read), REFUND_PRIVATE, new Uint8Array(32)))
  return Transaction.fromPSBT(finished, { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true, allowUnknown: true }).extract()
}

/** Shows `raw` as what spent the lock, in no block until a test says one has it. */
export function spend (n: Node, raw: Uint8Array): string {
  const id = readSpendingTransaction(raw)?.txid ?? ''
  n.raws.set(id, raw)
  n.listed = [TXID, id]
  n.unmined = [id]
  n.utxos = []
  return id
}

export const ownScript = decodeAddress(OWN_ADDRESS)?.script
