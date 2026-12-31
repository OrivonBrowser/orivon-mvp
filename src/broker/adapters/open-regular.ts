// Opening a file at a path an app named. A named pipe opens only once another program opens its other end, and that wait
// holds one of the few threads every file call shares (or, for a blocking call, the main thread): so it is opened without
// waiting, and anything that is not a file or a folder is refused before a byte moves. No Electron.

import { closeSync, constants, fstatSync, openSync } from 'node:fs'
import type { Stats } from 'node:fs'
import { open } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { fail } from '../errors.js'

const { O_APPEND, O_CREAT, O_EXCL, O_RDONLY, O_RDWR, O_SYNC, O_TRUNC, O_WRONLY } = constants

/** Node's flag strings as the numbers that take one more flag. */
const NUMERIC: Readonly<Record<string, number>> = {
  r: O_RDONLY,
  'r+': O_RDWR,
  rs: O_RDONLY | O_SYNC,
  'rs+': O_RDWR | O_SYNC,
  w: O_TRUNC | O_CREAT | O_WRONLY,
  wx: O_TRUNC | O_CREAT | O_WRONLY | O_EXCL,
  'w+': O_TRUNC | O_CREAT | O_RDWR,
  'wx+': O_TRUNC | O_CREAT | O_RDWR | O_EXCL,
  a: O_APPEND | O_CREAT | O_WRONLY,
  ax: O_APPEND | O_CREAT | O_WRONLY | O_EXCL,
  'a+': O_APPEND | O_CREAT | O_RDWR,
  'ax+': O_APPEND | O_CREAT | O_RDWR | O_EXCL
}

/** Windows has no flag for it, and no named pipe in a folder. */
function withoutWaiting (flags: string): string | number {
  const numeric = NUMERIC[flags]
  return constants.O_NONBLOCK === undefined || numeric === undefined ? flags : numeric | constants.O_NONBLOCK
}

function assertFileOrFolder (stats: Stats): void {
  if (!stats.isFile() && !stats.isDirectory()) throw fail('invalid', 'that is not a regular file')
}

export async function openRegular (path: string, flags: string): Promise<FileHandle> {
  // What an exclusive create made is a file, and nothing that was there before.
  return flags.includes('x') ? await open(path, withoutWaiting(flags)) : (await openSized(path, flags)).handle
}

/** `openRegular`, with the size the file had then. */
export async function openSized (path: string, flags: string): Promise<{ handle: FileHandle, size: number }> {
  const handle = await open(path, withoutWaiting(flags))
  try {
    const stats = await handle.stat()
    assertFileOrFolder(stats)
    return { handle, size: stats.size }
  } catch (error) {
    await handle.close()
    throw error
  }
}

/** `openRegular`, blocking: the descriptor. */
export function openRegularSync (path: string, flags: string): number {
  const fd = openSync(path, withoutWaiting(flags))
  try {
    assertFileOrFolder(fstatSync(fd))
  } catch (error) {
    closeSync(fd)
    throw error
  }
  return fd
}
