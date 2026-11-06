// The shared copies of libraries on this computer: `<root>/<sha256>.wasm` for each, and `<root>/index.json` saying what each
// is called, how long it is, when it was first kept and which sites use it (`library-index.ts` reads and writes it). A copy is addressed by
// its hash and nothing else, and only bytes that hash to the hash asked for are ever kept, so a copy cannot be anything but the module a site
// declared. The store is a cache: removing a copy costs the sites that used it a download, never a failure. It removes no file it cannot account
// for: an index it cannot read as a whole is left as it is and nothing is swept, and a copy that an entry kept as written, or a record of the
// integrations, may name is spared.
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import type { LibraryRef } from '../../libraries/library-ref.js'
import { openFile } from '../../loader/cache/node-storage.js'
import type { OpenedAsset } from '../../loader/cache/storage.js'
import { INDEX_FILE, MAX_LIBRARIES, MAX_LIBRARY_BYTES, MAX_USED_BY, composeIndex, readIndex } from './library-index.js'
import type { LoadedIndex } from './library-index.js'

export { MAX_LIBRARIES, MAX_LIBRARY_BYTES }

/** One kept copy, as the index records it. */
export interface LibraryRecord {
  /** `lib.<name>`, as the first site that kept it declared it. */
  readonly id: string
  readonly version: string
  readonly sha256: string
  readonly bytes: number
  /** When the copy was first kept, in milliseconds since the epoch. */
  readonly firstFetchMs: number
  /** The origins of the sites that use it. */
  readonly usedBy: readonly string[]
}

/** The bytes of a module and the length they were announced to have. */
export interface ByteSource {
  readonly byteLength: number
  readonly chunks: AsyncIterable<Uint8Array>
}

export type KeepResult =
  /** `stored` is false when the copy was held already, and only this use was recorded. */
  | { readonly ok: true, readonly stored: boolean }
  /** `failed` is also the answer while the index cannot be read as a whole: nothing is written then. */
  | { readonly ok: false, readonly reason: 'hash-mismatch' | 'not-wasm' | 'too-large' | 'store-full' | 'failed' }

export interface LibraryStore {
  /** The copy with this hash, opened for reading; undefined when none is held or its file is not the size recorded. */
  open: (sha256: string) => Promise<OpenedAsset | undefined>
  /** The file of the copy with this hash, for a pinned file to be linked to; undefined when none is held or its file is not the size recorded. */
  pathOf: (sha256: string) => string | undefined
  /** Keeps the bytes of `source` as the copy `ref` names, for the site at `origin`, when they hash to `ref.sha256`. */
  keep: (ref: LibraryRef, origin: string, source: ByteSource) => Promise<KeepResult>
  /** Records that the site at `origin` was served the copy with this hash. A copy not held is ignored. */
  noteUse: (sha256: string, origin: string) => Promise<void>
  /** Every copy, oldest first. */
  list: () => readonly LibraryRecord[]
  /** Removes a copy and its file; false when none was held. */
  remove: (sha256: string) => Promise<boolean>
  /** Takes a deleted site out of every copy's users; a copy no other site uses is removed with it. The copies in `spare` (by hash) stay in use by the site: a library of it is still installed. */
  forgetSite: (origin: string, spare?: ReadonlySet<string>) => Promise<void>
}

export interface LibraryStoreOptions {
  /** The folder the copies and the index live in, created when missing. */
  readonly root: string
  readonly now: () => number
  readonly log?: (message: string) => void
  /**
   * The hashes the integrations' own records write, whose copies are not stray; undefined when they cannot be told, and then no copy is swept. Without it
   * they cannot be told. Asked once, and only when the sweep has a copy to judge that nothing else names.
   */
  readonly named?: () => ReadonlySet<string> | undefined
}

const COPY_FILE = /^([0-9a-f]{64})\.wasm$/

/**
 * Removes half-written files and copies nothing names, which only a crash leaves behind. A copy is judged against an index that was read: with none read,
 * nothing is removed. A copy a readable entry names stays; so does one a kept entry writes the hash of, and one a record of the integrations writes.
 * While a kept entry writes no hash it may name any copy, and while the integrations' records cannot be told they may, so then every copy stays.
 */
function sweep (root: string, index: LoadedIndex, named: LibraryStoreOptions['named'], log: (message: string) => void): void {
  const files = readdirSync(root)
  const copies = files.flatMap((name) => COPY_FILE.exec(name)?.[1] ?? [])
  if (index.state === 'unreadable') {
    if (copies.length > 0) log(`[libraries] the index could not be read as a whole; copies left in place: ${String(copies.length)}, and nothing is written`)
    return
  }
  const held = new Set(index.records.map((record) => record.sha256))
  const byEntry = new Set(index.layout.kept.flatMap((entry) => entry.hashes))
  const unjudged = index.state === 'absent' || index.layout.kept.some((entry) => entry.hashes.length === 0)
  let integrations: ReadonlySet<string> | undefined
  let asked = false
  const spared = { entry: 0, integration: 0, doubt: 0 }
  for (const name of files) {
    if (name.endsWith('.tmp')) {
      rmSync(join(root, name), { force: true })
      continue
    }
    const sha256 = COPY_FILE.exec(name)?.[1]
    if (sha256 === undefined || held.has(sha256)) continue
    if (byEntry.has(sha256)) spared.entry += 1
    else if (unjudged) spared.doubt += 1
    else {
      if (!asked) { integrations = named?.(); asked = true }
      if (integrations === undefined) spared.doubt += 1
      else if (integrations.has(sha256)) spared.integration += 1
      else rmSync(join(root, name), { force: true })
    }
  }
  const total = spared.entry + spared.integration + spared.doubt
  if (total > 0) log(`[libraries] copies left in place that no readable entry names: ${String(total)} (named by a kept entry: ${String(spared.entry)}, by an integration record: ${String(spared.integration)}, spared by doubt: ${String(spared.doubt)})`)
}

type Written = { readonly ok: true } | { readonly ok: false, readonly reason: 'hash-mismatch' | 'not-wasm' | 'failed' }

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d]

let writes = 0

/** Writes `source` to `target` through a temp file beside it, and renames it into place only when it hashes to `sha256`. */
async function writeVerified (target: string, sha256: string, source: ByteSource): Promise<Written> {
  writes += 1
  const temp = `${target}.${String(process.pid)}.${String(writes)}.tmp`
  const hash = createHash('sha256')
  let total = 0
  // How many leading bytes have matched the WebAssembly magic: a source may deliver them in chunks shorter than it.
  let matched = 0
  let notWasm = false
  try {
    const handle = await open(temp, 'wx', 0o600)
    try {
      for await (const chunk of source.chunks) {
        for (let at = 0; matched < WASM_MAGIC.length && at < chunk.byteLength && !notWasm; at += 1, matched += 1) notWasm = chunk[at] !== WASM_MAGIC[matched]
        if (notWasm) break
        total += chunk.byteLength
        if (total > source.byteLength) break
        hash.update(chunk)
        await handle.write(chunk)
      }
      await handle.sync()
    } finally {
      await handle.close()
    }
    if (notWasm || matched < WASM_MAGIC.length) {
      rmSync(temp, { force: true })
      return { ok: false, reason: 'not-wasm' }
    }
    if (total !== source.byteLength || hash.digest('hex') !== sha256) {
      rmSync(temp, { force: true })
      return { ok: false, reason: 'hash-mismatch' }
    }
    renameSync(temp, target)
    return { ok: true }
  } catch {
    rmSync(temp, { force: true })
    return { ok: false, reason: 'failed' }
  }
}

export function createLibraryStore (options: LibraryStoreOptions): LibraryStore {
  const { root, now } = options
  const log = options.log ?? (() => {})
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const index = readIndex(root, log)
  const records = new Map<string, LibraryRecord>(index.records.map((record) => [record.sha256, record]))
  sweep(root, index, options.named, log)
  /** An index that is not one this build can use as a whole is never written. */
  const blocked = index.state === 'unreadable'
  /** The copies the entries kept as written may name: the files of a removed entry stay while one does. */
  const keptNames = new Set(index.layout.kept.flatMap((entry) => entry.hashes))
  let layout = index.layout

  const fileOf = (sha256: string): string => join(root, `${sha256}.wasm`)
  const persist = (): void => {
    if (blocked) throw new Error('the index could not be read and is not written over')
    const composed = composeIndex([...records.values()], layout)
    writeFileAtomic(join(root, INDEX_FILE), composed.text, 0o600)
    layout = composed.layout
  }
  const dropFile = (sha256: string): void => {
    if (!keptNames.has(sha256)) rmSync(fileOf(sha256), { force: true })
  }
  /** One change at a time, so two sites keeping the same copy at once write it once and both are recorded. */
  let queue: Promise<unknown> = Promise.resolve()
  const turn = async <T>(work: () => Promise<T>): Promise<T> => {
    const result = queue.then(work, work)
    queue = result.catch(() => {})
    return await result
  }
  const intact = (record: LibraryRecord): boolean => {
    try {
      return statSync(fileOf(record.sha256)).size === record.bytes
    } catch {
      return false
    }
  }
  const withUse = (record: LibraryRecord, origin: string): LibraryRecord =>
    record.usedBy.includes(origin) || record.usedBy.length >= MAX_USED_BY ? record : { ...record, usedBy: [...record.usedBy, origin] }

  return {
    open: async (sha256) => {
      const record = records.get(sha256)
      if (record === undefined) return undefined
      const opened = await openFile(fileOf(sha256))
      if (opened === undefined || opened.byteLength !== record.bytes) {
        await opened?.close()
        return undefined
      }
      return opened
    },
    pathOf: (sha256) => {
      const record = records.get(sha256)
      return record !== undefined && intact(record) ? fileOf(sha256) : undefined
    },
    keep: async (ref, origin, source) => await turn(async () => {
      if (blocked) return { ok: false, reason: 'failed' }
      const held = records.get(ref.sha256)
      if (held !== undefined && intact(held)) {
        const used = withUse(held, origin)
        if (used !== held) {
          records.set(ref.sha256, used)
          persist()
        }
        return { ok: true, stored: false }
      }
      if (source.byteLength > MAX_LIBRARY_BYTES) return { ok: false, reason: 'too-large' }
      if (held === undefined && records.size + layout.kept.length >= MAX_LIBRARIES) return { ok: false, reason: 'store-full' }
      const written = await writeVerified(fileOf(ref.sha256), ref.sha256, source)
      if (!written.ok) return written
      records.set(ref.sha256, withUse({ id: ref.id, version: ref.version, sha256: ref.sha256, bytes: source.byteLength, firstFetchMs: held?.firstFetchMs ?? now(), usedBy: held?.usedBy ?? [] }, origin))
      persist()
      return { ok: true, stored: true }
    }),
    noteUse: async (sha256, origin) => { await turn(async () => {
      const held = records.get(sha256)
      if (held === undefined) return
      const used = withUse(held, origin)
      if (used === held) return
      records.set(sha256, used)
      persist()
    }) },
    list: () => [...records.values()].sort((a, b) => a.firstFetchMs - b.firstFetchMs || (a.id < b.id ? -1 : 1)),
    remove: async (sha256) => await turn(async () => {
      if (!records.delete(sha256)) return false
      dropFile(sha256)
      persist()
      return true
    }),
    forgetSite: async (origin, spare) => { await turn(async () => {
      let changed = false
      for (const [sha256, record] of records) {
        if (!record.usedBy.includes(origin) || spare?.has(sha256) === true) continue
        const usedBy = record.usedBy.filter((each) => each !== origin)
        if (usedBy.length === 0) {
          records.delete(sha256)
          dropFile(sha256)
        } else records.set(sha256, { ...record, usedBy })
        changed = true
      }
      if (changed) persist()
    }) }
  }
}
