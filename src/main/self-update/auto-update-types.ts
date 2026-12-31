// The pieces of an automatic update and what each owes the others: the reader gets a signed release from a source, the
// installer replaces this copy, and ./auto-update.ts decides when. Types only.

/** Where a release is read from: the name `latest.orivonstack.eth`, proved and read by Orivon itself, or GitHub. */
export type UpdateSource = 'name' | 'github'

/** One package of a release, as its signed list names it. */
export interface PackageFile {
  readonly name: string
  readonly size: number
  /** 64 lowercase hex digits. */
  readonly sha256: string
}

/** A release whose list of packages one of the built-in keys signed. Nothing else is ever installed. */
export interface SignedRelease {
  /** Without a leading `v`. */
  readonly version: string
  readonly files: readonly PackageFile[]
  /** The exact bytes that were signed, and the base64 signature over them: kept beside the package, checked again before an install. */
  readonly list: Uint8Array
  readonly signature: string
  readonly source: UpdateSource
}

/**
 * What a source answered. `none`: it was reached and has no signed release (`unsigned` names a full release that is out but
 * not signed yet, with when it was published, where the source can tell). `failed`: it could not be reached, proved or
 * believed; `why` is for the log and a report.
 */
export type SourceAnswer =
  | { readonly kind: 'release', readonly release: SignedRelease, readonly publishedAt?: number }
  | { readonly kind: 'none', readonly unsigned?: { readonly version: string, readonly publishedAt?: number } }
  | { readonly kind: 'failed', readonly why: string }

export interface DownloadProgress {
  readonly received: number
  readonly total: number
}

/** ./release-reader.ts */
export interface ReleaseReader {
  /** Never rejects. */
  readonly read: (source: UpdateSource) => Promise<SourceAnswer>
  /**
   * The path of `file`, checked against its signed size and hash, in `dir`. Goes on from what an earlier, interrupted call
   * left there, whichever source that one read. Rejects with a sentence for the log; a file that fails its check is removed.
   */
  readonly download: (release: SignedRelease, file: PackageFile, dir: string, progress: (at: DownloadProgress) => void, signal: AbortSignal) => Promise<string>
}

/** How this copy was installed, for the ways that can be replaced without asking the person. */
export type InstallKind = 'appimage' | 'unpacked' | 'deb' | 'nsis' | 'mac'

/** Whether this copy can replace itself. `store`, `source` and `managed` copies are updated by something else, so they are not a fault. */
export type Ability =
  | { readonly ok: true, readonly kind: InstallKind, /** The package of `version` that replaces this copy. */ readonly packageName: (version: string) => string }
  | { readonly ok: false, readonly reason: 'store' | 'source' | 'managed' | 'not-writable' | 'unsupported', /** A sentence for the person. */ readonly words: string }

/** An update that is downloaded, checked and made ready: closing the browser installs it. */
export interface ReadyUpdate {
  readonly version: string
  readonly kind: InstallKind
  /** Installs of this version that were started and did not take: the browser started again and is still older. */
  readonly attempts: number
}

/** ./installer.ts */
export interface UpdateInstaller {
  readonly ability: () => Promise<Ability>
  /** The folder a download goes to: shared by every profile of this install. */
  readonly downloadDir: string
  /** Takes the one lock on updating this install, so one profile's browser at a time downloads; null when another holds it. The return gives it back. */
  readonly claim: () => (() => void) | null
  /** Makes the checked package at `path` ready. Slow work happens here, so that closing the browser is quick. Rejects with a sentence for the log, leaving this copy as it was. */
  readonly prepare: (release: SignedRelease, path: string) => Promise<ReadyUpdate>
  /** The update waiting to be installed, this run's or an earlier one's, or null. */
  readonly ready: () => ReadyUpdate | null
  /** Forgets the update that waits and removes its files. */
  readonly discard: () => Promise<void>
  /** Whether another process of this install is open, another profile's or a private session's: the update then waits for the last of them. */
  readonly othersOpen: () => boolean
  /** Closes the browser, installs the update that waits and starts the new version with the same windows. Does nothing when a page keeps the browser open. */
  readonly restartNow: () => void
}

/** An update that could not be installed after this many starts is handed to the person instead. */
export const MAX_INSTALL_ATTEMPTS = 2
