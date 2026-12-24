// The shapes of `DirectoryHandle`'s control-channel payloads, split from ./ipc-validation.ts by concern.

/**
 * `DirectoryHandle`'s own nine-method wire payloads (A195), each carrying
 * the picked folder's handle `id` alongside whatever `path` its
 * `contracts/handles.ts` signature already takes. `path` is OPTIONAL only on
 * `fs.dirReaddir`/`fs.dirStat` -- `DirectoryHandle.readdir`/`stat` omitting
 * it targets the root itself (that interface's own doc comment); every other
 * member requires one, matching its signature exactly.
 */
export interface FsDirPathOptionalParams { readonly id: string, readonly path?: string, readonly kinds?: boolean }
export interface FsDirPathRequiredParams { readonly id: string, readonly path: string }
/** Shared by fs.dirMkdir and fs.dirRm -- both take a path and an optional recursive flag, mirroring FsPathWithRecursiveParams one layer up. */
export interface FsDirPathWithRecursiveParams { readonly id: string, readonly path: string, readonly recursive?: boolean }
export interface FsDirRenameParams { readonly id: string, readonly from: string, readonly to: string }
export interface FsDirWriteFileParams { readonly id: string, readonly path: string, readonly data: Uint8Array }
export interface FsDirOpenParams { readonly id: string, readonly path: string, readonly flags: string }
/** Shared by fs.dirReaddir and fs.dirStat -- `path` optional, matching `DirectoryHandle.readdir`/`stat` (contracts/handles.ts). */
export function isFsDirPathOptionalParams (payload: unknown): payload is FsDirPathOptionalParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { id, path, kinds } = payload as { id?: unknown, path?: unknown, kinds?: unknown }
  return typeof id === 'string' && (path === undefined || typeof path === 'string') && (kinds === undefined || typeof kinds === 'boolean')
}

/** fs.dirReadFile -- `path` required, unlike the optional-path pair above. */
export function isFsDirPathRequiredParams (payload: unknown): payload is FsDirPathRequiredParams {
  return typeof payload === 'object' && payload !== null &&
    typeof (payload as { id?: unknown }).id === 'string' &&
    typeof (payload as { path?: unknown }).path === 'string'
}

/** Shared by fs.dirMkdir and fs.dirRm, `recursive` optional -- FsPathWithRecursiveParams's own reasoning, one layer down. */
export function isFsDirPathWithRecursiveParams (payload: unknown): payload is FsDirPathWithRecursiveParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { id, path, recursive } = payload as { id?: unknown, path?: unknown, recursive?: unknown }
  return typeof id === 'string' && typeof path === 'string' &&
    (recursive === undefined || typeof recursive === 'boolean')
}

export function isFsDirRenameParams (payload: unknown): payload is FsDirRenameParams {
  return typeof payload === 'object' && payload !== null &&
    typeof (payload as { id?: unknown }).id === 'string' &&
    typeof (payload as { from?: unknown }).from === 'string' &&
    typeof (payload as { to?: unknown }).to === 'string'
}

export function isFsDirWriteFileParams (payload: unknown): payload is FsDirWriteFileParams {
  return typeof payload === 'object' && payload !== null &&
    typeof (payload as { id?: unknown }).id === 'string' &&
    typeof (payload as { path?: unknown }).path === 'string' &&
    (payload as { data?: unknown }).data instanceof Uint8Array
}

export function isFsDirOpenParams (payload: unknown): payload is FsDirOpenParams {
  return typeof payload === 'object' && payload !== null &&
    typeof (payload as { id?: unknown }).id === 'string' &&
    typeof (payload as { path?: unknown }).path === 'string' &&
    typeof (payload as { flags?: unknown }).flags === 'string'
}

export interface FsDirWatchParams { readonly id: string, readonly path?: string, readonly recursive?: boolean }
export function isFsDirWatchParams (payload: unknown): payload is FsDirWatchParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { id, path, recursive } = payload as { id?: unknown, path?: unknown, recursive?: unknown }
  return typeof id === 'string' && (path === undefined || typeof path === 'string') && (recursive === undefined || typeof recursive === 'boolean')
}

/** fs.watchNext: `end` waits for the watch to be over and takes none of its changes. */
export interface FsWatchNextParams { readonly id: string, readonly end?: boolean }
export function isFsWatchNextParams (payload: unknown): payload is FsWatchNextParams {
  if (typeof payload !== 'object' || payload === null) return false
  const { id, end } = payload as { id?: unknown, end?: unknown }
  return typeof id === 'string' && (end === undefined || typeof end === 'boolean')
}
