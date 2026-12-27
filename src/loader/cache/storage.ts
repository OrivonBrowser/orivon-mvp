// The loader's cache: what persists a fetched, validated bundle and its pin
// record. src/loader/README.md permits depending on src/broker/ for storage;
// src/broker/grants/grant-ledger.ts (in-memory only, no disk I/O anywhere) and
// src/broker/index.ts's CreateBrokerOptions (dial/resolve/now/fs/keychain --
// no pin- or manifest-cache member) were both checked, and neither has
// anything to call. So this interface is defined here, loader-side.
//
// The real node:fs-backed implementation is ./node-storage.ts.
//
// KEYED ON THE CANONICAL ORIGIN, not a directory name -- matching
// PinRecord.origin (pin.ts) and BrokerFs.rootFor's own shape
// (src/broker/index.ts). A real backing implementation computes whatever
// on-disk layout it needs from that origin internally, the same way
// node-adapters.ts's nodeFs hides originHash(origin) behind rootFor(origin)
// rather than exposing it to callers.

import type { PinRecord } from '../../broker/policy/pin.js'
import type { DdocDeclaration } from '../ddoc-declaration.js'
import type { UpdateCheckRecord } from '../fetch/update-check.js'
import type { UpdateOfferRecord } from '../update-offer.js'

/** A readable file: its byte length, and its bytes as a stream of chunks -- never the whole file in one buffer. */
export interface AssetStream {
  readonly byteLength: number
  readonly chunks: AsyncIterable<Uint8Array>
}

/**
 * One asset opened for serving. Every read comes from the file as it was
 * when opened, even if it is replaced on disk meanwhile. `close` releases it
 * and may be called more than once.
 */
export interface OpenedAsset {
  readonly byteLength: number
  /** Changes whenever the file's bytes may have: its size, modification time or inode. */
  readonly identity: string
  /** Bytes `start` through `end` inclusive, in bounded chunks. Throws if the file ends early. */
  read(start: number, end: number): AsyncIterable<Uint8Array>
  close(): Promise<void>
}

/** One file being written into a fetch's staging area; `id` (`<area>/<file>`) names it to `readStaged`/`commitStaged`. */
export interface StagingWriter {
  readonly id: string
  write(chunk: Uint8Array): Promise<void>
  close(): Promise<void>
}

/** A staged file made from an existing file: `linked` is whether it is a hard link to it (one file on disk) or a copy of its bytes. */
export interface StagedCopy {
  readonly id: string
  readonly linked: boolean
}

export interface LoaderStorage {
  /**
   * The raw value previously passed to writePin for this origin, or
   * undefined ONLY if this origin has genuinely never been pinned (a
   * missing file). NEVER THROWS -- same discipline pin.ts's own
   * parsePinRecord takes: a security decision must not unwind through an
   * exception. But a backend that FOUND a pin file and could not read or
   * parse it (corrupt bytes, a permissions error) must NOT also return
   * undefined -- that would be indistinguishable from "never pinned" to
   * the caller, which is wrong: index.ts's load() treats undefined as
   * fresh TOFU with zero reconsent check, and a once-pinned-then-corrupted
   * origin must instead be forced through parsePinRecord's own rejection
   * path (any non-undefined value that fails validation), landing on
   * index.ts's `pinnedHash = ''` fallback rather than skipping the check
   * entirely.
   */
  readPin(origin: string): Promise<unknown>
  /** Persists the pin record. Overwrites whatever was there before. */
  writePin(origin: string, record: PinRecord): Promise<void>
  /**
   * Persists one asset's raw fetched bytes. `path` is already a validated
   * canonical path (bundle-hash.md's rejection table has already run by the
   * time this is called) -- `/`-rooted, percent-encoded, structurally safe
   * to decode into a filename.
   */
  writeAsset(origin: string, path: string, content: Uint8Array): Promise<void>
  /**
   * Deletes every previously written asset for `origin` whose canonical path
   * is not in `keep` -- the cleanup half of an update (docs/open-questions.md
   * A58, gap 2): without this, a superseded bundle version's files
   * accumulate on disk forever, since nothing else in this interface can
   * remove what a previous write left. Called once a start has ended, by
   * `electron/restore.ts`'s `pruneRestoredApps`, never by an install: a
   * page still running the previous bundle may need its files until then.
   *
   * A no-op for an origin with nothing on disk yet (a fresh install).
   * Returns how many files it deleted.
   */
  pruneAssets(origin: string, keep: readonly string[]): Promise<number>
  /**
   * Reads back one previously-written asset's raw bytes, or undefined if the
   * content cannot be verified to still be what `writeAsset` wrote -- a path
   * never written, a file removed since, or one that failed to read. NEVER
   * THROWS, same discipline as `readPin`, but a SIMPLER contract than that
   * one: `readPin` must distinguish "never pinned" from "pinned but
   * unreadable" because `index.ts`'s TOFU-vs-reconsent branch depends on
   * which happened. Nothing downstream needs that distinction here --
   * `serve/verify.ts`'s whole-tree check denies the entire bundle on ANY
   * unreadable asset regardless of why, so every failure mode collapses to
   * the same `undefined`.
   */
  readAsset(origin: string, path: string): Promise<Uint8Array | undefined>
  /**
   * Every origin this storage holds a STRUCTURALLY VALID pin record for --
   * ADR-0007's re-verification of the cached tree needs a starting
   * list of origins to verify and serve, independent of any network fetch,
   * so a previously-installed app keeps working after a restart with no
   * connectivity (README.md's "offline first-run keeps working for
   * pre-cached apps"). A record that fails `parsePinRecord`, or whose
   * `origin` field does not re-hash to the directory it was read from, is
   * excluded rather than guessed at -- the same defence a hand-edited or
   * copied record needs as any other self-describing file this codebase
   * trusts only after checking it names its own storage location.
   */
  listPinnedOrigins(): Promise<readonly string[]>
  /** The pins `listPinnedOrigins` finds, each read and parsed once and handed back whole: the restore at a start reads every one of them next. */
  listPinned(): Promise<readonly PinRecord[]>
  /**
   * How many more bytes a download may stage: what the disk has free, less
   * what is left for the computer itself. `Infinity` where that cannot be
   * read, and then a full disk fails the write. NEVER THROWS.
   */
  room(): Promise<number>
  /**
   * STAGING: where a bundle's bytes wait between being fetched and being
   * installed, so no asset is ever held whole in memory and nothing
   * `readAsset` serves changes before `commitStaged`. Every fetch of an
   * origin stages into an area of its own, so two fetches of one origin at
   * once never see, replace or delete each other's files; an area lasts
   * until its owner ends it with `clearStaging`.
   *
   * Opens a new, empty staging area for one fetch of `origin` and returns its
   * name, after removing the areas an earlier run left behind (`sweepStaging`).
   */
  beginStaging(origin: string): Promise<string>
  /** Opens a new, empty staged file in `area`; throws for an area `beginStaging` did not issue or `clearStaging` has ended. */
  openStaged(origin: string, area: string): Promise<StagingWriter>
  /** Removes one staged file that will not be committed; a no-op when `id` names none. */
  discardStaged(origin: string, id: string): Promise<void>
  /** A closed staged file's bytes, or undefined if `id` names none. Never throws. */
  readStaged(origin: string, id: string): Promise<AssetStream | undefined>
  /**
   * Moves a staged file into place as the asset at canonical `path`, in one
   * atomic rename: a reader sees the old bytes or the new ones, never a
   * partial file, and a crash leaves one or the other.
   */
  commitStaged(origin: string, id: string, path: string): Promise<void>
  /**
   * Stages a file with the bytes of the regular file at `from`, in `area`: a hard link where the filesystem allows
   * one and a copy where it does not. Nothing is ever written through the link; a staged file is only renamed into
   * place or deleted. Absent in a storage that cannot, and the caller then fetches the file instead.
   */
  stageCopy?(origin: string, area: string, from: string): Promise<StagedCopy>
  /**
   * Replaces the pinned file at `path` with a hard link to the file at `from`, atomically, when the pinned file is
   * still the one `identity` names (an install that replaced it meanwhile is left alone). False when the link could
   * not be made or the file changed: the pinned file is then as it was. Absent in a storage that cannot link.
   */
  linkAsset?(origin: string, path: string, from: string, identity: string): Promise<boolean>
  /** Ends `area` and deletes every file left in it (a no-op when there is none). Other areas of `origin` are untouched. */
  clearStaging(origin: string, area: string): Promise<void>
  /**
   * Deletes the staging areas of `origin` that no fetch in this process holds:
   * what a crash left behind. Safe at any time, since an area `beginStaging`
   * issued and `clearStaging` has not ended is never touched.
   */
  sweepStaging(origin: string): Promise<void>
  /** `readAsset`'s streaming form, same never-throws, undefined-on-anything contract. */
  readAssetStream(origin: string, path: string): Promise<AssetStream | undefined>
  /** Opens an asset for serving a byte range of it; same never-throws, undefined-on-anything contract. */
  openAsset(origin: string, path: string): Promise<OpenedAsset | undefined>
  /**
   * The raw value last passed to `writeUpdateCheck` for `origin`, or
   * undefined when there is none or it cannot be read. Never throws; the
   * caller parses it (`update-check.ts`), since the file is as untrusted as
   * any other on disk.
   */
  readUpdateCheck(origin: string): Promise<unknown>
  /** Persists `origin`'s last update check, outside `code/`; `undefined` deletes it. */
  writeUpdateCheck(origin: string, record: UpdateCheckRecord | undefined): Promise<void>
  /** The raw value last passed to `writeUpdateOffer` for `origin`, or undefined; never throws, and the caller parses it (`../update-offer.ts`). */
  readUpdateOffer(origin: string): Promise<unknown>
  /** Persists the update offers `origin` was asked not to raise again, outside `code/`; `undefined` deletes the file. */
  writeUpdateOffer(origin: string, record: UpdateOfferRecord | undefined): Promise<void>
  /**
   * The raw value last passed to `writeDdoc` for `origin`, or undefined when
   * there is none or it cannot be read. Never throws; the caller parses it
   * (`ddoc-declaration.ts`), since the file is as untrusted as any other on disk.
   */
  /** The consent of an app whose pin has not landed (`../pending-consent.ts`), or `undefined`. */
  readPending(origin: string): Promise<unknown>
  /** Writes the record, or deletes it when `record` is undefined. */
  writePending(origin: string, record: object | undefined): Promise<void>
  /** Every origin that holds a pending record. */
  listPendingOrigins(): Promise<readonly string[]>
  readDdoc(origin: string): Promise<unknown>
  /** Persists the hash tree `origin` published with its pinned bundle, outside `code/`; `undefined` deletes it. */
  writeDdoc(origin: string, declaration: DdocDeclaration | undefined): Promise<void>
  /**
   * Whether `origin`'s files failed their whole-tree check when it first answered a request in some run, so the next
   * start must verify them in full before serving it (`../electron/serve.ts`). False when no mark is there or it
   * cannot be read; never throws.
   */
  readFullCheckMark(origin: string): Promise<boolean>
  /** Leaves the mark (`marked`) or clears it, outside `code/`. */
  writeFullCheckMark(origin: string, marked: boolean): Promise<void>
}

/**
 * The app's on-disk root directory name (A22, security-model.md T13b):
 * `sha256(canonical_origin)`, lowercase hex, single-case -- load-bearing for
 * policy/paths.ts's case-SENSITIVE confinement comparison. Re-exported from
 * src/broker/grants/origin-hash.ts's `originHash` rather than a second
 * implementation (code-guidelines.md Rule 3) -- that file's own header
 * explains why the construction lives beside its other caller
 * (`partitionFor`) rather than in policy/, and it is the one definition A22
 * requires every future consumer share.
 *
 * Verified against an independent sha256 computation in storage.test.ts,
 * not merely assumed correct because the import compiles.
 */
export { originHash as appRootDirectoryName } from '../../broker/grants/origin-hash.js'

/** The staging area a staged file lives in: its id is `<area>/<file>`. */
function stagingAreaOf (id: string): string {
  return id.split('/')[0] ?? ''
}

/** Ends the staging area one fetch's staged files sit in -- after they are committed or when they are discarded. */
export async function clearStagingOf (storage: LoaderStorage, origin: string, entries: readonly { readonly staged: string }[]): Promise<void> {
  const first = entries[0]
  if (first !== undefined) await storage.clearStaging(origin, stagingAreaOf(first.staged))
}
