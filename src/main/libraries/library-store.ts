// The shared copies of libraries on this computer: `<root>/<sha256>.wasm` for each, and `<root>/index.json` saying what each
// is called, how long it is, when it was first kept and which sites use it (`library-index.ts` reads and writes it). A copy is addressed by
// its hash and nothing else, and only bytes that hash to the hash asked for are ever kept, so a copy cannot be anything but the module a site
// declared. The store is a cache: removing a copy costs the sites that used it a download, never a failure. It removes no file it cannot account
// for: an index it cannot read as a whole is left as it is and nothing is swept or kept, and a copy that any part of the index or an integration
// record names is not removed (`library-sweep.ts`).
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import type { LibraryRef } from '../../libraries/library-ref.js'
import { openFile } from '../../loader/cache/node-storage.js'
import type { OpenedAsset } from '../../loader/cache/storage.js'
import type { NewProblem } from '../diagnostics/problem-notes.js'
import { MAX_FILE_BYTES } from '../integrations/stored-file.js'
import type { KeptLayout } from '../integrations/kept-list.js'
import { namesIn } from './hash-names.js'
import type { Names } from './hash-names.js'
import { INDEX_FILE, MAX_LIBRARIES, MAX_LIBRARY_BYTES, MAX_USED_BY, composeIndex, keptBlind, readIndex, withoutRepeats } from './library-index.js'
import { refusalProblem, startProblem } from './library-problems.js'
import { COPY_FILE, setAsideNames, sweep, totalSpared } from './library-sweep.js'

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
  /** `blocked`: the index could not be read as a whole and nothing is written. `store-full`: the store holds as many copies as it keeps, or its index would pass the size read. */
  | { readonly ok: false, readonly reason: 'hash-mismatch' | 'not-wasm' | 'too-large' | 'store-full' | 'blocked' | 'failed' }

/** How the store stands, for the Libraries page and the report. */
export interface LibraryStatus {
  /** The index could not be read as a whole: it is left as it is, and nothing is kept, listed or removed. */
  readonly blocked: boolean
  /** No new copy is kept: the store holds as many as it keeps, or its index is as large as it may be. */
  readonly full: boolean
  /** The entries of the index kept as written, which this build does not read. */
  readonly kept: number
  /** The copies found at start that no readable entry names and that were left in place. */
  readonly leftInPlace: number
  /** Of those, the ones left in place because nothing could be told. */
  readonly byDoubt: number
}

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
  /** Removes a copy the person asked to remove: its entry, every repeat of the entry, and its file unless the index still names it; false when none was held or inherited. */
  remove: (sha256: string) => Promise<boolean>
  /** Takes a deleted site out of every copy's users; a copy no other site uses is removed with it, unless the index or a set-aside copy of it still names it. The copies in `spare` (by hash) stay in use by the site: a library of it is still installed. */
  forgetSite: (origin: string, spare?: ReadonlySet<string>) => Promise<void>
  status: () => LibraryStatus
}

export interface LibraryStoreOptions {
  /** The folder the copies and the index live in, created when missing. */
  readonly root: string
  readonly now: () => number
  readonly log?: (message: string) => void
  /**
   * What the integrations' own records name, whose copies are not stray; undefined when they cannot be told, and then no copy is swept. Without it
   * they cannot be told. Asked once, and only when the sweep has a copy to judge that nothing else names.
   */
  readonly named?: () => Names | undefined
  /** Tells diagnostics of an index this build cannot read, of what it keeps, and of a copy it refused to keep (`library-problems.ts`). */
  readonly note?: (problem: NewProblem) => void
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

/** The index would pass the size this build reads. */
class IndexFull extends Error {}

/** What the store holds in memory and has written to the index. */
interface Held {
  readonly records: ReadonlyMap<string, LibraryRecord>
  readonly layout: KeptLayout
  readonly inherited: readonly string[]
}

export function createLibraryStore (options: LibraryStoreOptions): LibraryStore {
  const { root, now } = options
  const log = options.log ?? (() => {})
  const note = options.note ?? (() => {})
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const index = readIndex(root, log)
  /** An index that is not one this build can use as a whole is never written. */
  const blocked = index.state === 'unreadable'
  let asides: Names | undefined
  let spared = { index: 0, aside: 0, integration: 0, doubt: 0 }
  try {
    asides = blocked ? undefined : setAsideNames(root)
    spared = sweep(root, index, asides, options.named, log)
  } catch (error) {
    log(`[libraries] the folder could not be swept: ${String(error)}`)
  }
  let held: Held = { records: new Map(index.records.map((record) => [record.sha256, record])), layout: index.layout, inherited: index.inherited }
  /** Whether the next write makes an index where none was read: the copies beside it then become the ones it inherits. */
  let fresh = index.state === 'absent'
  let indexFull = false

  const status = (): LibraryStatus => ({ blocked, full: indexFull || held.records.size >= MAX_LIBRARIES, kept: held.layout.kept.length, leftInPlace: totalSpared(spared), byDoubt: spared.doubt })
  const opening = startProblem(status())
  if (opening !== undefined) note(opening)

  const fileOf = (sha256: string): string => join(root, `${sha256}.wasm`)
  /** Writes the index for `next` and holds it; throws, having changed nothing, when it cannot. Returns the text written. */
  const commit = (next: Held): string => {
    if (blocked) throw new Error('the index could not be read and is not written over')
    const inherited = fresh ? [...new Set([...next.inherited, ...readdirSync(root).flatMap((name) => COPY_FILE.exec(name)?.[1] ?? []).filter((sha256) => !next.records.has(sha256))])] : next.inherited
    const composed = composeIndex([...next.records.values()], next.layout, inherited)
    if (Buffer.byteLength(composed.text) > MAX_FILE_BYTES) {
      indexFull = true
      throw new IndexFull('the index would pass the size this build reads')
    }
    writeFileAtomic(join(root, INDEX_FILE), composed.text, 0o600)
    fresh = false
    held = { records: next.records, layout: composed.layout, inherited }
    return composed.text
  }
  /**
   * Removes the file of a copy whose entry was dropped, once the index without it is written. It stays while the index names it in any form (a repeat of
   * the entry is dropped with it, so only an entry this build cannot read, a key kept or the inherited list does). A removal no person asked for also
   * spares it while a set-aside copy of the index names it, or a part kept as written holds a value that could encode a hash.
   */
  const dropFile = (sha256: string, text: string, asked: boolean): void => {
    if (namesIn(text).hashes.has(sha256)) return
    if (!asked && (keptBlind(held.layout) || asides === undefined || asides.blind || asides.hashes.has(sha256))) return
    try {
      rmSync(fileOf(sha256), { force: true })
    } catch (error) {
      log(`[libraries] a removed copy's file could not be removed: ${String(error)}`)
    }
  }
  const refuse = (ref: LibraryRef, reason: 'blocked' | 'store-full'): KeepResult => {
    log(`[libraries] ${ref.id}@${ref.version} was not kept: ${reason === 'blocked' ? 'the index could not be read as a whole and is not written' : 'the store holds as many copies as it keeps'}`)
    note(refusalProblem(reason))
    return { ok: false, reason }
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
  const setRecord = (record: LibraryRecord): Held => ({ ...held, records: new Map(held.records).set(record.sha256, record) })

  return {
    open: async (sha256) => {
      const record = held.records.get(sha256)
      if (record === undefined) return undefined
      const opened = await openFile(fileOf(sha256))
      if (opened === undefined || opened.byteLength !== record.bytes) {
        await opened?.close()
        return undefined
      }
      return opened
    },
    pathOf: (sha256) => {
      const record = held.records.get(sha256)
      return record !== undefined && intact(record) ? fileOf(sha256) : undefined
    },
    keep: async (ref, origin, source) => await turn(async () => {
      if (blocked) return refuse(ref, 'blocked')
      const earlier = held.records.get(ref.sha256)
      if (earlier !== undefined && intact(earlier)) {
        const used = withUse(earlier, origin)
        if (used !== earlier) {
          try {
            commit(setRecord(used))
          } catch (error) {
            if (!(error instanceof IndexFull)) throw error
            log('[libraries] a use of a copy was not recorded: the index is as large as it may be')
          }
        }
        return { ok: true, stored: false }
      }
      if (source.byteLength > MAX_LIBRARY_BYTES) return { ok: false, reason: 'too-large' }
      if (earlier === undefined && held.records.size >= MAX_LIBRARIES) return refuse(ref, 'store-full')
      const written = await writeVerified(fileOf(ref.sha256), ref.sha256, source)
      if (!written.ok) return written
      try {
        commit(setRecord(withUse({ id: ref.id, version: ref.version, sha256: ref.sha256, bytes: source.byteLength, firstFetchMs: earlier?.firstFetchMs ?? now(), usedBy: earlier?.usedBy ?? [] }, origin)))
      } catch (error) {
        if (!(error instanceof IndexFull)) throw error
        return refuse(ref, 'store-full')
      }
      return { ok: true, stored: true }
    }),
    noteUse: async (sha256, origin) => { await turn(async () => {
      const earlier = held.records.get(sha256)
      if (earlier === undefined) return
      const used = withUse(earlier, origin)
      if (used === earlier) return
      try {
        commit(setRecord(used))
      } catch (error) {
        if (!(error instanceof IndexFull)) throw error
        log('[libraries] a use of a copy was not recorded: the index is as large as it may be')
      }
    }) },
    list: () => [...held.records.values()].sort((a, b) => a.firstFetchMs - b.firstFetchMs || (a.id < b.id ? -1 : 1)),
    remove: async (sha256) => await turn(async () => {
      if (!held.records.has(sha256) && !held.inherited.includes(sha256)) return false
      const records = new Map(held.records)
      records.delete(sha256)
      const text = commit({ records, layout: withoutRepeats(held.layout, sha256), inherited: held.inherited.filter((each) => each !== sha256) })
      indexFull = false
      dropFile(sha256, text, true)
      return true
    }),
    forgetSite: async (origin, spare) => { await turn(async () => {
      const records = new Map(held.records)
      const gone: string[] = []
      let layout = held.layout
      let changed = false
      for (const [sha256, record] of held.records) {
        if (!record.usedBy.includes(origin) || spare?.has(sha256) === true) continue
        changed = true
        const usedBy = record.usedBy.filter((each) => each !== origin)
        if (usedBy.length === 0) {
          records.delete(sha256)
          gone.push(sha256)
          layout = withoutRepeats(layout, sha256)
        } else records.set(sha256, { ...record, usedBy })
      }
      if (!changed) return
      const text = commit({ records, layout, inherited: held.inherited })
      indexFull = false
      for (const sha256 of gone) dropFile(sha256, text, false)
    }) },
    status
  }
}
