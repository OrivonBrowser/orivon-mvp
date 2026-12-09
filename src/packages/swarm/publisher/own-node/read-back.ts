// What the browser can check of a node's answer against what it sent. A reference is a content address, so reading the content back under it
// proves what it names: each chunk is hashed against its address, a path of the manifest is followed to the file it names, and the file is compared
// with the bytes that were sent. Checked this way: the files of a collection (the index document first, then the smallest, within a bound) and the
// owner and topic a feed's manifest names. Not checkable: that a manifest holds no path that was not sent, and any file past the bound; a node
// that is wrong only there is not caught. Over a `NodeFetch`, so it asks the node the person named and nothing else.

import { ResolutionError } from '../../../../protocols/resolution/records.js'
import { MAX_CHUNK_BYTES, verifyCac } from '../../../../protocols/swarm/chunk.js'
import { feedOf } from '../../../../protocols/swarm/feed.js'
import { openFile, readWhole } from '../../../../protocols/swarm/joiner.js'
import { decodeNode, lookup } from '../../../../protocols/swarm/mantaray.js'
import type { ManifestNode } from '../../../../protocols/swarm/mantaray.js'
import { ERROR_DOCUMENT, INDEX_DOCUMENT } from '../../../../protocols/swarm-node/site-tar.js'

/** A fetch that asks the node the person named and nothing else. */
export type NodeFetch = (url: string, init?: RequestInit) => Promise<Response>

/** How a read-back ended: `unchecked` when no file was small enough to read, so only the reference's shape was believed. */
export type ReadBack = 'verified' | 'unchecked' | 'mismatch' | 'unreadable'

export interface SentFile {
  readonly path: string
  readonly bytes: Uint8Array
}

/** The most files and bytes read back from a node for one upload, apart from the manifest's own nodes. */
export const READ_BACK_FILES = 16
export const READ_BACK_BYTES = 256 * 1024
const MANIFEST_NODE_BYTES = 1024 * 1024
const MAX_TREE_DEPTH = 8
const MAX_NODES_PER_LOOKUP = 256
const CHUNK_READ_MS = 20_000
const ADDRESS = /^[0-9a-f]{64}$/

/** Which files are read back: the index document, the error document, then the smallest, while the count and the bytes allow. */
export function filesToRead (files: readonly SentFile[]): readonly SentFile[] {
  const rank = (file: SentFile): number => file.path === INDEX_DOCUMENT ? 0 : file.path === ERROR_DOCUMENT ? 1 : 2
  const ordered = [...files].sort((a, b) => rank(a) - rank(b) || a.bytes.length - b.bytes.length || (a.path < b.path ? -1 : 1))
  const chosen: SentFile[] = []
  let bytes = 0
  for (const file of ordered) {
    if (chosen.length >= READ_BACK_FILES) break
    if (bytes + file.bytes.length > READ_BACK_BYTES) continue
    chosen.push(file)
    bytes += file.bytes.length
  }
  return chosen
}

/** Reads the chunk at `address` from the node and returns it only if it hashes to that address. */
function chunkReader (fetch: NodeFetch, endpoint: string, signal: AbortSignal): (address: string) => Promise<Uint8Array> {
  return async (address) => {
    if (!ADDRESS.test(address)) throw new ResolutionError('unverifiable', 'an address that is not one')
    const response = await fetch(`${endpoint}/chunks/${address}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(CHUNK_READ_MS)]) })
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {})
      throw new Error(`the node answered ${String(response.status)} for a chunk`)
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length > MAX_CHUNK_BYTES || !verifyCac(address, bytes)) throw new ResolutionError('unverifiable', 'the node sent bytes that are not the chunk it was asked for')
    return bytes
  }
}

function nodeLoader (get: (address: string) => Promise<Uint8Array>): (reference: string) => Promise<ManifestNode> {
  const known = new Map<string, Promise<ManifestNode>>()
  return async (reference) => {
    let found = known.get(reference)
    if (found === undefined) {
      found = (async () => decodeNode(await readWhole(await openFile(get, reference, { maxBytes: MANIFEST_NODE_BYTES, maxTreeDepth: MAX_TREE_DEPTH }), MANIFEST_NODE_BYTES)))()
      known.set(reference, found)
    }
    return await found
  }
}

/** A chunk that failed its address, or a manifest or tree that breaks its own format, is the node's lie; anything else is a node that could not say. */
const verdictOf = (error: unknown): ReadBack => error instanceof ResolutionError ? 'mismatch' : 'unreadable'

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, index) => byte === b[index])

/** Whether the collection at `reference` holds the files that were sent, as far as `filesToRead` reads. */
export async function verifyCollection (fetch: NodeFetch, endpoint: string, reference: string, sent: readonly SentFile[], signal: AbortSignal): Promise<ReadBack> {
  const chosen = filesToRead(sent)
  if (chosen.length === 0) return 'unchecked'
  const get = chunkReader(fetch, endpoint, signal)
  const load = nodeLoader(get)
  try {
    for (const file of chosen) {
      const at = await lookup(reference, file.path, load, MAX_NODES_PER_LOOKUP)
      if (at?.entry === undefined) return 'mismatch'
      const joined = await openFile(get, at.entry, { maxBytes: file.bytes.length, maxTreeDepth: MAX_TREE_DEPTH })
      if (joined.size !== file.bytes.length) return 'mismatch'
      if (!same(await readWhole(joined, file.bytes.length), file.bytes)) return 'mismatch'
    }
    return 'verified'
  } catch (error) {
    return verdictOf(error)
  }
}

/** Whether the manifest at `reference` is the feed of `owner` and `topic`, which is what the node was asked to make. */
export async function verifyFeedManifest (fetch: NodeFetch, endpoint: string, reference: string, feed: { readonly owner: string, readonly topic: string }, signal: AbortSignal): Promise<ReadBack> {
  const load = nodeLoader(chunkReader(fetch, endpoint, signal))
  try {
    const root = await lookup(reference, '/', load, MAX_NODES_PER_LOOKUP, false)
    const named = feedOf(root?.metadata)
    return named?.owner === feed.owner.toLowerCase() && named.topic === feed.topic.toLowerCase() ? 'verified' : 'mismatch'
  } catch (error) {
    return verdictOf(error)
  }
}
