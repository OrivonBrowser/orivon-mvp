// A CAR (v1) that holds a whole folder, read into memory and checked block by block, for a folder a page hands in rather than one the node
// keeps. Nothing in it is trusted: every block hashes to its content id, the root is a UnixFS folder or file, every link under the root has its
// block in the CAR and no block is left over, within bounds on how many blocks it holds. It is the one reader of CAR blocks in Orivon; the node's
// import checks the same facts itself, and `car-root.ts` reads the header. `@ipld/car` is not a dependency: the header is read there and the
// blocks here, over `multiformats`, in the few lines the form takes.

import * as dagPb from '@ipld/dag-pb'
import { UnixFS } from 'ipfs-unixfs'
import { CID } from 'multiformats/cid'
import { ResolutionError } from '../resolution/records.js'
import type { BlockReader } from './blockstore.js'
import { carRoot, varint } from './car-root.js'
import { DEFAULT_LIMITS } from './limits.js'
import { DAG_PB, RAW, inlineBlock, verifyBlock } from './verify-block.js'

export interface CarBounds {
  /** The most blocks the CAR may hold, a block sent twice counted each time. */
  readonly maxBlocks: number
  /** The longest block, which a CAR's own size bounds too. */
  readonly maxBlockBytes: number
}

/** A folder whose every block was checked, held in memory until `drop`. */
export interface CarFolder {
  /** The root's content id, as a base32 CIDv1. */
  readonly cid: string
  readonly root: CID
  /** Every block of the folder, by `blockKey`. */
  readonly blocks: ReadonlyMap<string, Uint8Array>
  /** Lets the blocks go: a read after it finds none. */
  readonly drop: () => void
}

export type CarFolderRead =
  | { readonly ok: true, readonly folder: CarFolder }
  | { readonly ok: false, readonly reason: string }

const refuse = (reason: string): CarFolderRead => ({ ok: false, reason })

/** The key a block is held under: a CIDv0 and the CIDv1 of the same node are one block. */
export const blockKey = (cid: CID): string => cid.toV1().toString()

/** The kinds of node a folder served as a site may be rooted in. */
const ROOT_TYPES: ReadonlySet<string> = new Set(['directory', 'hamt-sharded-directory', 'file', 'raw'])

function rootRefusal (root: CID, bytes: Uint8Array): string | undefined {
  if (root.code === RAW) return undefined
  try {
    const { Data } = dagPb.decode(bytes)
    if (Data === undefined) return 'the root is not a UnixFS folder or file'
    return ROOT_TYPES.has(UnixFS.unmarshal(Data).type) ? undefined : 'the root is not a UnixFS folder or file'
  } catch {
    return 'the root is not a UnixFS folder or file'
  }
}

/** Why a block was not taken, in words that name no content id. */
const reasonOf = (error: unknown): string => error instanceof Error ? error.message : 'a block was refused'

/**
 * The folder `car` holds, every block checked, or why not. A CAR with a cut block, a block that does not hash to its content id (or of a
 * kind or size this build does not take), more or fewer than one root, a root that is not a folder or a file, a link whose block is
 * missing or a block no link leads to is refused whole: what is served from it is what the root names and nothing else.
 */
export async function readCarFolder (car: Uint8Array, bounds: CarBounds): Promise<CarFolderRead> {
  const named = carRoot(car)
  if (!named.ok) return refuse(named.reason)
  const header = varint(car, 0)
  if (header === undefined) return refuse('the CAR does not start with a header')
  const limits = { maxBlockBytes: bounds.maxBlockBytes, maxLinksPerNode: DEFAULT_LIMITS.maxLinksPerNode }
  const blocks = new Map<string, Uint8Array>()
  let counted = 0
  let at = header.next + header.value
  while (at < car.length) {
    const frame = varint(car, at)
    if (frame === undefined || frame.value === 0 || frame.next + frame.value > car.length) return refuse('a block of the CAR is cut')
    counted += 1
    if (counted > bounds.maxBlocks) return refuse(`the CAR holds more than ${String(bounds.maxBlocks)} blocks`)
    let decoded: [CID, Uint8Array]
    try {
      decoded = CID.decodeFirst(car.subarray(frame.next, frame.next + frame.value))
    } catch {
      return refuse('a block of the CAR does not start with a content id')
    }
    const [cid, bytes] = decoded
    try {
      await verifyBlock(cid, bytes, limits)
    } catch (error) {
      return refuse(reasonOf(error))
    }
    // A block sent twice hashed to the same content id both times, so it is the same bytes.
    blocks.set(blockKey(cid), bytes)
    at = frame.next + frame.value
  }

  const root = CID.parse(named.cid)
  const rootBytes = blocks.get(blockKey(root))
  if (rootBytes === undefined) return refuse('the CAR has no block for its root')
  const notARoot = rootRefusal(root, rootBytes)
  if (notARoot !== undefined) return refuse(notARoot)

  // Every link under the root, and every block of the CAR, must meet: a block no link leads to is bytes nobody vouched for.
  const sent = new Set(blocks.keys())
  const reached = new Set<string>()
  const pending: Array<{ readonly cid: CID, readonly depth: number }> = [{ cid: root, depth: 0 }]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const key = blockKey(next.cid)
    if (reached.has(key)) continue
    let bytes = blocks.get(key)
    if (bytes === undefined) {
      // A link whose hash is the identity carries its block inside itself.
      const inline = inlineBlock(next.cid)
      if (inline === undefined) return refuse('a block under the root is missing from the CAR')
      try {
        await verifyBlock(next.cid, inline, limits)
      } catch (error) {
        return refuse(reasonOf(error))
      }
      blocks.set(key, inline)
      bytes = inline
    }
    reached.add(key)
    if (next.cid.code !== DAG_PB) continue
    const links = dagPb.decode(bytes).Links
    if (links.length > 0 && next.depth + 1 > DEFAULT_LIMITS.maxDagDepth) return refuse(`the folder is deeper than ${String(DEFAULT_LIMITS.maxDagDepth)} levels`)
    for (const link of links) pending.push({ cid: link.Hash, depth: next.depth + 1 })
  }
  for (const key of sent) if (!reached.has(key)) return refuse('the CAR holds a block that is not under its root')

  return { ok: true, folder: { cid: named.cid, root, blocks, drop: () => { blocks.clear() } } }
}

/** The blocks of a folder as the exporter reads them, from memory: a block that is not there is `unavailable` and nothing is asked of anyone. */
export function carBlockReader (folder: Pick<CarFolder, 'blocks'>): BlockReader {
  return {
    limits: DEFAULT_LIMITS,
    get: async (cid) => {
      const bytes = folder.blocks.get(blockKey(cid))
      if (bytes === undefined) throw new ResolutionError('unavailable', 'the CAR holds no such block')
      return bytes
    }
  }
}
