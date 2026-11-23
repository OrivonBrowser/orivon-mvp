// What a folder of a protocol's content holds, as a reader that has to reach every file is told: the names, each typed, and the bounds an answer keeps.

/** The most entries one answer lists; a folder with more says so, and the reader decides what that means. */
export const MAX_FOLDER_ENTRIES = 1000
/** The longest name an answer carries whole: a longer one is cut and listed as neither file nor folder, since a cut name names nothing. */
export const MAX_FOLDER_NAME = 1024

/** One name in a folder: a file with the size its own node states, a folder, or something that is neither (a node no file can be read from). */
export interface FolderEntry {
  readonly name: string
  readonly kind: 'file' | 'folder' | 'other'
  readonly size: number
}

/** What a path of the content is and how large, answered from the node the path ends at and nothing deeper: a file's size is the one its own node states, a folder's is its cumulative size (its own block and the sizes its links state). */
export interface EntryStat {
  readonly kind: 'file' | 'directory'
  readonly size: number
}

/** What a path of the content holds: a file, or a folder with the entries up to `MAX_FOLDER_ENTRIES`, and whether the folder has more than that. */
export interface FolderEntries {
  readonly kind: 'file' | 'folder'
  readonly entries: readonly FolderEntry[]
  readonly more: boolean
}
