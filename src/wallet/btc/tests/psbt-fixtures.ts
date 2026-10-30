import { hex } from '@scure/base'
import { sha256 } from '@noble/hashes/sha2.js'
import { RawTx, Transaction } from '@scure/btc-signer'
import { derivePrivateKey, derivePublicKey } from '../../keys/hd.js'
import { seedFromPhrase } from '../../keys/mnemonic.js'
import { hash160, scriptOfKey, xOnlyOf, type BtcNetwork } from '../btc-address.js'
import { encodeAddress } from '../btc-address.js'
import { pathSegments } from '../psbt-inspect.js'

/** The BIP-39 test phrase every published wallet vector for Bitcoin uses. */
export const PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const SEED = seedFromPhrase(PHRASE)?.seed ?? new Uint8Array()

const hash256 = (bytes: Uint8Array): Uint8Array => sha256(sha256(bytes))

export const privateKeyAt = (path: string): Uint8Array => derivePrivateKey(SEED, path) ?? new Uint8Array()
export const publicKeyAt = (path: string): Uint8Array => derivePublicKey(SEED, path) ?? new Uint8Array()

/** The master fingerprint of the phrase: the first four bytes of hash160 of the master public key, read big-endian. */
export const MASTER_FINGERPRINT = new DataView(hash160(publicKeyAt('m')).buffer).getUint32(0)

export type Kind = 'p2wpkh' | 'p2tr'

export const ownScript = (path: string, kind: Kind): Uint8Array => scriptOfKey(publicKeyAt(path), kind) ?? new Uint8Array()
export const ownAddress = (path: string, kind: Kind, network: BtcNetwork = 'mainnet'): string => encodeAddress(ownScript(path, kind), network) ?? ''

export const BIP84 = (index: number, chain = 0, coin = 0): string => `m/84'/${String(coin)}'/0'/${String(chain)}/${String(index)}`
export const BIP86 = (index: number, chain = 0, coin = 0): string => `m/86'/${String(coin)}'/0'/${String(chain)}/${String(index)}`

export interface Funding {
  /** The whole previous transaction. */
  readonly raw: Uint8Array
  /** Its id as the outpoint spells it: the double hash, reversed, in lower case hexadecimal. */
  readonly txid: string
}

/** A transaction that pays `outputs`, built from a made-up input: only its id and outputs matter to the spender. */
export function funding (outputs: readonly { script: Uint8Array, amount: bigint }[], salt = 1): Funding {
  const input = { txid: Uint8Array.from({ length: 32 }, (_, at) => (at === 0 ? salt : 0)), index: 0, finalScriptSig: new Uint8Array(), sequence: 0xffffffff }
  const base = { version: 2, segwitFlag: false, inputs: [input], outputs: outputs.map((output) => ({ amount: output.amount, script: output.script })), lockTime: 0 }
  const raw = RawTx.encode(base)
  return { raw, txid: hex.encode(hash256(raw).reverse()) }
}

export interface SpendInput {
  readonly script: Uint8Array
  readonly amount: bigint
  readonly txid?: string
  readonly index?: number
  /** Attach the previous transaction that proves the amount. */
  readonly proof?: boolean
  /** The derivation the input lists; `fingerprint` defaults to zero. */
  readonly path?: string
  readonly kind?: Kind
  readonly fingerprint?: number
  readonly sequence?: number
  readonly sighashType?: number
  /** The witnessUtxo, when it should differ from the truth. */
  readonly claimed?: { script: Uint8Array, amount: bigint }
  /** Leave the witnessUtxo out. */
  readonly noWitnessUtxo?: boolean
  /** The key the derivation entry names, when it should not be the one at `path`. */
  readonly namedKey?: Uint8Array
}

export interface SpendOutput {
  readonly script: Uint8Array
  readonly amount: bigint
  readonly path?: string
  readonly kind?: Kind
}

export interface Built {
  readonly bytes: Uint8Array
  readonly tx: Transaction
  /** The previous transactions, by input position. */
  readonly previous: (Funding | null)[]
}

/** A version 0 PSBT spending `inputs` into `outputs`. */
export function buildPsbt (inputs: readonly SpendInput[], outputs: readonly SpendOutput[], options: { lockTime?: number, salt?: number } = {}): Built {
  const tx = new Transaction({ allowUnknownOutputs: true, allowUnknownInputs: true, lockTime: options.lockTime ?? 0, disableScriptCheck: true })
  const previous: (Funding | null)[] = []
  inputs.forEach((spend, at) => {
    const made = funding([{ script: spend.script, amount: spend.amount }], (options.salt ?? 1) + at)
    const txid = spend.txid ?? made.txid
    previous.push(spend.proof === true ? made : null)
    const witnessUtxo = spend.claimed ?? { script: spend.script, amount: spend.amount }
    const derivation = spend.path === undefined ? {} : derivationFor(spend.path, spend.kind ?? 'p2wpkh', spend.fingerprint ?? 0, spend.namedKey)
    tx.addInput({
      txid, index: spend.index ?? 0, sequence: spend.sequence ?? 0xfffffffd,
      ...(spend.noWitnessUtxo === true ? {} : { witnessUtxo }),
      ...(spend.proof === true ? { nonWitnessUtxo: made.raw } : {}),
      ...(spend.sighashType === undefined ? {} : { sighashType: spend.sighashType }),
      ...derivation
    })
  })
  for (const output of outputs) {
    const derivation = output.path === undefined ? {} : derivationFor(output.path, output.kind ?? 'p2wpkh', 0)
    tx.addOutput({ script: output.script, amount: output.amount, ...derivation })
  }
  return { bytes: tx.toPSBT(0), tx, previous }
}

function derivationFor (path: string, kind: Kind, fingerprint: number, named?: Uint8Array): Record<string, unknown> {
  const publicKey = named ?? publicKeyAt(path)
  const segments = pathSegments(path) ?? []
  if (kind === 'p2wpkh') return { bip32Derivation: [[publicKey, { fingerprint, path: segments }]] }
  const internal = xOnlyOf(publicKey) ?? new Uint8Array()
  return { tapInternalKey: internal, tapBip32Derivation: [[internal, { hashes: [], der: { fingerprint, path: segments } }]] }
}
