// The disk the save as a folder writes to: Node's file system, behind the slice ./folder-export.ts uses. A new file is created with `wx`, which
// fails on anything already there, a link included.
import { lstat, mkdir, realpath, rm, rmdir, writeFile } from 'node:fs/promises'
import type { EntryKind, FolderFs } from './folder-export.js'

const kindOf = async (path: string): Promise<EntryKind | null> => {
  try {
    const found = await lstat(path)
    return found.isSymbolicLink() ? 'link' : found.isDirectory() ? 'directory' : found.isFile() ? 'file' : 'other'
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export const diskFs: FolderFs = {
  kindOf,
  realpath: async (path) => await realpath(path),
  makeDirectory: async (path) => { await mkdir(path) },
  writeNew: async (path, text) => { await writeFile(path, text, { encoding: 'utf8', flag: 'wx' }) },
  removeFile: async (path) => { await rm(path, { force: true }) },
  removeDirectory: async (path) => { await rmdir(path) }
}
