// Hearing the changes of a folder the person picked (`DirectoryHandle.watch`,
// ./handles.js).

import type { Handle } from './handles.js'

/**
 * One change seen in a watched folder. It says where to look, not what
 * happened: several quick changes of one path arrive as one, and the app reads
 * the folder again to learn what is there now.
 */
export interface FolderChange {
  /**
   * - `'entry'`: a name appeared, went away or was renamed.
   * - `'content'`: a file's bytes, size or dates changed.
   * - `'missed'`: more changed than could be kept. Everything under `path`
   *   has to be looked at again.
   */
  readonly kind: 'entry' | 'content' | 'missed'
  /** Inside the watched folder, with `/` between names on every system; `'.'` is the folder itself. */
  readonly path: string
}

/**
 * A watch on a picked folder. The app's own writes are heard as other
 * programs' are. Closing it, or the folder's own handle, ends `changes`; so
 * does the folder going away, after a last `'entry'` for `'.'`.
 *
 * A symbolic link inside the folder is never followed, and a change behind one
 * is not heard. Changes on a network drive made by another computer may not be
 * heard at all: that is the system's limit, and nothing here can tell.
 */
export interface FolderWatch extends Handle {
  /** Read slowly, it keeps each changed path once and, past a bound, one `'missed'`. */
  readonly changes: ReadableStream<FolderChange>
}

/** `DirectoryHandle.watch`'s argument. */
export interface FolderWatchOptions {
  /** The folder to watch, inside the picked one; the picked one itself when left out. */
  readonly path?: string
  /** Default false: the entries of the one folder. `true` also hears every folder below it, those made later included. */
  readonly recursive?: boolean
}
