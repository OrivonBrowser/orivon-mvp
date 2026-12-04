// The contenthash a name's resolver stores for an address the person's browser published (ENSIP-7, EIP-1577): a varint
// protocol code, then a binary CIDv1. The three forms are written exactly as `decodeContenthash` reads them, so a value
// that was written reads back as the address it was written from.

import { varint } from 'multiformats'
import { CID } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import { base58btc } from 'multiformats/bases/base58'
import * as Digest from 'multiformats/hashes/digest'
import { bytesToHex, hexToBytes } from 'viem'
import { IPFS_NS, IPNS_NS, KECCAK_256, LIBP2P_KEY, SWARM_MANIFEST, SWARM_NS, decodeContenthash } from '../resolution/contenthash.js'

const DAG_PB = 0x70
const RAW = 0x55
const MAX_MULTIHASH_BYTES = 66
const IPFS_ADDRESS = /^ipfs:\/\/([A-Za-z0-9]{1,200})$/
const IPNS_ADDRESS = /^ipns:\/\/([A-Za-z0-9]{1,200})$/
const SWARM_ADDRESS = /^bzz:\/\/([0-9a-fA-F]{64})$/

export type EncodedContenthash =
  | { readonly ok: true, readonly bytes: Uint8Array, readonly address: string }
  | { readonly ok: false }

const REFUSED: EncodedContenthash = { ok: false }

function prefixed (protocol: number, value: Uint8Array): Uint8Array {
  const code = varint.encodeTo(protocol, new Uint8Array(varint.encodingLength(protocol)))
  const out = new Uint8Array(code.length + value.length)
  out.set(code)
  out.set(value, code.length)
  return out
}

function parse (text: string): CID | undefined {
  try {
    return CID.parse(text)
  } catch {
    return undefined
  }
}

/** A key written as a CIDv1 libp2p-key (`k51...`), or as the base58 multihash of its peer id (`12D3...`, `Qm...`). */
function keyCid (text: string): CID | undefined {
  if (/^[kK]/.test(text)) {
    const cid = parse(text.toLowerCase())
    return cid !== undefined && cid.version === 1 && cid.code === LIBP2P_KEY && cid.multihash.bytes.length <= MAX_MULTIHASH_BYTES ? cid : undefined
  }
  try {
    const digest = Digest.decode(base58btc.baseDecode(text))
    return digest.bytes.length <= MAX_MULTIHASH_BYTES ? CID.createV1(LIBP2P_KEY, digest) : undefined
  } catch {
    return undefined
  }
}

/**
 * The contenthash of `address`: `ipfs://<content id>` (a folder or a file, not a key), `ipns://<key>` (not a DNS name) or `bzz://<64 hex>`,
 * with no path, query or fragment. `address` in the answer is the one spelling of it that `decodeContenthash` reads back.
 */
export function encodeContenthash (address: string): EncodedContenthash {
  const ipfs = IPFS_ADDRESS.exec(address)
  if (ipfs !== null) {
    const cid = parse(ipfs[1] as string)
    if (cid === undefined || (cid.code !== DAG_PB && cid.code !== RAW) || cid.multihash.bytes.length > MAX_MULTIHASH_BYTES) return REFUSED
    const v1 = cid.toV1()
    return { ok: true, bytes: prefixed(IPFS_NS, v1.bytes), address: `ipfs://${v1.toString()}` }
  }
  const ipns = IPNS_ADDRESS.exec(address)
  if (ipns !== null) {
    const cid = keyCid(ipns[1] as string)
    return cid === undefined ? REFUSED : { ok: true, bytes: prefixed(IPNS_NS, cid.bytes), address: `ipns://${cid.toString(base36)}` }
  }
  const swarm = SWARM_ADDRESS.exec(address)
  if (swarm !== null) {
    const reference = (swarm[1] as string).toLowerCase()
    const cid = CID.createV1(SWARM_MANIFEST, Digest.create(KECCAK_256, hexToBytes(`0x${reference}`)))
    return { ok: true, bytes: prefixed(SWARM_NS, cid.bytes), address: `bzz://${reference}` }
  }
  return REFUSED
}

/** The address a stored contenthash names, spelled as `encodeContenthash` spells it; null for no record and for a kind the browser does not write. */
export function contenthashAddress (bytes: Uint8Array): string | null {
  const pointer = decodeContenthash(bytes)
  switch (pointer?.kind) {
    case 'ipfs': return `ipfs://${pointer.cid}`
    case 'ipns-key': return `ipns://${pointer.key}`
    case 'swarm': {
      const cid = parse(pointer.cid)
      return cid === undefined ? null : `bzz://${bytesToHex(cid.multihash.digest).slice(2)}`
    }
    default: return null
  }
}
