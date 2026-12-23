// Spells an ENS contenthash as the address a person can read, and hashes a name to the node a resolver call carries. A contenthash is
// a multicodec namespace (ENSIP-7, EIP-1577) and a CIDv1: ipfs-ns holds any CID, ipns-ns a libp2p-key, swarm-ns a swarm-manifest
// whose multihash is keccak-256. The reading is strict about the shape and says nothing for a value that is not one of the three, so
// the sheet never names an address the bytes do not hold. It imports noble alone, because the decoder that reaches it is loaded by
// the main process.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, concatBytes, utf8ToBytes } from '@noble/hashes/utils.js'

const IPFS_NS = 0xe3
const SWARM_NS = 0xe4
const IPNS_NS = 0xe5
const LIBP2P_KEY = 0x72
const SWARM_MANIFEST = 0xfa
const KECCAK_256 = 0x1b
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'
const MAX_DIGEST = 64

/** RFC 4648 base32 in lower case without padding: the digits of a CIDv1 written with the multibase prefix `b`. */
export function base32Lower (bytes: Uint8Array): string {
  let out = ''
  let bits = 0
  let held = 0
  for (const byte of bytes) {
    held = ((held << 8) | byte) & 0xfff
    bits += 8
    while (bits >= 5) {
      out += BASE32[(held >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  return bits === 0 ? out : out + BASE32[(held << (5 - bits)) & 31]
}

/** The digits of `bytes` as one base-36 number, in lower case: a CIDv1 written with the multibase prefix `k`. A CIDv1 never starts with a zero byte, so no digit is owed for one. */
export function base36 (bytes: Uint8Array): string {
  return bytes.length === 0 ? '' : BigInt(`0x${bytesToHex(bytes)}`).toString(36)
}

function varint (bytes: Uint8Array, at: number): { readonly value: number, readonly next: number } | null {
  let value = 0
  for (let index = 0; index < 5; index++) {
    const byte = bytes[at + index]
    if (byte === undefined) return null
    value += (byte & 0x7f) * 2 ** (7 * index)
    if ((byte & 0x80) === 0) return { value, next: at + index + 1 }
  }
  return null
}

interface Cid { readonly version: number, readonly codec: number, readonly hashCode: number, readonly digest: number }

/** The parts of a CIDv1 that fills `bytes` from `at` to the end, or null when its multihash does not fit what is left exactly. */
function readCid (bytes: Uint8Array, at: number): Cid | null {
  const version = varint(bytes, at)
  const codec = version === null ? null : varint(bytes, version.next)
  const hashCode = codec === null ? null : varint(bytes, codec.next)
  const length = hashCode === null ? null : varint(bytes, hashCode.next)
  if (version === null || codec === null || hashCode === null || length === null || version.value !== 1) return null
  if (length.value === 0 || length.value > MAX_DIGEST || bytes.length - length.next !== length.value) return null
  return { version: version.value, codec: codec.value, hashCode: hashCode.value, digest: length.value }
}

/** `bytes` as `ipfs://`, `ipns://` or `bzz://` and an address, or null when it is none of the three or does not hold one whole. */
export function spellContenthash (bytes: Uint8Array): string | null {
  const space = varint(bytes, 0)
  if (space === null) return null
  const cid = readCid(bytes, space.next)
  if (cid === null) return null
  const body = bytes.subarray(space.next)
  if (space.value === IPFS_NS) return `ipfs://b${base32Lower(body)}`
  if (space.value === IPNS_NS && cid.codec === LIBP2P_KEY) return `ipns://k${base36(body)}`
  if (space.value === SWARM_NS && cid.codec === SWARM_MANIFEST && cid.hashCode === KECCAK_256 && cid.digest === 32) return `bzz://${bytesToHex(body.subarray(body.length - 32))}`
  return null
}

/** The ENS node of a name: the registry's key, and the first argument of every resolver call about it. */
export function nodeOf (name: string): Uint8Array {
  let node: Uint8Array = new Uint8Array(32)
  for (const label of name.split('.').reverse()) node = keccak_256(concatBytes(node, keccak_256(utf8ToBytes(label))))
  return node
}

/** The longest label and name of the DNS wire format, which ENS resolvers read a name in. */
const MAX_LABEL = 63
const MAX_NAME = 255

/**
 * The name in the DNS wire format, each label as its length and its bytes and a zero to end it: null for a name that format cannot hold (a label of
 * none or more than 63 bytes, a name of more than 255) or that has a byte outside the ASCII a `.eth` name is made of. The bytes a resolver that
 * takes the name is called with are compared with these, never read back into a name.
 */
export function dnsNameOf (name: string): Uint8Array | null {
  if (!/^[a-z0-9_.-]+$/.test(name)) return null
  const labels = name.split('.')
  if (labels.some((label) => label.length === 0 || label.length > MAX_LABEL)) return null
  const out = concatBytes(...labels.map((label) => concatBytes(new Uint8Array([label.length]), utf8ToBytes(label))), new Uint8Array(1))
  return out.length > MAX_NAME ? null : out
}

/** Whether `bytes` is a whole name in the DNS wire format and nothing else: labels of 1 to 63 bytes, a zero that ends the name, and no byte after it. */
export function isDnsName (bytes: Uint8Array): boolean {
  if (bytes.length > MAX_NAME) return false
  let at = 0
  for (;;) {
    const length = bytes[at]
    if (length === undefined || length > MAX_LABEL) return false
    if (length === 0) return at === bytes.length - 1 && at > 0
    at += length + 1
  }
}
