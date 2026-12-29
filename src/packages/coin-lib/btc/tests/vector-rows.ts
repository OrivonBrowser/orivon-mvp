import table from '../../../../standards/coins/btc-0-1.vectors.json'

export interface AddressRow {
  source: string
  phrase: string
  path: string
  format: 'p2wpkh' | 'p2tr'
  privateKeyWif?: string
  publicKey?: string
  internalKey?: string
  outputKey?: string
  scriptPubKey?: string
  address: string
}
export interface ValidCodecRow { source: string, address: string, scriptPubKey: string }
export interface InvalidCodecRow { source: string, address: string, reason: string }
export interface SighashRow {
  source: string
  unsignedTx: string
  inputs: { scriptPubKey: string, amountSats: number }[]
  inputIndex: number
  privateKey: string
  publicKey: string
  sigHash: string
  signature: string
  signedTx: string
}
export interface TaprootInputRow {
  inputIndex: number
  internalPrivateKey: string
  merkleRoot: string | null
  hashType: number
  internalPublicKey: string
  tweak: string
  tweakedPrivateKey: string
  sigMsg: string
  sigHash: string
  witness: string
}
export interface TaprootRow { source: string, rawUnsignedTx: string, utxosSpent: { scriptPubKey: string, amountSats: number }[], inputs: TaprootInputRow[] }
export interface MessageHashRow { message: string, address: string, messageHash: string, toSpendTxid: string, toSignTxid: string }
export interface SimpleSignatureRow { message: string, privateKeysWif: string[], address: string, type: string, signatures: string[] }
export interface InvalidSignatureRow { description: string, message: string, address: string, signature: string }
export interface BtcVectors {
  addresses: AddressRow[]
  codec: { valid: ValidCodecRow[], invalid: InvalidCodecRow[] }
  p2wpkhSighash: SighashRow[]
  taprootKeyPath: TaprootRow[]
  messages: { hashes: MessageHashRow[], simple: SimpleSignatureRow[], invalid: InvalidSignatureRow[] }
}

export const vectors = table as unknown as BtcVectors
