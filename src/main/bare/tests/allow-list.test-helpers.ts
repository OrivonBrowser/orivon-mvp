// Keys for the allow-list tests: real libp2p keys made from a seed, in the two spellings a list may use.
import { createHash } from 'node:crypto'
import { base36 } from 'multiformats/bases/base36'
import { base58btc } from 'multiformats/bases/base58'
import { CID } from 'multiformats/cid'
import * as Digest from 'multiformats/hashes/digest'

const SHA2_256 = 0x12
const LIBP2P_KEY = 0x72

function multihashOf (seed: string): ReturnType<typeof Digest.create> {
  return Digest.create(SHA2_256, createHash('sha256').update(seed).digest())
}

/** The key as an origin's label spells it: a CIDv1 libp2p-key in base36 (`k2k4...`). */
export function keyOf (seed: string): string {
  return CID.createV1(LIBP2P_KEY, multihashOf(seed)).toString(base36)
}

/** The same key as a bare base58 peer ID (`Qm...`), a spelling a list may use. */
export function peerIdOf (seed: string): string {
  return base58btc.baseEncode(multihashOf(seed).bytes)
}

export function originOf (key: string): string {
  return `https://${key}.ipns.orivon`
}

/** A list file's body with the format and a recent `issued`, over `keys`. */
export function listOf (keys: readonly unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { format: 'orivon-bare-allowlist/1', issued: '2026-12-20', keys, ...extra }
}
