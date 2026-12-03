// The shared copies of libraries on this computer: `<root>/<sha256>.wasm` for each, and `<root>/index.json` saying what each
// is called, how long it is, when it was first kept and which sites use it (`library-index.ts` reads and writes it). A copy is addressed by
// its hash and nothing else, and only bytes that hash to the hash asked for are ever kept, so a copy cannot be anything but the module a site
// declared. The store is a cache: removing a copy costs the sites that used it a download, never a failure. It removes no file it cannot account
// for: an index it cannot read as a whole is left as it is and nothing is swept or kept, and a copy that any part of the index or an integration
// record names is not removed (`library-sweep.ts`).
import { lstatSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import type { LibraryRef } from '../../integrations/library-ref.js'
import { openFile } from '../../loader/cache/node-storage.js'
import type { OpenedAsset } from '../../loader/cache/storage.js'
import type { NewProblem } from '../diagnostics/problem-notes.js'
import { MAX_FILE_BYTES } from '../integrations/stored-file.js'
import { dropKept } from '../integrations/kept-list.js'
import type { KeptLayout } from '../integrations/kept-list.js'
import { writeVerified } from './copy-file.js'
import type { ByteSource } from './copy-file.js'
import { namesIn } from './hash-names.js'
import type { Names } from './hash-names.js'
import { planForget } from './library-forget.js'
import { INDEX_FILE, MAX_LIBRARIES, MAX_LIBRARY_BYTES, MAX_USED_BY, composeIndex, hasUnknownKeys, listedHashes, readIndex, readableKept, withoutRepeats } from './library-index.js'
import { fullProblem, keptWithoutSiteProblem, protectProblem, refusalProblem, sparedProblem, startProblems, unlistedRemovedProblem, unusableProblem, useProblem } from './library-problems.js'
import { COPY_FILE, codeOf, doubtWords, hasCopyOfIndex, indexDoubts, plainRepeatOf, recordsDoubt, removeFile, sweep } from './library-sweep.js'
import type { Doubt, Swept } from './library-sweep.js'

export { MAX_LIBRARIES, MAX_LIBRARY_BYTES }
export type { ByteSource }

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

export type KeepResult =
  /** `stored` is false when the copy was held already, and only this use was recorded. */
  | { readonly ok: true, readonly stored: boolean }
  /** `blocked`: the index could not be read as a whole and nothing is written. `store-full`: the store holds as many copies as it keeps, or its index would pass the size read. */
  | { readonly ok: false, readonly reason: 'hash-mismatch' | 'not-wasm' | 'too-large' | 'store-full' | 'blocked' | 'failed' }

/** Why no new copy is kept: `count` the store holds as many as it keeps; `size` its index is within reach of the size this build reads. */
export type FullBy = 'count' | 'size'

/** The copies in the folder that the list does not show, and the space they take. */
export interface Unlisted {
  readonly count: number
  readonly bytes: number
}

/** What removing the copies the list does not show did: `failed` is the ones the folder would not let go. `not-written`: the index could not be written without them. */
export type UnlistedRemoval =
  | { readonly ok: true, readonly removed: number, readonly failed: number }
  | { readonly ok: false, readonly reason: 'blocked' | 'not-written' }

/** How the store stands, for the Libraries page and the report. */
export interface LibraryStatus {
  /** The index could not be read as a whole: it is left as it is, and nothing is kept, listed or removed. */
  readonly blocked: boolean
  /** Why no new copy is kept, when none is. */
  readonly full: FullBy | null
  /** The entries of the index kept as written, which this build does not read. */
  readonly kept: number
  /** The copies the list did not show at start that were left in place. */
  readonly leftInPlace: number
  /** Of those, the ones left only because something was in doubt. */
  readonly byDoubt: number
  /** What was in doubt at start, so that no copy was removed unasked. */
  readonly doubts: readonly Doubt[]
  /** The copies in the folder that the list does not show now. */
  readonly unlisted: Unlisted
}

export interface LibraryStore {
  /** The copy with this hash, opened for reading; undefined when none is held, its file is not the size recorded, or it was found not to hash to its name. */
  open: (sha256: string) => Promise<OpenedAsset | undefined>
  /** The file of the copy with this hash, for a pinned file to be linked to; undefined when none is held or it is not usable, as for `open`. */
  pathOf: (sha256: string) => string | undefined
  /** Keeps the bytes of `source` as the copy `ref` names, for the site at `origin`, when they hash to `ref.sha256`; they replace a held copy that was found not to. */
  keep: (ref: LibraryRef, origin: string, source: ByteSource) => Promise<KeepResult>
  /** Records that the site at `origin` was served the copy with this hash. A copy not held is ignored. */
  noteUse: (sha256: string, origin: string) => Promise<void>
  /**
   * Says a held copy was read to its end and does not hash to its name: it is served and linked no more until bytes that do replace it. The entry, its repeats and the keys
   * it holds, and the file, stay as they are: only the person removes a copy. Nothing is held about it past this run, so the next start checks it again. `identity` is the
   * one `open` gave for the file that was hashed; when the file is another now, because bytes that hash replaced it meanwhile, nothing is marked.
   */
  markUnusable: (sha256: string, identity: string) => Promise<void>
  /** Whether the copy held for this hash cannot be used now: found not to hash to its name, its file gone, or its file not the size recorded. False when none is held. */
  isUnusable: (sha256: string) => boolean
  /** Every copy, oldest first. */
  list: () => readonly LibraryRecord[]
  /**
   * Removes a copy the person asked to remove: its entry, every repeat of the entry, and its file unless the index still names it; false when none was held or inherited.
   * Rejects, having changed nothing, when the index cannot be written.
   */
  remove: (sha256: string) => Promise<boolean>
  /**
   * Removes every copy in the folder that the list does not show, and the hashes of them in the inherited list: the person's choice, never made by the store. `blocked`
   * when the index could not be read, since nothing is then written or removed.
   */
  removeUnlisted: () => Promise<UnlistedRemoval>
  /**
   * Takes a deleted site out of every entry's users; a copy no other entry's site uses is removed with it only when nothing is in doubt and the list did not inherit it
   * (`library-sweep.ts`), and otherwise stays in the folder, unlisted. The copies in `spare` (by hash) stay in use by the site: a library of it is still installed.
   * When the index has no room for the protection the change needs, the site still leaves every entry and the entries only it used stay, with no site, their copies
   * listed; it rejects with `NoRoomToProtect`, having changed nothing and said so, only when that cannot be written either.
   */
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

/** The index would pass the size this build reads. */
class IndexFull extends Error {}

/** The index would fit a change, but not the copies that change has to write into it to keep them safe. */
export class NoRoomToProtect extends Error {}

/** The room an index keeps free for one more entry before the list is called full: with less to spare, no copy is written for an entry that then would not fit. */
const ROOM_FOR_ONE = 4096

/** What the store holds in memory and has written to the index. */
interface Held {
  readonly records: ReadonlyMap<string, LibraryRecord>
  readonly layout: KeptLayout
  readonly inherited: readonly string[]
  readonly inheritedLayout: KeptLayout
}

export function createLibraryStore (options: LibraryStoreOptions): LibraryStore {
  const { root, now } = options
  const log = options.log ?? (() => {})
  const note = options.note ?? (() => {})
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const index = readIndex(root, log)
  /** An index that is not one this build can use as a whole is never written. */
  const blocked = index.state === 'unreadable'
  let swept: Swept = { leftInPlace: 0, byDoubt: 0, doubts: [] }
  try {
    swept = sweep(root, index, options.named, log)
  } catch (error) {
    log(`[libraries] the folder could not be swept (${codeOf(error)})`)
  }
  let held: Held = { records: new Map(index.records.map((record) => [record.sha256, record])), layout: index.layout, inherited: index.inherited, inheritedLayout: index.inheritedLayout }
  /** Whether the next write makes an index where none was read: the copies beside it then become the ones it inherits. */
  let fresh = index.state === 'absent'
  /** The size of the index as last read or written, and whether a write was refused for its size. */
  let indexBytes = index.bytes
  let indexFull = false
  /** The held copies found in this run not to hash to their names. */
  const unusable = new Set<string>()

  const fileOf = (sha256: string): string => join(root, `${sha256}.wasm`)
  /** The copies in the folder that no readable entry lists. */
  const unlistedCopies = (): Array<{ readonly sha256: string, readonly bytes: number }> => {
    try {
      const listed = listedHashes(held.records.keys(), held.layout)
      return readdirSync(root).flatMap((name) => {
        const sha256 = COPY_FILE.exec(name)?.[1]
        if (sha256 === undefined || listed.has(sha256)) return []
        const stat = lstatSync(join(root, name))
        return stat.isFile() ? [{ sha256, bytes: stat.size }] : []
      })
    } catch {
      return []
    }
  }
  const fullBy = (): FullBy | null => {
    if (blocked) return null
    if (held.records.size >= MAX_LIBRARIES) return 'count'
    return indexFull || indexBytes + ROOM_FOR_ONE > MAX_FILE_BYTES ? 'size' : null
  }
  const status = (): LibraryStatus => {
    const unlisted = unlistedCopies()
    return { blocked, full: fullBy(), kept: held.layout.kept.length, leftInPlace: swept.leftInPlace, byDoubt: swept.byDoubt, doubts: swept.doubts, unlisted: { count: unlisted.length, bytes: unlisted.reduce((total, copy) => total + copy.bytes, 0) } }
  }
  for (const problem of startProblems(status())) note(problem)

  /**
   * Writes the index for `next` and holds it; throws, having changed nothing, when it cannot. Returns the text written. `protect` writes the copies in the folder that
   * no entry lists into the inherited list, as a new index does, so that no later sweep takes one that something kept in the entries just dropped may have named;
   * `except` is the copy that is about to be removed, which is not protected. A change that needs the protection and whose index has no room for it is not made.
   */
  const commit = (next: Held, protect = false, except?: string): string => {
    if (blocked) throw new Error('the index could not be read and is not written over')
    const was = fullBy()
    const beside = (): string[] => readdirSync(root).flatMap((name) => COPY_FILE.exec(name)?.[1] ?? []).filter((sha256) => !next.records.has(sha256) && sha256 !== except)
    const inherited = fresh || protect ? [...new Set([...next.inherited, ...beside()])] : next.inherited
    const compose = (list: readonly string[]): ReturnType<typeof composeIndex> => composeIndex([...next.records.values()], next.layout, list, next.inheritedLayout)
    const composed = compose(inherited)
    if (Buffer.byteLength(composed.text) > MAX_FILE_BYTES) {
      if (protect && !fresh && Buffer.byteLength(compose(next.inherited).text) <= MAX_FILE_BYTES) throw new NoRoomToProtect('the index has no room for the copies the change has to protect')
      indexFull = true
      throw new IndexFull('the index would pass the size this build reads')
    }
    writeFileAtomic(join(root, INDEX_FILE), composed.text, 0o600)
    fresh = false
    indexFull = false
    indexBytes = Buffer.byteLength(composed.text)
    held = { records: next.records, layout: composed.layout, inherited, inheritedLayout: composed.inheritedLayout }
    const after = fullBy()
    if (was === null && after !== null) note(fullProblem(after, 'full-now'))
    return composed.text
  }
  /** Says, in the log and the report, that a change was refused for want of room to protect the copies beside what it would drop, and lets the refusal go on. */
  const refusedForRoom = (error: unknown): never => {
    if (error instanceof NoRoomToProtect) {
      log('[libraries] a change was not made: the list has no room to keep safe the copies beside what it would drop')
      note(protectProblem())
    }
    throw error
  }
  /**
   * A site's Delete when the list has no room to write down the copies beside what dropping its entries would take out: the site leaves every entry, and the
   * entries only it used stay with no site, so the index only shrinks, nothing is dropped and no file is removed. Their copies stay listed for the person to remove.
   * When even that cannot be written, the refusal goes on, said, and nothing was changed.
   */
  const keepWithoutSite = (origin: string, spare: ReadonlySet<string> | undefined, refused: NoRoomToProtect): void => {
    const plan = planForget(held.records, held.layout, origin, spare, true)
    if (plan === undefined) return
    try {
      commit({ records: plan.records, layout: plan.layout, inherited: held.inherited, inheritedLayout: held.inheritedLayout })
    } catch (cause) {
      log(`[libraries] the entries of a deleted site could not be kept with no site either (${codeOf(cause)})`)
      refusedForRoom(refused)
    }
    log(`[libraries] a deleted site left the list, but the list had no room to drop the entries only it used: they stay with no site (copies: ${String(plan.gone.size)})`)
    if (plan.gone.size > 0) note(keptWithoutSiteProblem(plan.gone.size))
  }
  /**
   * Removes the file of a copy the person asked to remove, once the index without it is written. It stays while the index just written still names it in any form
   * `hash-names.ts` reads (an entry kept as written, a key kept of an entry, a member of the file or the inherited list). The person asked, so a copy of the index
   * set aside, a record of the integrations and a value this build cannot read do not keep it.
   */
  const dropAsked = (sha256: string, text: string): void => {
    if (namesIn(text).hashes.has(sha256)) return
    removeFile(root, `${sha256}.wasm`, log)
  }
  const refuse = (ref: LibraryRef, reason: 'blocked' | 'store-full'): KeepResult => {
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
      return !unusable.has(record.sha256) && statSync(fileOf(record.sha256)).size === record.bytes
    } catch {
      return false
    }
  }
  const withUse = (record: LibraryRecord, origin: string): LibraryRecord =>
    record.usedBy.includes(origin) || record.usedBy.length >= MAX_USED_BY ? record : { ...record, usedBy: [...record.usedBy, origin] }
  const setRecord = (record: LibraryRecord): Held => ({ ...held, records: new Map(held.records).set(record.sha256, record) })
  /** Records a use, or says in the report that it could not be recorded because the index is as large as it may be. */
  const recordUse = (record: LibraryRecord): void => {
    try {
      commit(setRecord(record))
    } catch (error) {
      if (!(error instanceof IndexFull)) throw error
      log('[libraries] a use of a copy was not recorded: the index is as large as it may be')
      note(useProblem())
    }
  }

  return {
    open: async (sha256) => {
      const record = held.records.get(sha256)
      if (record === undefined || unusable.has(sha256)) return undefined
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
        if (used !== earlier) recordUse(used)
        return { ok: true, stored: false }
      }
      if (source.byteLength > MAX_LIBRARY_BYTES) return { ok: false, reason: 'too-large' }
      if (earlier === undefined && fullBy() !== null) return refuse(ref, 'store-full')
      const written = await writeVerified(fileOf(ref.sha256), ref.sha256, source)
      if (!written.ok) return written
      unusable.delete(ref.sha256)
      const record = withUse({ id: ref.id, version: ref.version, sha256: ref.sha256, bytes: source.byteLength, firstFetchMs: earlier?.firstFetchMs ?? now(), usedBy: earlier?.usedBy ?? [] }, origin)
      // A copy the list already has is replaced whatever the list can take: only the use may not be recorded.
      if (earlier !== undefined) {
        recordUse(record)
        return { ok: true, stored: true }
      }
      try {
        commit(setRecord(record))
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
      if (used !== earlier) recordUse(used)
    }) },
    markUnusable: async (sha256, identity) => { await turn(async () => {
      if (!held.records.has(sha256) || unusable.has(sha256)) return
      const current = await openFile(fileOf(sha256))
      await current?.close()
      if (current?.identity !== identity) return
      unusable.add(sha256)
      log('[libraries] a held copy no longer hashes to its name: it is not used until a site brings the bytes again, and nothing was removed')
      note(unusableProblem())
    }) },
    isUnusable: (sha256) => {
      const record = held.records.get(sha256)
      return record !== undefined && !intact(record)
    },
    list: () => [...held.records.values()].sort((a, b) => a.firstFetchMs - b.firstFetchMs || (a.id < b.id ? -1 : 1)),
    remove: async (sha256) => await turn(async () => {
      if (!held.records.has(sha256) && !held.inherited.includes(sha256)) return false
      const records = new Map(held.records)
      records.delete(sha256)
      const lost = held.layout.carried.has(sha256) || (readableKept(held.layout).get(sha256) ?? []).some(hasUnknownKeys)
      let text: string
      try {
        text = commit({ records, layout: withoutRepeats(held.layout, sha256), inherited: held.inherited.filter((each) => each !== sha256), inheritedLayout: dropKept<string>(held.inheritedLayout, (each) => each === sha256).layout }, lost, sha256)
      } catch (error) {
        return refusedForRoom(error)
      }
      dropAsked(sha256, text)
      return true
    }),
    removeUnlisted: async () => await turn(async () => {
      if (blocked) return { ok: false, reason: 'blocked' } as const
      const gone = new Set(unlistedCopies().map((copy) => copy.sha256))
      const present = new Set(readdirSync(root).flatMap((name) => COPY_FILE.exec(name)?.[1] ?? []))
      const kept = held.inherited.filter((each) => !gone.has(each) && present.has(each))
      // With no index there is nothing to write: the folder is all there is, and what it inherited is empty.
      if (kept.length !== held.inherited.length) {
        try {
          commit({ ...held, inherited: kept, inheritedLayout: dropKept<string>(held.inheritedLayout, (each) => gone.has(each) || !present.has(each)).layout })
        } catch (error) {
          log(`[libraries] copies the list does not show were not removed: the index could not be written without them (${codeOf(error)})`)
          note(unlistedRemovedProblem(0, 0, false))
          return { ok: false, reason: 'not-written' } as const
        }
      }
      let removed = 0
      for (const sha256 of gone) if (removeFile(root, `${sha256}.wasm`, log)) removed += 1
      const failed = gone.size - removed
      if (gone.size > 0) {
        log(`[libraries] copies the list does not show were removed by the person: ${String(removed)}${failed > 0 ? `; could not be removed: ${String(failed)}` : ''}`)
        note(unlistedRemovedProblem(removed, failed, true))
      }
      return { ok: true, removed, failed } as const
    }),
    forgetSite: async (origin, spare) => { await turn(async () => {
      const plan = planForget(held.records, held.layout, origin, spare)
      if (plan === undefined) return
      const { gone } = plan
      // Judged over the index as it stands, before this change takes out the keys and the entries it drops: they are what puts a copy in doubt.
      const doubts: Doubt[] = [...indexDoubts(held.layout, held.inheritedLayout, plainRepeatOf(gone)), ...hasCopyOfIndex(root) ? ['index-copy' as const] : []]
      let named: ReadonlySet<string> = new Set()
      if (doubts.length === 0 && gone.size > 0) {
        const found = recordsDoubt(options.named)
        if (found.doubt) doubts.push('records')
        named = found.hashes
      }
      const inherited = new Set(held.inherited)
      try {
        commit({ records: plan.records, layout: plan.layout, inherited: held.inherited, inheritedLayout: held.inheritedLayout }, plan.lost)
      } catch (error) {
        if (!(error instanceof NoRoomToProtect)) throw error
        keepWithoutSite(origin, spare, error)
        return
      }
      let byInheritance = 0
      let byRecord = 0
      for (const sha256 of gone) {
        if (doubts.length > 0) continue
        if (inherited.has(sha256)) byInheritance += 1
        else if (named.has(sha256)) byRecord += 1
        else removeFile(root, `${sha256}.wasm`, log)
      }
      const left = doubts.length > 0 ? gone.size : byInheritance + byRecord
      if (left === 0) return
      const why = [...doubts.length > 0 ? [doubtWords(doubts)] : [], ...byInheritance > 0 ? ['the list inherited them, and only the person removes those'] : [], ...byRecord > 0 ? ['a record of the integrations names them'] : []]
      log(`[libraries] copies of a deleted site left in place: ${String(left)} (${why.join('; ')})`)
      note(sparedProblem(left, doubts))
    }) },
    status
  }
}
