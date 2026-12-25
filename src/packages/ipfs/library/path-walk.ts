// The walk of a path below a verified root, one name at a time, and what stands at its end. A sharded folder is looked up here and never by the exporter's own walk, which builds a hash
// table from the fan-out the shard states and the names it lists: the publisher of the content chooses both, and some choices make that table grow without end. Here a name's own hash says
// which link to follow, the fan-out is one a real folder uses, and the walk ends where the hash has no more bits. The hash and the link names are those of a UnixFS sharded folder.

import * as dagPb from '@ipld/dag-pb'
import { murmur3128 } from '@multiformats/murmur3'
import { UnixFS } from 'ipfs-unixfs'
import { exporter } from 'ipfs-unixfs-exporter'
import type { UnixFSEntry } from 'ipfs-unixfs-exporter'
import type { CID } from 'multiformats/cid'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import type { blockstoreFor } from './blockstore.js'
import { DAG_PB } from './verify-block.js'

type Store = ReturnType<typeof blockstoreFor>

/** The fan-outs a sharded folder may state: the powers of two writers use, 256 nearly always. */
const MIN_FANOUT = 8
const MAX_FANOUT = 1024
/** The bits of a name's hash a sharded folder is indexed by: the first half of its 128. */
const HASH_BITS = 64

/** The code a path the content does not hold is told by. */
const notFound = (name: string): Error => Object.assign(new Error(`no link "${name}" was found`), { code: 'ERR_NOT_FOUND' })

async function nodeOf (store: Store, cid: CID, signal: AbortSignal): Promise<{ links: dagPb.PBLink[], unixfs: UnixFS }> {
  signal.throwIfAborted()
  for await (const block of store.get(cid)) {
    const node = dagPb.decode(block)
    if (node.Data === undefined) break
    return { links: node.Links, unixfs: UnixFS.unmarshal(node.Data) }
  }
  throw new Error(`block ${cid.toString()} is not a UnixFS node`)
}

async function shardChild (store: Store, links: readonly dagPb.PBLink[], fanout: bigint, name: string, signal: AbortSignal): Promise<CID> {
  const size = Number(fanout)
  if (size < MIN_FANOUT || size > MAX_FANOUT || !Number.isInteger(Math.log2(size))) throw new ResolutionError('unsupported', `a sharded folder states a fan-out of ${String(fanout)}`)
  const bits = Math.log2(size)
  const width = (size - 1).toString(16).length
  const digest = (await murmur3128.encode(new TextEncoder().encode(name))).slice(0, HASH_BITS / 8)
  const hash = digest.reduce((value, byte) => (value << 8n) | BigInt(byte), 0n)
  let level = links
  for (let used = bits; used <= HASH_BITS; used += bits) {
    const found = level.find((link) => link.Name?.slice(width) === name)
    if (found !== undefined) return found.Hash
    const prefix = Number((hash >> BigInt(HASH_BITS - used)) & BigInt(size - 1)).toString(16).toUpperCase().padStart(width, '0')
    const shard = level.find((link) => link.Name === prefix)
    if (shard === undefined) break
    const next = await nodeOf(store, shard.Hash, signal)
    if (next.unixfs.type !== 'hamt-sharded-directory') break
    level = next.links
  }
  throw notFound(name)
}

/** What the path `segments` under `root` holds. Throws with `ERR_NOT_FOUND` for a path the content does not have. */
export async function entryAt (root: CID, segments: readonly string[], store: Store, signal: AbortSignal): Promise<UnixFSEntry> {
  const names = segments.join('/').split('/').filter((name) => name !== '')
  let cid = root
  for (let at = 0; at < names.length; at++) {
    const name = names[at] as string
    if (cid.code !== DAG_PB) throw notFound(name)
    const { links, unixfs } = await nodeOf(store, cid, signal)
    if (unixfs.type === 'directory') {
      const link = links.find((each) => each.Name === name)
      if (link === undefined) throw notFound(name)
      cid = link.Hash
    } else if (unixfs.type === 'hamt-sharded-directory') {
      cid = await shardChild(store, links, unixfs.fanout ?? 0n, name, signal)
    } else {
      // One more name after a file answers the file, as the exporter's walk does.
      if (at < names.length - 1) throw notFound(name)
    }
  }
  return await exporter(cid.toString(), store, { signal })
}
