// BIP-32 derivation from a seed. No node outlives a call, and no chain code or extended key leaves it.
import { HDKey } from '@scure/bip32'
import { HARDENED, parsePath } from '../../../wallet/key-list.js'

/**
 * The node at `path`. The library's own `derive(path)` is not used: it accepts spellings the grammar refuses (`044'`)
 * and leaves every node on the way, the account node included, holding its private key. Each parent is wiped once its
 * child exists.
 */
function walk (seed: Uint8Array, path: string): HDKey | null {
  const segments = parsePath(path)
  if (segments === null) return null
  let node = HDKey.fromMasterSeed(seed)
  try {
    for (const { index, hardened } of segments) {
      const child = node.deriveChild(hardened ? index + HARDENED : index)
      node.wipePrivateData()
      node = child
    }
  } catch (error) {
    node.wipePrivateData()
    throw error
  }
  return node
}

/**
 * The private key at `path`, 32 bytes the caller zeroes, or null when `path` is not a path of the grammar. Throws for a
 * seed that is not 16 to 64 bytes.
 */
export function derivePrivateKey (seed: Uint8Array, path: string): Uint8Array | null {
  const node = walk(seed, path)
  if (node === null) return null
  // privateKey is the node's own buffer, which wipePrivateData zeroes: copy first.
  const key = Uint8Array.from(node.privateKey ?? [])
  node.wipePrivateData()
  return key
}

/** The compressed public key at `path` (33 bytes), or null when `path` is not a path of the grammar. */
export function derivePublicKey (seed: Uint8Array, path: string): Uint8Array | null {
  const node = walk(seed, path)
  if (node === null) return null
  const key = Uint8Array.from(node.publicKey ?? [])
  node.wipePrivateData()
  return key
}
