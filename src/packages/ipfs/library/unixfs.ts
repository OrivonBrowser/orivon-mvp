// A path under a verified root, read through the exporter over the verifying
// blockstore. `/` and a directory serve its `index.html`; a directory without
// one is answered with a listing of its entries (directory-page.ts), typed as
// HTML and served at the slash form of its path. A root that is itself one
// file is served at `/`, with the type its first bytes show (sniff.ts). A path the
// site does not have is answered by its `_redirects` file, when a rule matches it.

import { exporter } from 'ipfs-unixfs-exporter'
import type { UnixFSDirectory, UnixFSEntry } from 'ipfs-unixfs-exporter'
import type { CID } from 'multiformats/cid'
import { ResolutionError, SiteFileError } from '../../../protocols/resolution/records.js'
import { pathSegments } from '../../../protocols/resolution/path-segments.js'
import { SNIFF_BYTES, sniffRootType } from '../../../protocols/resolution/sniff.js'
import type { GatherRange, GatheredFile, Refusal } from '../../../protocols/resolution/providers.js'
import { blockstoreFor } from './blockstore.js'
import type { BlockReader } from './blockstore.js'
import { LISTING_BUDGET_MS, listDirectory } from './directory-entries.js'
import { renderDirectoryPage } from './directory-page.js'
import { readFileRange } from './file-reader.js'
import { MAX_REDIRECTS_BYTES, REDIRECTS_FILE, RedirectsError, matchRedirect, parseRedirects, redirectLocation } from './redirects.js'
import type { RedirectRule } from './redirects.js'

const INDEX = 'index.html'

function isMissing (error: unknown): boolean {
  const code = (error as { code?: unknown }).code
  return code === 'ERR_NOT_FOUND' || code === 'ERR_BAD_PATH' || code === 'ERR_NO_PROP'
}

export function failureOf (error: unknown, path: string): ResolutionError {
  if (error instanceof ResolutionError) return error
  if (isMissing(error)) return new ResolutionError('not-found', `${path} is not in this site`)
  return new ResolutionError('unsupported', `${path}: ${error instanceof Error ? error.message : String(error)}`)
}

export async function entryAt (root: CID, segments: readonly string[], store: ReturnType<typeof blockstoreFor>, signal: AbortSignal): Promise<UnixFSEntry> {
  return await exporter([root.toString(), ...segments].join('/'), store, { signal })
}

async function readPrefix (chunks: AsyncIterable<Uint8Array>, path: string): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  try {
    for await (const chunk of chunks) parts.push(chunk)
  } catch (error) {
    throw failureOf(error, path)
  }
  // No `Buffer`: this runs in an integration's page as well as in a host.
  const whole = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let at = 0
  for (const part of parts) { whole.set(part, at); at += part.length }
  return whole
}

function listingOf (page: Uint8Array, segments: readonly string[]): GatheredFile {
  return {
    servedPath: `/${segments.map((s) => `${s}/`).join('')}`,
    size: page.length,
    contentType: 'text/html; charset=utf-8',
    listing: true,
    body: (async function * () { yield page })()
  }
}

/** What one mount has already read, kept by whoever opens one root repeatedly, so that a seek or a second missing path fetches only its own blocks. */
export interface MountMemory {
  /** What a nameless root's first bytes showed; `null`: no type. */
  seen?: string | null
  /** The site's `_redirects`; `null`: it has none. */
  rules?: readonly RedirectRule[] | null
}

interface Opening {
  readonly source: BlockReader
  readonly root: CID
  readonly budget: { blocks: number, bytes: number }
  readonly signal: AbortSignal
  readonly onRefusal: (refusal: Refusal) => void
  readonly store: ReturnType<typeof blockstoreFor>
  readonly memory: MountMemory
}

/** Throws a ResolutionError. Every byte of the returned body was verified before it is yielded. */
export async function openPath (source: BlockReader, root: CID, pathname: string, range: GatherRange | undefined, signal: AbortSignal, onRefusal: (refusal: Refusal) => void, memory: MountMemory = {}): Promise<GatheredFile> {
  const segments = pathSegments(pathname)
  if (segments === undefined) throw new ResolutionError('not-found', `${pathname} is not a path this site can hold`)
  const budget = { blocks: 0, bytes: 0 }
  const opening: Opening = { source, root, budget, signal, onRefusal, store: blockstoreFor(source, budget, signal, onRefusal), memory }
  let entry: UnixFSEntry
  try {
    entry = await entryAt(root, segments, opening.store, signal)
  } catch (error) {
    const ruled = isMissing(error) ? await openByRule(opening, segments, range, pathname) : undefined
    if (ruled === undefined) throw failureOf(error, pathname)
    return ruled
  }
  return await openEntry(opening, entry, segments, range, pathname)
}

/** What the site's `_redirects` says of a path it does not have, or undefined when it says nothing. Throws a ResolutionError. */
async function openByRule (opening: Opening, segments: readonly string[], range: GatherRange | undefined, pathname: string): Promise<GatheredFile | undefined> {
  // Orivon asks for its own files to learn what a site is (its manifest, its declared tree): a catch-all's page in
  // their place would say the site has them.
  if (segments[0] === '.well-known' && segments[1]?.startsWith('orivon') === true) return undefined
  try {
    // Not `??=`: a site with no file is remembered as `null`.
    if (opening.memory.rules === undefined) opening.memory.rules = await readRedirects(opening)
    const match = opening.memory.rules === null ? undefined : matchRedirect(opening.memory.rules, `/${segments.join('/')}`)
    if (match === undefined) return undefined
    const { status, to } = match
    if (status >= 300 && status < 400) {
      return { servedPath: pathname, size: 0, status, location: redirectLocation(to), body: (async function * () {})() }
    }
    // A body served here is this site's own: another origin's bytes would be neither checked nor this page's.
    if (!to.startsWith('/')) throw new RedirectsError(`a ${String(status)} rule must name a path of this site`)
    const target = pathSegments(to.split(/[?#]/, 1)[0]!.replace(/^\/{2,}/, '/'))
    if (target === undefined) throw new RedirectsError(`a ${String(status)} rule names a path this site cannot hold`)
    let entry: UnixFSEntry
    try {
      entry = await entryAt(opening.root, target, opening.store, opening.signal)
    } catch (error) {
      throw failureOf(error, to)
    }
    // A rewrite honours a range as any file does; an error page is sent whole.
    // A folder is opened at its slash form, which lists it: the other form's empty answer is for a redirect, which a rewrite never gets.
    const address = entry.type === 'directory' ? `/${target.map((s) => `${s}/`).join('')}` : `/${target.join('/')}`
    const file = await openEntry(opening, entry, target, status === 200 ? range : undefined, address, true)
    return { ...file, rewritten: true, ...(status !== 200 && { status }) }
  } catch (error) {
    if (error instanceof RedirectsError) throw new SiteFileError(`${REDIRECTS_FILE}: ${error.message}`)
    throw error
  }
}

async function readRedirects (opening: Opening): Promise<readonly RedirectRule[] | null> {
  let entry: UnixFSEntry
  try {
    entry = await entryAt(opening.root, [REDIRECTS_FILE], opening.store, opening.signal)
  } catch (error) {
    if (isMissing(error)) return null
    throw failureOf(error, `/${REDIRECTS_FILE}`)
  }
  if (entry.type !== 'file' && entry.type !== 'raw' && entry.type !== 'identity') throw new RedirectsError('it is not a file')
  const size = Number(entry.size)
  // Refused before a byte of it is fetched.
  if (size > MAX_REDIRECTS_BYTES) throw new RedirectsError(`the file is larger than ${String(MAX_REDIRECTS_BYTES)} bytes`)
  return parseRedirects(await readPrefix(contentOf(opening, entry, 0, size - 1), `/${REDIRECTS_FILE}`))
}

function contentOf (opening: Opening, entry: UnixFSEntry & { type: 'file' | 'raw' | 'identity' }, start: number, end: number): AsyncIterable<Uint8Array> {
  const node = entry.node
  // blockstoreFor yields each verified block whole, as one chunk.
  const get = async (cid: CID): Promise<Uint8Array> => {
    for await (const block of opening.store.get(cid)) return block
    throw new ResolutionError('unavailable', `block ${cid.toString()} came back empty`)
  }
  return entry.type === 'file'
    ? readFileRange(node as Parameters<typeof readFileRange>[0], get, start, end, opening.source.limits)
    : (async function * () { if (Number(entry.size) > 0) yield (node as Uint8Array).subarray(start, end + 1) })()
}

/** `elsewhere`: the content is answered at another address than its own, so a listing's links cannot be relative. */
async function openEntry (opening: Opening, found: UnixFSEntry, segments: readonly string[], range: GatherRange | undefined, pathname: string, elsewhere = false): Promise<GatheredFile> {
  const { source, root, budget, signal, onRefusal, store, memory } = opening
  let entry = found
  let served = segments
  if (entry.type === 'directory') {
    served = [...segments, INDEX]
    try {
      try {
        entry = await entryAt(root, served, store, signal)
      } catch (error) {
        if ((error as { code?: unknown }).code !== 'ERR_NOT_FOUND') throw error
        // The slash form is the folder's address; the form without it only redirects, before any listing work.
        if (!pathname.endsWith('/')) return listingOf(new Uint8Array(0), segments)
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(source.limits.listingBudgetMs ?? LISTING_BUDGET_MS)])
        const listing = await listDirectory(async (walk) => await entryAt(root, segments, walk, deadline) as UnixFSDirectory, segments, blockstoreFor(source, budget, deadline, onRefusal), deadline, signal)
        return listingOf(renderDirectoryPage(listing, elsewhere), segments)
      }
    } catch (error) {
      throw failureOf(error, pathname)
    }
  }
  if (entry.type !== 'file' && entry.type !== 'raw' && entry.type !== 'identity') throw new ResolutionError('not-found', `${pathname} is not a file`)
  const file = entry
  const size = Number(file.size)
  const content = contentOf(opening, file, range?.start ?? 0, range?.end ?? size - 1)
  let contentType: string | undefined
  if (served.length === 0 && memory.seen === undefined) {
    const prefix = size === 0 ? new Uint8Array(0) : await readPrefix(contentOf(opening, file, 0, Math.min(SNIFF_BYTES, size) - 1), pathname)
    memory.seen = sniffRootType(prefix) ?? null
  }
  if (served.length === 0) contentType = memory.seen ?? undefined
  return {
    servedPath: `/${served.join('/')}`,
    size,
    ...(contentType !== undefined && { contentType }),
    body: (async function * () {
      try {
        for await (const chunk of content) yield chunk
      } catch (error) {
        throw failureOf(error, pathname)
      }
    })()
  }
}
