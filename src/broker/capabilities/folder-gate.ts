// A picked folder is checked by path and then opened by path, on a thread. A rename is the one call that can put a
// link where a checked path was, so no rename runs beside another call on a folder that holds, or lies in, its own.

import { isAbsolute, relative, sep } from 'node:path'

function holds (folder: string, other: string): boolean {
  const way = relative(folder, other)
  return way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way)
}

export type FolderGate = <T>(root: string, renames: boolean, work: () => Promise<T>) => Promise<T>

/** Calls run side by side; a rename waits for those before it, and those after it wait for the rename. */
export function createFolderGate (): FolderGate {
  const running = new Set<{ readonly root: string, readonly renames: boolean, readonly done: Promise<void> }>()
  return async <T>(root: string, renames: boolean, work: () => Promise<T>): Promise<T> => {
    const before = [...running].filter((other) => (renames || other.renames) && (holds(root, other.root) || holds(other.root, root)))
    const result = Promise.all(before.map(async (other) => { await other.done })).then(work)
    const settled = (): void => { running.delete(entry) }
    const entry = { root, renames, done: result.then(settled, settled) }
    running.add(entry)
    return await result
  }
}
