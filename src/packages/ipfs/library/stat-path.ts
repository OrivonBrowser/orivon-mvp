// Whether a path under a verified root is a file or a folder, and how large, read from the node the path ends at and nothing
// deeper: a file is told by its own node, a folder by its root block and the sizes its links state (what Kubo's `files stat`
// calls the cumulative size), so no file is read and no folder is walked. A folder is a folder here whether or not it holds an
// `index.html`: that is a rule of serving a page (`unixfs.ts`), not of what a path is. The path is resolved by the same
// `entryAt` a read uses, over the same verifying blockstore.

import type { CID } from 'multiformats/cid'
import { pathSegments } from '../../../protocols/resolution/path-segments.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import type { EntryStat } from '../../../protocols/resolution/folder.js'
import type { Refusal } from '../../../protocols/resolution/providers.js'
import { blockstoreFor } from './blockstore.js'
import type { BlockReader } from './blockstore.js'
import { entryAt } from './path-walk.js'
import { failureOf } from './unixfs.js'

/** The most a size answers: the largest integer a reply can carry, for a link that states more. */
const MAX_SIZE = BigInt(Number.MAX_SAFE_INTEGER)
const capped = (size: bigint): number => Number(size > MAX_SIZE ? MAX_SIZE : size)

/** What the path `pathname` of the content under `root` is. Throws a ResolutionError; `not-found` for a path that is not in the content. */
export async function statPath (source: BlockReader, root: CID, pathname: string, signal: AbortSignal, onRefusal: (refusal: Refusal) => void): Promise<EntryStat> {
  const segments = pathSegments(pathname)
  if (segments === undefined) throw new ResolutionError('not-found', `${pathname} is not a path this content can hold`)
  const verified = blockstoreFor(source, { blocks: 0, bytes: 0 }, signal, onRefusal)
  // A folder's own block is not part of what the exporter hands back, so its length is noted as the block is read.
  const lengths = new Map<string, number>()
  const store: typeof verified = {
    async * get (cid) {
      for await (const block of verified.get(cid)) {
        lengths.set(cid.toString(), block.length)
        yield block
      }
    }
  }
  let entry
  try {
    entry = await entryAt(root, segments, store, signal)
  } catch (error) {
    throw failureOf(error, pathname)
  }
  if (entry.type === 'directory') {
    const own = lengths.get(entry.cid.toString())
    if (own === undefined) throw new ResolutionError('unsupported', `${pathname}: the folder's own block was not read`)
    let size = BigInt(own)
    for (const link of entry.node.Links) size += BigInt(link.Tsize ?? 0)
    return { kind: 'directory', size: capped(size) }
  }
  if (entry.type === 'file' || entry.type === 'raw' || entry.type === 'identity') return { kind: 'file', size: capped(entry.size) }
  throw new ResolutionError('not-found', `${pathname} is neither a file nor a folder`)
}
