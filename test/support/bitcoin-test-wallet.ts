// The Bitcoin keys, addresses and made-up funding transactions a test of core is fed, derived from the published BIP-39 test phrase with @scure.
// The coin library is for the packages, so core's tests derive these here; and what core answers is compared with a derivation that is not the packages' own.
import { sha256 } from '@noble/hashes/sha2.js'
import { hex } from '@scure/base'
import { HDKey } from '@scure/bip32'
import { mnemonicToSeedSync } from '@scure/bip39'
import { p2tr, p2wpkh, RawTx, Transaction } from '@scure/btc-signer'

const root = HDKey.fromMasterSeed(mnemonicToSeedSync('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'))

export const BIP84 = (index: number, chain = 0, coin = 0): string => `m/84'/${String(coin)}'/0'/${String(chain)}/${String(index)}`
export const BIP86 = (index: number, chain = 0, coin = 0): string => `m/86'/${String(coin)}'/0'/${String(chain)}/${String(index)}`

export const privateKeyAt = (path: string): Uint8Array => root.derive(path).privateKey as Uint8Array
export const publicKeyAt = (path: string): Uint8Array => root.derive(path).publicKey as Uint8Array

type Kind = 'p2wpkh' | 'p2tr'
const paymentOf = (path: string, kind: Kind): { readonly script: Uint8Array, readonly address?: string } =>
  kind === 'p2wpkh' ? p2wpkh(publicKeyAt(path)) : p2tr(publicKeyAt(path).slice(1))

export const ownScript = (path: string, kind: Kind): Uint8Array => paymentOf(path, kind).script
export const ownAddress = (path: string, kind: Kind): string => paymentOf(path, kind).address as string

/** A transaction that pays `outputs`, built from a made-up input: only its id and outputs matter to the spender. */
export function funding (outputs: readonly { script: Uint8Array, amount: bigint }[], salt = 1): { readonly raw: Uint8Array, readonly txid: string } {
  const input = { txid: Uint8Array.from({ length: 32 }, (_, at) => (at === 0 ? salt : 0)), index: 0, finalScriptSig: new Uint8Array(), sequence: 0xffffffff }
  const raw = RawTx.encode({ version: 2, segwitFlag: false, inputs: [input], outputs: outputs.map(({ script, amount }) => ({ amount, script })), lockTime: 0 })
  return { raw, txid: hex.encode(sha256(sha256(raw)).reverse()) }
}

/** The outpoints a PSBT spends, with the amount each proves, and what it pays; nothing of either for bytes that are no PSBT. */
export function readSpendAndPay (psbt: Uint8Array): { readonly spent: readonly { readonly outpoint: string, readonly amount: bigint | null }[], readonly paid: readonly { readonly script: Uint8Array, readonly amount: bigint }[] } {
  let tx: Transaction
  try {
    tx = Transaction.fromPSBT(psbt, { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true })
  } catch {
    return { spent: [], paid: [] }
  }
  return {
    spent: Array.from({ length: tx.inputsLength }, (_, at) => {
      const { txid, index, witnessUtxo, nonWitnessUtxo } = tx.getInput(at)
      return { outpoint: `${hex.encode(txid as Uint8Array)}:${String(index)}`, amount: witnessUtxo?.amount ?? nonWitnessUtxo?.outputs[index ?? 0]?.amount ?? null }
    }),
    paid: Array.from({ length: tx.outputsLength }, (_, at) => {
      const { script, amount } = tx.getOutput(at)
      return { script: script ?? new Uint8Array(), amount: amount ?? 0n }
    })
  }
}
