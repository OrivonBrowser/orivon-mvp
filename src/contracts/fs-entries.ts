// What `stat` and a listing answer, on the app's own files and on a picked folder alike.

export interface FileStat {
  size: number
  isFile: boolean
  isDirectory: boolean
  mtimeMs: number
  /**
   * The permission bits (0o777 at most), on the app's own files and folders only: never on anything the user picked,
   * and `undefined` on a browser without it. Windows has no such bits: it answers 0o666 for a file that can be
   * written and 0o777 for a folder, whatever `chmod` set.
   */
  mode?: number
}

/**
 * One entry of a listing that says what each entry is (`readdir` with `kinds: true`), the two flags as `FileStat` has
 * them. Both are false for anything that is neither: a socket or a device, or a symbolic link on the disk that `stat`
 * would not answer for (one that leads outside the folder, or nowhere). A link that stays inside has the kind of what
 * it leads to, as `stat` says it.
 *
 * A browser without this option ignores it and answers the names as strings, so an app that reads an entry checks
 * `typeof entry !== 'string'` first.
 */
export interface DirectoryEntry {
  name: string
  isFile: boolean
  isDirectory: boolean
}
