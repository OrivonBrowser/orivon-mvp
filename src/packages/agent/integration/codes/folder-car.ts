// A folder of files as the CAR an IPFS node takes for an import: a UnixFS directory under one root, built with the parameters below and no others, so the
// same files always come to the same content id. Pure over the bytes it is given; the blocks are held in memory until the CAR is made.
import { importer } from 'ipfs-unixfs-importer'
import type { CID } from 'multiformats/cid'
import { carOf } from '../../../../protocols/car/car-write.js'

export interface FolderFile {
  /** Relative to the folder, with `/` between names. */
  readonly path: string
  readonly bytes: Uint8Array
}

export interface FolderCar {
  /** The root's content id, as a base32 CIDv1. */
  readonly cid: string
  readonly car: Uint8Array
  /** The blocks of the CAR: the root's, the folders' and every file's. */
  readonly blocks: number
}

/** CIDv1, raw leaves, the importer's own chunker and layout: what a publisher using the importer's defaults makes, and what the tests' DAG helper makes. */
const PARAMETERS = { wrapWithDirectory: true, cidVersion: 1, rawLeaves: true } as const

/** The folder's files as a CAR, root block first. Files are taken in the order of their paths, so the order given does not change the content id. */
export async function carOfFolder (files: readonly FolderFile[]): Promise<FolderCar> {
  if (files.length === 0) throw new Error('a folder with no files has no content id to import')
  const blocks = new Map<string, { readonly cid: CID, readonly bytes: Uint8Array }>()
  const store = {
    put: async (cid: CID, bytes: Uint8Array): Promise<CID> => {
      blocks.set(cid.toString(), { cid, bytes })
      return cid
    }
  }
  const ordered = [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  let root: CID | undefined
  for await (const entry of importer(ordered.map((file) => ({ path: file.path, content: file.bytes })), store, PARAMETERS)) root = entry.cid
  if (root === undefined) throw new Error('the import made no root')
  const rootBlock = blocks.get(root.toString())
  if (rootBlock === undefined) throw new Error('the import made no root block')
  const rest = [...blocks].filter(([key]) => key !== root.toString()).map(([, block]): [CID, Uint8Array] => [block.cid, block.bytes])
  return { cid: root.toString(), car: carOf([root], [[rootBlock.cid, rootBlock.bytes], ...rest]), blocks: blocks.size }
}
