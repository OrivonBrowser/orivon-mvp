import { secp256k1 } from '@noble/curves/secp256k1'
import { sha256 } from '@noble/hashes/sha2.js'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js'
import { createBase58check } from '@scure/base'
import { wordlist as english } from '@scure/bip39/wordlists/english'
import { wordlist as japanese } from '@scure/bip39/wordlists/japanese'
import { parsePath } from '../../../../wallet/key-list.js'
import { derivePrivateKey, derivePublicKey } from '../hd.js'
import { canonicalPhrase, mnemonicFromEntropy, seedFromPhrase } from '../mnemonic.js'
import { compressedPublicKey, signEcdsa, signSchnorr, xOnlyPublicKey } from '../secp256k1.js'

export interface PhraseRow { source: string, wordlist: string, entropy: string, phrase: string, passphrase: string, seed: string, rootExtendedPrivate: string }
export interface DerivationRow {
  source: string
  seed?: string
  phrase?: string
  passphrase?: string
  path: string
  extendedPrivate?: string
  extendedPublic?: string
  privateKey?: string
  privateKeyWif?: string
  publicKey?: string
  xOnlyPublicKey?: string
  address?: string
}
export interface SchnorrRow { source: string, secretKey: string, publicKey: string, auxRand: string, message: string, signature: string }
export interface EcdsaRow { source: string, privateKey: string, message: string, nonce: string, signature: string }
export interface VectorTable { phrases: PhraseRow[], derivations: DerivationRow[], schnorr: SchnorrRow[], ecdsa: EcdsaRow[] }

const base58check = createBase58check(sha256)
const WORDLISTS: Record<string, readonly string[]> = { english, japanese }

/** EIP-55 mixed-case address of an uncompressed key, from Keccak-256 as noble gives it. */
function ethereumAddress (publicKey: Uint8Array): string {
  const lower = bytesToHex(keccak_256(secp256k1.ProjectivePoint.fromHex(publicKey).toRawBytes(false).subarray(1))).slice(-40)
  const hash = bytesToHex(keccak_256(utf8ToBytes(lower)))
  return `0x${[...lower].map((digit, at) => (parseInt(hash[at] ?? '0', 16) >= 8 ? digit.toUpperCase() : digit)).join('')}`
}

function phraseMismatches (row: PhraseRow): string[] {
  const wordlist = WORDLISTS[row.wordlist]
  if (wordlist === undefined) return [`${row.source}: unknown word list ${row.wordlist}`]
  const problems: string[] = []
  const canonical = canonicalPhrase(row.phrase, wordlist)
  if (canonical === null) return [`${row.source}: the published phrase is refused`]
  if (mnemonicFromEntropy(hexToBytes(row.entropy), wordlist) !== canonical) problems.push(`${row.source}: entropy does not give the phrase`)
  const restored = seedFromPhrase(row.phrase, row.passphrase, wordlist)
  if (restored === null) return [...problems, `${row.source}: the phrase does not seed`]
  if (restored.phrase !== canonical) problems.push(`${row.source}: the phrase kept for sealing is not the canonical one`)
  if (bytesToHex(restored.seed) !== row.seed) problems.push(`${row.source}: seed differs`)
  const root = base58check.decode(row.rootExtendedPrivate)
  const key = derivePrivateKey(restored.seed, 'm')
  if (key === null || bytesToHex(key) !== bytesToHex(root.subarray(46, 78))) problems.push(`${row.source}: master key differs`)
  return problems
}

function derivationMismatches (row: DerivationRow): string[] {
  const seed = row.seed !== undefined ? hexToBytes(row.seed) : seedFromPhrase(row.phrase ?? '', row.passphrase ?? '')?.seed
  if (seed === undefined) return [`${row.source}: no seed`]
  const privateKey = derivePrivateKey(seed, row.path)
  const publicKey = derivePublicKey(seed, row.path)
  if (privateKey === null || publicKey === null) return [`${row.source}: path ${row.path} is refused`]
  const problems: string[] = []
  const same = (field: string, expected: string | undefined, got: string): void => {
    if (expected !== undefined && expected !== got) problems.push(`${row.source}: ${field} expected ${expected}, got ${got}`)
  }
  if (bytesToHex(compressedPublicKey(privateKey)) !== bytesToHex(publicKey)) problems.push(`${row.source}: public key is not the private key's`)
  const depth = parsePath(row.path)?.length
  for (const [field, extended, part] of [['extendedPrivate', row.extendedPrivate, privateKey], ['extendedPublic', row.extendedPublic, publicKey]] as const) {
    if (extended === undefined) continue
    const payload = base58check.decode(extended)
    if (payload[4] !== depth) problems.push(`${row.source}: ${field} is at depth ${String(payload[4])}, not ${String(depth)}`)
    same(field, bytesToHex(payload.subarray(payload.length - part.length)), bytesToHex(part))
  }
  same('privateKey', row.privateKey, bytesToHex(privateKey))
  same('publicKey', row.publicKey, bytesToHex(publicKey))
  same('xOnlyPublicKey', row.xOnlyPublicKey, bytesToHex(publicKey.subarray(1)))
  if (row.privateKeyWif !== undefined) same('privateKeyWif', bytesToHex(base58check.decode(row.privateKeyWif)), `80${bytesToHex(privateKey)}01`)
  if (row.address !== undefined) same('address', row.address, ethereumAddress(publicKey))
  return problems
}

function schnorrMismatches (row: SchnorrRow): string[] {
  const secret = hexToBytes(row.secretKey)
  const problems: string[] = []
  if (bytesToHex(xOnlyPublicKey(secret)) !== row.publicKey) problems.push(`${row.source}: x-only public key differs`)
  if (bytesToHex(signSchnorr(hexToBytes(row.message), secret, hexToBytes(row.auxRand))) !== row.signature) problems.push(`${row.source}: signature differs`)
  return problems
}

function ecdsaMismatches (row: EcdsaRow): string[] {
  const secret = hexToBytes(row.privateKey)
  const digest = sha256(utf8ToBytes(row.message))
  const { compact, recovery } = signEcdsa(digest, secret)
  const problems: string[] = []
  if (bytesToHex(compact) !== row.signature) problems.push(`${row.source} (${row.message.slice(0, 24)}): signature differs`)
  const recovered = secp256k1.Signature.fromCompact(compact).addRecoveryBit(recovery).recoverPublicKey(digest).toRawBytes(true)
  if (bytesToHex(recovered) !== bytesToHex(compressedPublicKey(secret))) problems.push(`${row.source} (${row.message.slice(0, 24)}): the recovery id does not recover the key`)
  return problems
}

const guarded = <Row extends { source: string }>(rows: readonly Row[], check: (row: Row) => string[]): string[] => rows.flatMap((row) => {
  try { return check(row) } catch (error) { return [`${row.source}: ${error instanceof Error ? error.message : String(error)}`] }
})

/** Every place the key layer disagrees with a row of `table`; empty when it reproduces all of them. */
export function walletMismatches (table: VectorTable): string[] {
  return [
    ...guarded(table.phrases, phraseMismatches),
    ...guarded(table.derivations, derivationMismatches),
    ...guarded(table.schnorr, schnorrMismatches),
    ...guarded(table.ecdsa, ecdsaMismatches)
  ]
}
