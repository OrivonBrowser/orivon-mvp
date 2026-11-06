// What a scan finds and what the gate answers a caller. A finding names a kind, a path inside the site and a short fixed reason; it never holds
// the bytes it matched, so nothing built from one (the sheet, the caller's answer, the report) can leak a secret.

export type FindingKind =
  | 'secret'
  | 'location'
  | 'image-metadata'
  | 'source-map'
  | 'other-server'
  /** A bound was reached: what the scan did not read is unchecked. */
  | 'limit'
  /** A file or folder the scan could not read or could not name. */
  | 'unreadable'

/** `block` findings stop a publish until the person answers; `warn` ones are told to the caller and to the person on the sheet when one opens. */
export type Severity = 'block' | 'warn'

export interface Finding {
  readonly kind: FindingKind
  readonly severity: Severity
  /** The file or folder inside the site, without a leading slash; empty for the whole site. */
  readonly path: string
  /** A fixed sentence about what was found, safe to show: no matched text. */
  readonly reason: string
  /** The line of a text file the finding is on. */
  readonly line?: number
}

export const BLOCKING_KINDS: readonly FindingKind[] = ['secret', 'location', 'image-metadata', 'source-map', 'limit', 'unreadable']

/** What one scan read. */
export interface ScanReport {
  readonly findings: readonly Finding[]
  readonly files: number
  readonly folders: number
  readonly bytes: number
  readonly ms: number
  /** Findings beyond `MAX_FINDINGS` that were dropped. */
  readonly omitted: number
}

/** A reply of the host's folder read, as the scan needs it. */
export type FolderAnswer =
  | { readonly ok: true, readonly kind: 'file' | 'folder', readonly entries: readonly FolderListing[], readonly more: boolean }
  | { readonly ok: false, readonly failure: ReadFailure }

export interface FolderListing {
  readonly name: string
  readonly kind: 'file' | 'folder' | 'other'
  readonly size: number
}

export type FileAnswer =
  | { readonly ok: true, readonly bytes: Uint8Array }
  | { readonly ok: false, readonly failure: ReadFailure }

export type ReadFailure = 'refused' | 'limit' | 'unavailable' | 'unverifiable' | 'not-found' | 'cancelled'

/** How the scan reads the content: the folder at a path, and one file. Paths have no leading slash; the root folder is the empty string. */
export interface ScanSource {
  readonly folder: (path: string, signal: AbortSignal) => Promise<FolderAnswer>
  readonly file: (path: string, signal: AbortSignal) => Promise<FileAnswer>
}
