// What the node's page keeps its files in, as the page-side filesystem asks for it: files addressed by a confined path (segments joined by `/`, `''` for the
// root), opened for positional reads and writes. The real one is the origin's private file system, run inside a Worker (`opfs-backend.ts`); the page reaches
// it over messages (`rpc.ts`), and the tests use a map.

import type { OrivonErrorCode } from '../../../../contracts/index.js'

export interface BackendStat {
  readonly size: number
  readonly isFile: boolean
  readonly isDirectory: boolean
  readonly mtimeMs: number
}

export interface OpenMode {
  readonly create: boolean
  /** Fails with `exists` when the file is already there; only with `create`. */
  readonly exclusive: boolean
  readonly truncate: boolean
}

export interface BackendFile {
  /** Up to `length` bytes from `position`; fewer at the end of the file. */
  read: (position: number, length: number) => Promise<Uint8Array>
  /** Bytes written. */
  write: (position: number, data: Uint8Array) => Promise<number>
  size: () => Promise<number>
  truncate: (length: number) => Promise<void>
  flush: () => Promise<void>
  close: () => Promise<void>
}

export interface FileBackend {
  open: (path: string, mode: OpenMode) => Promise<BackendFile>
  stat: (path: string) => Promise<BackendStat>
  readdir: (path: string) => Promise<string[]>
  mkdir: (path: string, recursive: boolean) => Promise<void>
  remove: (path: string, recursive: boolean) => Promise<void>
  rename: (from: string, to: string) => Promise<void>
}

/** A backend's refusal, with the code the page-side filesystem reports it as. */
export class BackendError extends Error {
  constructor (readonly code: OrivonErrorCode, message: string) {
    super(message)
    this.name = 'BackendError'
  }
}
