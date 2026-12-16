// A Swarm reference is the 32-byte address of a root chunk. Written as 64 hex
// characters it cannot be one host label (63 at most), so its canonical
// spelling is a CIDv1 of codec swarm-manifest (0xfa) over keccak-256, which is
// also what an ENS contenthash holds.

import { CID } from 'multiformats/cid'
import * as Digest from 'multiformats/hashes/digest'
import { bytesToHex, hexToBytes } from 'viem'
import type { ContentPointer } from '../../../protocols/resolution/records.js'

const SWARM_MANIFEST = 0xfa
const KECCAK_256 = 0x1b
const HEX_64 = /^[0-9a-fA-F]{64}$/
const HEX_128 = /^[0-9a-fA-F]{128}$/

/** An encrypted reference (reference and decryption key), which this build does not read. */
export function isEncryptedReference (text: string): boolean {
  return HEX_128.test(text)
}

/** The CID of a reference given as lowercase hex: 61 characters in base32. */
export function referenceCid (reference: string): string {
  return CID.createV1(SWARM_MANIFEST, Digest.create(KECCAK_256, hexToBytes(`0x${reference}`))).toString()
}

/** The record type whose pointers name Swarm content, and the form of the identity of its content. */
const TYPE = 'bzz'
const CID_FORM = 'cid:'

/** The pointer for the content `cid` (a reference's CID) names, as its record type spells it. */
export const swarmContentPointer = (cid: string): ContentPointer => ({ kind: 'content', type: TYPE, identity: `${CID_FORM}${cid}` })

/** The CID a pointer names as Swarm content, or undefined for any other pointer. */
export function swarmCidOf (pointer: ContentPointer): string | undefined {
  return pointer.kind === 'content' && pointer.type === TYPE && pointer.identity.startsWith(CID_FORM) ? pointer.identity.slice(CID_FORM.length) : undefined
}

/** The reference a CID names, as lowercase hex, when it is a keccak-256 CID of any codec. */
export function referenceOfCid (cid: CID): string | undefined {
  if (cid.multihash.code !== KECCAK_256 || cid.multihash.digest.length !== 32) return undefined
  return bytesToHex(cid.multihash.digest).slice(2)
}

/** A reference written as 64 hex characters in any case, or as a CID: lowercase hex, or undefined. */
export function parseReference (text: string): string | undefined {
  if (HEX_64.test(text)) return text.toLowerCase()
  try {
    return referenceOfCid(CID.parse(text))
  } catch {
    return undefined
  }
}
