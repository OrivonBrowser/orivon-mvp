import { CID } from 'multiformats/cid'
import { create } from 'multiformats/hashes/digest'

const BLAKE2B_256 = 0xb220
const RAW = 0x55

/**
 * A CID whose hash function Orivon does not read. An IPFS source refuses it before it asks anyone for a byte, so the row fails when the
 * site is mounted, not when a file is read, and the walk goes on to the next source.
 */
export function unreadableCid (): string {
  return CID.createV1(RAW, create(BLAKE2B_256, new Uint8Array(32).fill(7))).toString()
}
