// Whether a transaction that a node says spent a coin of the person carries a signature for that coin, checked here and not believed. A node that names a spender can be wrong or
// lie, and a lie that ends a send as unable to be mined lets a payment be built from other coins while the send is still mined. Only the person's key can sign for the coin's script,
// so a transaction whose input carries a valid signature for that script was authorised by the person (an earlier payment, or another wallet with the same seed), and no node can forge one.
// The bytes of the spender and of every transaction it spends from are hashed to the ids they were asked for before any amount or script in them is used.

import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { SigHash, Transaction } from '@scure/btc-signer'
import { concat, hash160, scriptKind } from '../../../../wallet/btc/btc-address.js'

/** The most inputs a spender may have for a Taproot signature of it to be checked: that signature commits to every input, and each one is a read of the node. As many as a payment may have. */
export const MAX_PROOF_INPUTS = 100

interface Previous {
  readonly script: Uint8Array
  readonly amount: bigint
}

interface Outpoint {
  readonly txid: string
  readonly index: number
}

const load = (raw: Uint8Array): Transaction | null => {
  try {
    return Transaction.fromRaw(raw, { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true })
  } catch {
    return null
  }
}

/** The id of a transaction from its bytes, which does not wait for every input to carry a signature as `Transaction.id` does. */
function idOf (tx: Transaction): string {
  try {
    return bytesToHex(sha256(sha256(tx.toBytes(true, false))).reverse())
  } catch {
    return ''
  }
}

function verifyP2wpkh (tx: Transaction, at: number, previous: Previous, witness: readonly Uint8Array[]): boolean {
  const [withType, publicKey] = witness
  if (witness.length !== 2 || withType === undefined || publicKey === undefined || publicKey.length !== 33) return false
  const program = previous.script.subarray(2)
  if (bytesToHex(hash160(publicKey)) !== bytesToHex(program)) return false
  // Only the signature a wallet makes for a payment, over every input and output, proves the person authorised this transaction.
  if (withType.length < 9 || withType[withType.length - 1] !== SigHash.ALL) return false
  const scriptCode = concat(Uint8Array.of(0x76, 0xa9, 0x14), program, Uint8Array.of(0x88, 0xac))
  try {
    const digest = tx.preimageWitnessV0(at, scriptCode, SigHash.ALL, previous.amount)
    return secp256k1.verify(secp256k1.Signature.fromDER(withType.subarray(0, -1)), digest, publicKey, { prehash: false, lowS: false })
  } catch {
    return false
  }
}

function verifyP2tr (tx: Transaction, at: number, previous: readonly Previous[], witness: readonly Uint8Array[]): boolean {
  const [signature] = witness
  const mine = previous[at]
  if (witness.length !== 1 || signature === undefined || mine === undefined || (signature.length !== 64 && signature.length !== 65)) return false
  const hashType = signature.length === 65 ? signature[64] as number : SigHash.DEFAULT
  if (signature.length === 65 && hashType === SigHash.DEFAULT) return false
  if (hashType !== SigHash.DEFAULT && hashType !== SigHash.ALL) return false
  try {
    const digest = tx.preimageWitnessV1(at, previous.map((each) => each.script), hashType, previous.map((each) => each.amount))
    return schnorr.verify(signature.subarray(0, 64), digest, mine.script.subarray(2))
  } catch {
    return false
  }
}

/**
 * Whether `spender` (the bytes a node served for transaction `spenderTxid`) spends output `spent` with a valid signature for the script of that output. The script and the amount of
 * the output come from the bytes of the transaction it is in, which `parentOf` fetches and which must hash to the id of `spent`. Only a native SegWit or a Taproot key-path output is
 * checked, with the signature a wallet makes for a payment; anything else is not proof, and neither is a transaction that cannot be read.
 */
export async function spenderSigns (spender: Uint8Array, spenderTxid: string, spent: Outpoint, parentOf: (txid: string) => Promise<Uint8Array | null>): Promise<boolean> {
  const tx = load(spender)
  if (tx === null || idOf(tx) !== spenderTxid || tx.inputsLength === 0) return false
  const outpoints = Array.from({ length: tx.inputsLength }, (_, at): Outpoint | null => {
    const input = tx.getInput(at)
    return input.txid === undefined || input.index === undefined ? null : { txid: bytesToHex(input.txid), index: input.index }
  })
  if (outpoints.some((outpoint) => outpoint === null)) return false
  const at = outpoints.findIndex((outpoint) => outpoint?.txid === spent.txid && outpoint.index === spent.index)
  if (at === -1) return false

  const parents = new Map<string, Transaction | null>()
  const previousOf = async (outpoint: Outpoint): Promise<Previous | null> => {
    if (!parents.has(outpoint.txid)) {
      const raw = await parentOf(outpoint.txid).catch((): null => null)
      const parent = raw === null ? null : load(raw)
      parents.set(outpoint.txid, parent !== null && idOf(parent) === outpoint.txid ? parent : null)
    }
    const output = parents.get(outpoint.txid)?.getOutput(outpoint.index)
    return output?.script === undefined || output.amount === undefined ? null : { script: output.script, amount: output.amount }
  }

  const mine = await previousOf(spent)
  const witness = tx.getInput(at).finalScriptWitness
  if (mine === null || witness === undefined) return false
  switch (scriptKind(mine.script)) {
    case 'p2wpkh': return verifyP2wpkh(tx, at, mine, witness)
    case 'p2tr': {
      if (tx.inputsLength > MAX_PROOF_INPUTS) return false
      const every: Previous[] = []
      for (const outpoint of outpoints as Outpoint[]) {
        const previous = await previousOf(outpoint)
        if (previous === null) return false
        every.push(previous)
      }
      return verifyP2tr(tx, at, every, witness)
    }
    default: return false
  }
}
