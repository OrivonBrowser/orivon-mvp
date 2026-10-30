// Bitcoin addresses and output scripts, read and written without ever throwing: a script that is not one of the
// shapes below is 'other', and an address that does not decode is null.
import { base58check, bech32, bech32m } from '@scure/base'
import { ripemd160 } from '@noble/hashes/ripemd160.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { utils } from '@scure/btc-signer'

export type BtcNetwork = 'mainnet' | 'testnet' | 'regtest'
export type ScriptKind = 'p2wpkh' | 'p2wsh' | 'p2tr' | 'p2pkh' | 'p2sh' | 'op-return' | 'other'

const HRP: Readonly<Record<BtcNetwork, string>> = { mainnet: 'bc', testnet: 'tb', regtest: 'bcrt' }
const BASE58_VERSIONS: Readonly<Record<BtcNetwork, { readonly pkh: number, readonly sh: number }>> = {
  mainnet: { pkh: 0x00, sh: 0x05 },
  testnet: { pkh: 0x6f, sh: 0xc4 },
  regtest: { pkh: 0x6f, sh: 0xc4 }
}
const OP_0 = 0x00
const OP_1 = 0x51
const OP_RETURN = 0x6a
const MAX_ADDRESS_LENGTH = 90
const check58 = base58check(sha256)

export const hash160 = (bytes: Uint8Array): Uint8Array => ripemd160(sha256(bytes))

export function concat (...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) { out.set(part, at); at += part.length }
  return out
}

export function scriptKind (script: Uint8Array): ScriptKind {
  const n = script.length
  if (n === 22 && script[0] === OP_0 && script[1] === 0x14) return 'p2wpkh'
  if (n === 34 && script[0] === OP_0 && script[1] === 0x20) return 'p2wsh'
  if (n === 34 && script[0] === OP_1 && script[1] === 0x20) return 'p2tr'
  if (n === 25 && script[0] === 0x76 && script[1] === 0xa9 && script[2] === 0x14 && script[23] === 0x88 && script[24] === 0xac) return 'p2pkh'
  if (n === 23 && script[0] === 0xa9 && script[1] === 0x14 && script[22] === 0x87) return 'p2sh'
  if (n >= 1 && script[0] === OP_RETURN) return 'op-return'
  return 'other'
}

/** The smallest value Bitcoin Core relays in an output of this shape at its default dust rate. */
export function dustLimit (script: Uint8Array): number {
  switch (scriptKind(script)) {
    case 'p2wpkh': return 294
    case 'p2wsh': case 'p2tr': return 330
    case 'p2sh': return 540
    case 'op-return': return 0
    default: return 546
  }
}

function varintSize (n: number): number {
  return n < 0xfd ? 1 : n <= 0xffff ? 3 : 5
}

/** Virtual bytes of an output: its value, the script's length prefix and the script. */
export function outputVBytes (script: Uint8Array): number {
  return 8 + varintSize(script.length) + script.length
}

/** Virtual bytes of an input spending this shape of output, estimated for a single signature. */
export function inputVBytes (kind: ScriptKind): number {
  switch (kind) {
    case 'p2wpkh': return 68
    case 'p2tr': return 58
    case 'p2sh': return 91
    default: return 148
  }
}

export function networkOfHrp (hrp: string): BtcNetwork | null {
  for (const network of Object.keys(HRP) as BtcNetwork[]) if (HRP[network] === hrp) return network
  return null
}

export interface DecodedAddress {
  readonly network: BtcNetwork
  readonly script: Uint8Array
  /** Base58 versions are shared by testnet and regtest, so such an address is reported as testnet. */
  readonly legacy: boolean
}

function decodeSegwit (address: string): DecodedAddress | null {
  if (address !== address.toLowerCase() && address !== address.toUpperCase()) return null
  const text = address.toLowerCase()
  for (const [codec, version] of [[bech32, 0], [bech32m, 1]] as const) {
    const decoded = codec.decodeUnsafe(text, MAX_ADDRESS_LENGTH)
    if (decoded === undefined) continue
    const network = networkOfHrp(decoded.prefix)
    const [first, ...words] = decoded.words
    if (network === null || first !== version) return null
    let program: Uint8Array
    try {
      program = codec.fromWords(words)
    } catch {
      return null
    }
    if (version === 0 && program.length !== 20 && program.length !== 32) return null
    if (version === 1 && program.length !== 32) return null
    return { network, script: concat(Uint8Array.of(version === 0 ? OP_0 : OP_1, program.length), program), legacy: false }
  }
  return null
}

function decodeBase58 (address: string): DecodedAddress | null {
  let raw: Uint8Array
  try {
    raw = check58.decode(address)
  } catch {
    return null
  }
  if (raw.length !== 21) return null
  const hash = raw.subarray(1)
  for (const network of ['mainnet', 'testnet'] as const) {
    const versions = BASE58_VERSIONS[network]
    if (raw[0] === versions.pkh) return { network, legacy: true, script: concat(Uint8Array.of(0x76, 0xa9, 0x14), hash, Uint8Array.of(0x88, 0xac)) }
    if (raw[0] === versions.sh) return { network, legacy: true, script: concat(Uint8Array.of(0xa9, 0x14), hash, Uint8Array.of(0x87)) }
  }
  return null
}

/** The script and network of an address, or null when it is not a segwit v0, taproot, P2PKH or P2SH address. */
export function decodeAddress (address: unknown): DecodedAddress | null {
  if (typeof address !== 'string' || address.length === 0 || address.length > MAX_ADDRESS_LENGTH) return null
  return decodeSegwit(address) ?? decodeBase58(address)
}

/** The address of an output script on `network`, or null for a shape with no address. */
export function encodeAddress (script: Uint8Array, network: BtcNetwork): string | null {
  switch (scriptKind(script)) {
    case 'p2wpkh': case 'p2wsh':
      return bech32.encode(HRP[network], [0, ...bech32.toWords(script.subarray(2))])
    case 'p2tr':
      return bech32m.encode(HRP[network], [1, ...bech32m.toWords(script.subarray(2))])
    case 'p2pkh':
      return check58.encode(concat(Uint8Array.of(BASE58_VERSIONS[network].pkh), script.subarray(3, 23)))
    case 'p2sh':
      return check58.encode(concat(Uint8Array.of(BASE58_VERSIONS[network].sh), script.subarray(2, 22)))
    default:
      return null
  }
}

/** Whether an address of `found` may be paid from a wallet on `wallet`: the same network, or a base58 address of the other test network. */
export function networkAccepts (wallet: BtcNetwork, found: DecodedAddress): boolean {
  if (found.network === wallet) return true
  return found.legacy && wallet !== 'mainnet' && found.network !== 'mainnet'
}

/** The 32-byte x-only form of a 32-byte x-only or 33-byte compressed key, or null for another length. */
export function xOnlyOf (publicKey: Uint8Array): Uint8Array | null {
  if (publicKey.length === 32) return publicKey
  return publicKey.length === 33 ? publicKey.subarray(1) : null
}

/**
 * The output script a key pays to: P2WPKH for a 33-byte compressed key, and for a taproot key the BIP-341 tweak of its
 * x-only form by `merkleRoot` (none for BIP-86). Null when the key does not fit the shape or is not on the curve.
 */
export function scriptOfKey (publicKey: Uint8Array, kind: 'p2wpkh' | 'p2tr', merkleRoot: Uint8Array = new Uint8Array()): Uint8Array | null {
  if (kind === 'p2wpkh') {
    return publicKey.length === 33 && (publicKey[0] === 2 || publicKey[0] === 3) ? concat(Uint8Array.of(OP_0, 0x14), hash160(publicKey)) : null
  }
  const internal = xOnlyOf(publicKey)
  if (internal === null) return null
  try {
    return concat(Uint8Array.of(OP_1, 0x20), utils.taprootTweakPubkey(internal, merkleRoot)[0])
  } catch {
    return null
  }
}
