// The shared copies of libraries on this computer: `<root>/<sha256>.wasm` for each, and `<root>/index.json` saying what each
// is called, how long it is, when it was first kept and which sites use it. A copy is addressed by its hash and nothing
// else, and only bytes that hash to the hash asked for are ever kept, so a copy cannot be anything but the module a site
// declared. The store is a cache: removing a copy costs the sites that used it a download, never a failure.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { LIBRARY_ID_PATTERN, SHA256_PATTERN } from '../../libraries/library-ref.js'
import type { LibraryRef } from '../../libraries/library-ref.js'
import { openFile } from '../../loader/cache/node-storage.js'
import type { OpenedAsset } from '../../loader/cache/storage.js'

/** The largest module kept. */
export const MAX_LIBRARY_BYTES = 64 * 1024 * 1024
/** The most copies kept; past it a site brings its own and nothing is stored. */
export const MAX_LIBRARIES = 256
/** The most sites recorded as using one copy. */
const MAX_USED_BY = 256
const MAX_INDEX_BYTES = 4 * 1024 * 1024
const INDEX_FILE = 'index.json'
const INDEX_VERSION = 1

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
}

const isWord = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max

function recordOf (raw: unknown): LibraryRecord | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const row = raw as Partial<Record<keyof LibraryRecord, unknown>>
  const { id, version, sha256, bytes, firstFetchMs, usedBy } = row
  if (!isWord(id, 44) || !isWord(version, 64) || !LIBRARY_ID_PATTERN.test(`${id}@${version}`)) return undefined
  if (typeof sha256 !== 'string' || !SHA256_PATTERN.test(sha256)) return undefined
  if (typeof bytes !== 'number' || !Number.isInteger(bytes) || bytes < 0 || bytes > MAX_LIBRARY_BYTES) return undefined
  if (typeof firstFetchMs !== 'number' || !Number.isFinite(firstFetchMs)) return undefined
  if (!Array.isArray(usedBy) || usedBy.length > MAX_USED_BY || !usedBy.every((origin) => isWord(origin, 2048))) return undefined
  return { id, version, sha256, bytes, firstFetchMs, usedBy: [...new Set(usedBy as string[])] }
}

function readIndex (root: string, log: (message: string) => void): LibraryRecord[] {
  const path = join(root, INDEX_FILE)
  try {
    if (statSync(path).size > MAX_INDEX_BYTES) {
      log('[libraries] the index is too large to read')
      return []
    }
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { readonly version?: unknown, readonly libraries?: unknown }
    if (parsed.version !== INDEX_VERSION || !Array.isArray(parsed.libraries)) return []
    const rows = new Map<string, LibraryRecord>()
    for (const raw of parsed.libraries) {
      const record = recordOf(raw)
      if (record !== undefined && !rows.has(record.sha256) && rows.size < MAX_LIBRARIES) rows.set(record.sha256, record)
    }
    return [...rows.values()]
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`[libraries] the index could not be read: ${String(error)}`)
    return []
  }
}

/** Removes half-written files and copies the index does not name, which only a crash leaves behind. */
function sweep (root: string, held: ReadonlySet<string>): void {
  for (const name of readdirSync(root)) {
    const copy = /^([0-9a-f]{64})\.wasm$/.exec(name)
    if (name.endsWith('.tmp') || (copy?.[1] !== undefined && !held.has(copy[1]))) rmSync(join(root, name), { force: true })
  }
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
  const records = new Map<string, LibraryRecord>(readIndex(root, log).map((record) => [record.sha256, record]))
  sweep(root, new Set(records.keys()))

  const fileOf = (sha256: string): string => join(root, `${sha256}.wasm`)
  const persist = (): void => {
    writeFileAtomic(join(root, INDEX_FILE), JSON.stringify({ version: INDEX_VERSION, libraries: [...records.values()] }), 0o600)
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
      if (held === undefined && records.size >= MAX_LIBRARIES) return { ok: false, reason: 'store-full' }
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
      rmSync(fileOf(sha256), { force: true })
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
          rmSync(fileOf(sha256), { force: true })
        } else records.set(sha256, { ...record, usedBy })
        changed = true
      }
      if (changed) persist()
    }) }
  }
}
