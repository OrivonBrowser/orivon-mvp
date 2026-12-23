import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { parseTransaction, serializeTransaction } from 'viem'
import { derivePrivateKey } from '../../keys/hd.js'
import { seedFromPhrase } from '../../keys/mnemonic.js'
import { compressedPublicKey } from '../../keys/secp256k1.js'
import { addressOfPublicKey, parseAddress, toChecksumAddress } from '../../sign-payloads/eth-address.js'
import { ethDigest, ethPayload, personalMessageDigest } from '../../sign-payloads/eth.js'
import { signEthPayload } from '../../sign-payloads/eth-sign.js'
import { parseUnsignedTransaction } from '../../sign-payloads/eth-transaction.js'
import table from '../../../../standards/coins/eth-0-1.vectors.json'

export interface TransactionFields {
  type: 0 | 2
  chainId: number
  nonce: number
  gasPrice?: string
  maxPriorityFeePerGas?: string
  maxFeePerGas?: string
  gas: number
  to?: string
  value?: string
  data?: string
}
export interface MessageRow { source: string, privateKey?: string, phrase?: string, path?: string, address: string, message: string | null, messageHex: string, digest?: string, signature: string }
export interface TypedDataRow { source: string, privateKey: string, address: string, typedData: unknown, digest: string, signature: string }
export interface TransactionRow { source: string, privateKey: string, fields: TransactionFields, signingHash: string, signedTransaction: string, accessList?: true }
export interface ListRow { source: string, list?: string, phrase: string, path: string, address: string }
export interface AddressRow { source: string, address: string }
export interface EthVectorTable { addresses: AddressRow[], messages: MessageRow[], typedData: TypedDataRow[], transactions: TransactionRow[], lists: ListRow[] }

export const vectors = table as unknown as EthVectorTable

/** The key a row names: its private key, or the one at its path in its phrase. */
export function keyOf (row: { privateKey?: string, phrase?: string, path?: string }): Uint8Array {
  if (row.privateKey !== undefined) return hexToBytes(row.privateKey)
  const seed = seedFromPhrase(row.phrase ?? '', '')
  const key = seed === null ? null : derivePrivateKey(seed.seed, row.path ?? '')
  if (key === null) throw new Error('a row names no key')
  return key
}

export const addressOfKey = (key: Uint8Array): string => toChecksumAddress(addressOfPublicKey(compressedPublicKey(key)) as Uint8Array)

/** An Ethereum signature as the table writes it: r, s, then v as 27 or 28. */
export const ethereumSignature = (signature: Uint8Array | null): string => signature === null ? 'refused' : `${bytesToHex(signature.subarray(0, 64))}${(27 + (signature[64] as number)).toString(16)}`

/** The unsigned transaction of a signed one, as viem serialises it. */
export function unsignedOf (signedTransaction: string): Uint8Array {
  const { r, s, v, yParity, ...fields } = parseTransaction(`0x${signedTransaction}`) as Record<string, unknown>
  void [r, s, v, yParity]
  return hexToBytes(serializeTransaction(fields as Parameters<typeof serializeTransaction>[0]).slice(2))
}

function transactionProblems (row: TransactionRow): string[] {
  const unsigned = unsignedOf(row.signedTransaction)
  const payload = ethPayload('eth-transaction', unsigned)
  const digest = ethDigest('eth-transaction', payload)
  const problems: string[] = []
  if (digest === null || bytesToHex(digest) !== row.signingHash) problems.push(`${row.source}: signing hash ${digest === null ? 'refused' : bytesToHex(digest)}`)
  const read = parseUnsignedTransaction(unsigned)
  const { fields } = row
  if (read === null) return [...problems, `${row.source}: the reader refuses the transaction`]
  const same = read.type === fields.type && Number(read.chainId) === fields.chainId && Number(read.nonce) === fields.nonce && Number(read.gasLimit) === fields.gas &&
    read.value === BigInt(fields.value ?? 0) && bytesToHex(read.data) === (fields.data ?? '') && (read.to === null ? fields.to === undefined : toChecksumAddress(read.to).toLowerCase() === fields.to?.toLowerCase()) &&
    read.maxFeePerGas === BigInt((fields.type === 0 ? fields.gasPrice : fields.maxFeePerGas) ?? 0) && (fields.type === 0 || read.maxPriorityFeePerGas === BigInt(fields.maxPriorityFeePerGas ?? 0))
  if (!same) problems.push(`${row.source}: the reader sees other fields than the row`)
  const signature = signEthPayload('eth-transaction', payload, hexToBytes(row.privateKey))
  const parsed = parseTransaction(`0x${row.signedTransaction}`)
  if (signature === null || bytesToHex(signature.subarray(0, 32)) !== (parsed.r ?? '').slice(2).padStart(64, '0') || bytesToHex(signature.subarray(32, 64)) !== (parsed.s ?? '').slice(2).padStart(64, '0')) problems.push(`${row.source}: signature`)
  return problems
}

/** Every disagreement between the wallet's payload layer and the table, one message each. */
export function walletMismatches (rows: EthVectorTable): string[] {
  const problems: string[] = []
  for (const row of rows.addresses) {
    if (parseAddress(row.address) === null) problems.push(`${row.source}: ${row.address} is refused`)
    const checksum = toChecksumAddress(hexToBytes(row.address.slice(2).toLowerCase()))
    if (checksum !== row.address) problems.push(`${row.address}: the checksum of its digits is ${checksum}`)
  }
  for (const row of rows.messages) {
    const key = keyOf(row)
    const message = hexToBytes(row.messageHex)
    if (addressOfKey(key) !== row.address) problems.push(`${row.source}: the key is ${addressOfKey(key)}`)
    if (row.digest !== undefined && bytesToHex(personalMessageDigest(message)) !== row.digest) problems.push(`${row.source}: digest`)
    const signature = ethereumSignature(signEthPayload('eth-personal-message', ethPayload('eth-personal-message', message), key))
    if (signature !== row.signature) problems.push(`${row.source}: signature ${signature}`)
  }
  for (const row of rows.typedData) {
    const payload = ethPayload('eth-typed-data', new TextEncoder().encode(JSON.stringify(row.typedData)))
    const key = hexToBytes(row.privateKey)
    const digest = ethDigest('eth-typed-data', payload)
    if (digest === null || bytesToHex(digest) !== row.digest) problems.push(`${row.source}: digest ${digest === null ? 'refused' : bytesToHex(digest)}`)
    const signature = ethereumSignature(signEthPayload('eth-typed-data', payload, key))
    if (signature !== row.signature) problems.push(`${row.source}: signature ${signature}`)
    if (addressOfKey(key) !== row.address) problems.push(`${row.source}: address`)
  }
  for (const row of rows.transactions) problems.push(...transactionProblems(row))
  for (const row of rows.lists) {
    const address = addressOfKey(keyOf(row))
    if (address !== row.address) problems.push(`${row.source} ${row.path}: ${address}`)
  }
  return problems
}
