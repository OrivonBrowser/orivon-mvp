// What the downloads service asks of the machine it runs on; folder-runner.ts is the real one. Types only.
import type { DragSource } from './drag-source.js'

/** What the service needs from the machine it runs on. */
export interface DownloadDeps {
  /** The folder files are saved to. */
  folder: () => string
  /** The operating system's own Downloads folder, for when `folder` cannot be made. */
  fallbackFolder: () => string
  askWhere: () => boolean
  fileExists: (path: string) => boolean
  /** A path no download may be saved to even when nothing is there: a local file the person let use Orivon permissions. */
  reservedPath?: (path: string) => boolean
  /** Makes the folder when it is missing; false when it cannot be made or written. */
  ensureFolder: (dir: string) => boolean
  /** Whether files can be written into an existing folder. */
  folderWritable: (dir: string) => boolean
  openPath: (path: string) => Promise<string>
  showInFolder: (path: string) => void
  /** Hands the file to the system as a drag that starts from the page `from`; false when it could not. */
  startDrag: (path: string, from: DragSource) => boolean
  trash: (path: string) => Promise<void>
  /** Renames a file inside one folder. Throws when it cannot. */
  rename: (from: string, to: string) => void
  /** Deletes a file; nothing to delete is not an error. Throws when it cannot. */
  removeFile: (path: string) => void
  /** Asks for `url` again, as a new download, in `session`, or in the default session when none is given. */
  fetchAgain: (url: string, session?: DownloadSession) => void
  /** Whether a page's session is one other than the default: a routed app's, an embed's, a confined one. */
  isOwnSession: (session: DownloadSession) => boolean
  now: () => number
  newId: () => string
}

/** The part of a session a download can be asked for again in. */
export interface DownloadSession {
  downloadURL: (url: string) => void
}
