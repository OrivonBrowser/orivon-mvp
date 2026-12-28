// A picked folder is checked by path and then opened by path, on a thread. A rename is the one call that can put a
// link where a checked path was, so no rename runs beside another call on a folder that holds, or lies in, its own.

import { isAbsolute, relative, sep } from 'node:path'
import { fail } from '../errors.js'

/** How long a rename waits for the calls before it: one on a pipe or on a drive that has gone may never return. */
export const RENAME_WAIT_MS = 60_000

/** `turn`, or a refusal once it has been waited for long enough. */
async function waitedFor (turn: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooLong = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => { reject(fail('unavailable', 'another call on this folder has not returned, so nothing was renamed')) }, RENAME_WAIT_MS)
  })
  try {
    await Promise.race([turn, tooLong])
  } finally {
    clearTimeout(timer)
  }
}

function holds (folder: string, other: string): boolean {
  const way = relative(folder, other)
  return way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way)
}

export type FolderGate = <T>(root: string, renames: boolean, work: () => Promise<T>) => Promise<T>

/** Calls run side by side; a rename waits (not for ever) for those before it, and those after it wait for the rename. */
export function createFolderGate (): FolderGate {
  const running = new Set<{ readonly root: string, readonly renames: boolean, readonly done: Promise<void> }>()
  return async <T>(root: string, renames: boolean, work: () => Promise<T>): Promise<T> => {
    const before = [...running].filter((other) => (renames || other.renames) && (holds(root, other.root) || holds(other.root, root)))
    const turn = Promise.all(before.map(async (other) => { await other.done }))
    const result = (renames && before.length > 0 ? waitedFor(turn) : turn).then(work)
    const settled = (): void => { running.delete(entry) }
    const entry = { root, renames, done: result.then(settled, settled) }
    running.add(entry)
    return await result
  }
}
