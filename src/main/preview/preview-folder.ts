// What a folder handed in as a CAR serves to the session that runs it: the files of its blocks, held in memory, read as the node's own
// files are (the same index, the same listing of a folder with none, the same limits). It is the second source of a preview's files, beside
// the caller's own space, and it has no way to reach that space: its blocks are the only ones it can read, and a block it lacks is
// `unavailable`, never asked of the node or a gateway. Pure over the folder it is given, so every refusal is a unit test.

import { carBlockReader } from '../../protocols/ipfs/car-blocks.js'
import type { CarFolder } from '../../protocols/ipfs/car-blocks.js'
import { openPath } from '../../protocols/ipfs/unixfs.js'
import { readFailure, readSiteFile } from '../../protocols/verifier-host/code-reads.js'
import { MAX_CODE_READ_BYTES } from '../../protocols/verifier-host/protocol.js'
import type { ServedContent } from './preview-serve.js'

/** The files of `folder` as a preview serves them. Nothing is kept: its `kept` is always yes, there being nothing to be unpinned. */
export function folderContent (folder: CarFolder): ServedContent {
  const reader = carBlockReader(folder)
  const site = {
    open: async (path: string, range?: Parameters<typeof openPath>[3], signal?: AbortSignal) => await openPath(reader, folder.root, path, range, signal ?? new AbortController().signal, () => {})
  }
  return {
    cid: folder.cid,
    kept: async () => true,
    read: async (path, signal) => {
      try {
        return await readSiteFile(site, path, MAX_CODE_READ_BYTES, signal)
      } catch (error) {
        return readFailure(error, signal)
      }
    }
  }
}
