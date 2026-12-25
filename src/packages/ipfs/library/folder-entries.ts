// The entries of a folder of verified content, each typed as a file, a folder or neither, for a reader that has to reach every file (a scan
// before publishing). `open` of a folder answers a page made for people, which holds a gateway's rows and not the folder's: this answers
// the folder's own entries, read through the same verifying blockstore, so every name and size comes from a block that was checked.

import { exporter } from 'ipfs-unixfs-exporter'
import type { UnixFSDirectory, UnixFSEntry } from 'ipfs-unixfs-exporter'
import type { CID } from 'multiformats/cid'
import { pathSegments } from '../../../protocols/resolution/path-segments.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { MAX_FOLDER_ENTRIES, MAX_FOLDER_NAME } from '../../../protocols/resolution/folder.js'
import type { FolderEntries, FolderEntry } from '../../../protocols/resolution/folder.js'
import type { Refusal } from '../../../protocols/resolution/providers.js'
import { blockstoreFor } from './blockstore.js'
import type { BlockSource } from './blockstore.js'
import { inParallel } from './directory-entries.js'
import { entryAt } from './path-walk.js'

/** Entries typed at the same time. */
const TYPING_CONCURRENCY = 6
const RAW = 0x55
const IDENTITY = 0x00

function failureOf (error: unknown, path: string): ResolutionError {
  if (error instanceof ResolutionError) return error
  const code = (error as { code?: unknown }).code
  if (code === 'ERR_NOT_FOUND' || code === 'ERR_BAD_PATH' || code === 'ERR_NO_PROP') return new ResolutionError('not-found', `${path} is not in this content`)
  return new ResolutionError('unsupported', `${path}: ${error instanceof Error ? error.message : String(error)}`)
}

/** A child typed from its own node. A node that is not UnixFS, or not one of its shapes, is `other`; a block that could not be had or verified fails the answer. */
async function typed (child: { readonly cid: CID, readonly name: string, readonly size: bigint }, store: ReturnType<typeof blockstoreFor>, signal: AbortSignal): Promise<FolderEntry> {
  const name = child.name.length > MAX_FOLDER_NAME ? child.name.slice(0, MAX_FOLDER_NAME) : child.name
  const cut = name !== child.name
  if (child.cid.code === RAW) return { name, kind: cut ? 'other' : 'file', size: Number(child.size) }
  if (child.cid.multihash.code === IDENTITY) return { name, kind: cut ? 'other' : 'file', size: child.cid.multihash.digest.length }
  let node: UnixFSEntry
  try {
    node = await exporter(child.cid.toString(), store, { signal })
  } catch (error) {
    if (error instanceof ResolutionError || signal.aborted) throw error
    return { name, kind: 'other', size: 0 }
  }
  if (cut) return { name, kind: 'other', size: 0 }
  if (node.type === 'directory') return { name, kind: 'folder', size: 0 }
  if (node.type === 'file' || node.type === 'raw' || node.type === 'identity') return { name, kind: 'file', size: Number(node.size) }
  return { name, kind: 'other', size: 0 }
}

/** What the path `pathname` of the content under `root` holds. Throws a ResolutionError; `not-found` for a path that is not in the content. */
export async function folderEntries (source: BlockSource, root: CID, pathname: string, signal: AbortSignal, onRefusal: (refusal: Refusal) => void): Promise<FolderEntries> {
  const segments = pathSegments(pathname)
  if (segments === undefined) throw new ResolutionError('not-found', `${pathname} is not a path this content can hold`)
  const store = blockstoreFor(source, { blocks: 0, bytes: 0 }, signal, onRefusal)
  let found: UnixFSEntry
  try {
    found = await entryAt(root, segments, store, signal)
  } catch (error) {
    throw failureOf(error, pathname)
  }
  if (found.type !== 'directory') return { kind: 'file', entries: [], more: false }
  const names: Array<{ readonly cid: CID, readonly name: string, readonly size: bigint }> = []
  try {
    for await (const child of (found as UnixFSDirectory).entries({ length: MAX_FOLDER_ENTRIES + 1 })) names.push(child)
  } catch (error) {
    throw failureOf(error, pathname)
  }
  const shown = names.slice(0, MAX_FOLDER_ENTRIES)
  const entries = await inParallel(shown, TYPING_CONCURRENCY, async (child) => await typed(child, store, signal))
  return { kind: 'folder', entries, more: names.length > MAX_FOLDER_ENTRIES }
}
