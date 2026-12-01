// The node:fs staging of one origin: `<origin>/staging/<area>/<file>`, one area for each fetch and one for each
// atomic write. Nothing here removes the staging folder wholesale, so what one fetch or write does to its own area
// can never reach another's (README.md's Design notes).

import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, link, lstat, mkdir, open, readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { renameOver } from './rename-over.js'
import type { StagedCopy, StagingWriter } from './storage.js'

/** Area and file names are ours alone (`randomUUID`); anything else is refused rather than joined into a path. */
const NAME = /^[0-9a-f-]{36}$/
const STAGED_ID = /^[0-9a-f-]{36}\/[0-9a-f-]{36}$/

/**
 * The areas in use in this process, by staging folder: registered before the area's folder exists and released
 * before it is deleted, so a sweep that sees an area on disk finds it here. Module state, because a second
 * storage over the same folder must not sweep what the first holds.
 */
const inUse = new Map<string, Set<string>>()

function claim (folder: string): string {
  const area = randomUUID()
  const held = inUse.get(folder) ?? new Set<string>()
  held.add(area)
  inUse.set(folder, held)
  return area
}

function release (folder: string, area: string): void {
  const held = inUse.get(folder)
  held?.delete(area)
  if (held?.size === 0) inUse.delete(folder)
}

const isHeld = (folder: string, area: string): boolean => inUse.get(folder)?.has(area) === true

async function removeArea (folder: string, area: string): Promise<void> {
  // Retries cover a scanner or indexer holding a file open for a moment (Windows).
  await rm(join(folder, area), { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
}

/** Removes the staging folder once nothing is in it. Skipped while any area is in use; an area created meanwhile makes the rmdir fail, which is the answer. */
async function removeFolderIfEmpty (folder: string): Promise<void> {
  if (inUse.has(folder)) return
  try {
    await rmdir(folder)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTEMPTY') console.error('[loader] could not remove an empty staging folder', folder, error)
  }
}

/** Deletes every area in `folder` this process does not hold. A failure to delete one is logged and costs disk, never a fetch. */
export async function sweepAreas (folder: string): Promise<void> {
  let names: string[]
  try {
    names = await readdir(folder)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    console.error('[loader] could not list the staging folder', folder, error)
    return
  }
  for (const name of names) {
    if (isHeld(folder, name)) continue
    try {
      await removeArea(folder, name)
    } catch (error) {
      console.error('[loader] could not remove an earlier run\'s staging area', folder, error)
    }
  }
  await removeFolderIfEmpty(folder)
}

/** A new area, held until `clearArea`. The sweep runs first, so the area it returns is never one it removes. */
export async function beginArea (folder: string): Promise<string> {
  await sweepAreas(folder)
  return claim(folder)
}

export async function openStagedFile (folder: string, area: string): Promise<StagingWriter> {
  if (!isHeld(folder, area)) throw new Error('not a staging area this storage issued')
  await mkdir(join(folder, area), { recursive: true })
  const file = randomUUID()
  const handle = await open(join(folder, area, file), 'wx')
  return {
    id: `${area}/${file}`,
    write: async (chunk) => { await handle.write(chunk) },
    close: async () => { await handle.close() }
  }
}

/** The path of a staged file this storage issued; anything else throws. */
export function stagedFilePath (folder: string, id: string): string {
  if (!STAGED_ID.test(id)) throw new Error('not a staged file id this storage issued')
  return join(folder, id)
}

/** Ends `area` and deletes it, and the staging folder with it when that was the last thing in it. */
export async function clearArea (folder: string, area: string): Promise<void> {
  if (!NAME.test(area)) throw new Error('not a staging area this storage issued')
  release(folder, area)
  await removeArea(folder, area)
  await removeFolderIfEmpty(folder)
}

/**
 * Writes `content` to `target` as one atomic step: into a fresh file of an area of its own, then renamed over
 * `target`. A crash leaves the old file or the new one, never a truncated mix -- the half of open-questions.md
 * A62 that serialising loads (src/main/install/origin-queue.ts) could not close.
 */
export async function writeAtomically (folder: string, target: string, content: Uint8Array): Promise<void> {
  const area = claim(folder)
  try {
    await mkdir(join(folder, area), { recursive: true })
    const temporary = join(folder, area, 'data')
    await writeFile(temporary, content)
    await mkdir(dirname(target), { recursive: true })
    await renameOver(temporary, target)
  } finally {
    release(folder, area)
    await removeArea(folder, area).catch((error: unknown) => { console.error('[loader] could not remove a temporary file', folder, error) })
  }
}

/** Whether `path` is a regular file itself, not a symlink to one: a link to a symlink would carry the symlink, not the bytes. */
async function isRegularFile (path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isFile()
  } catch {
    return false
  }
}

/**
 * Makes `to`, which does not exist, the file at `from`: a hard link, or a copy of its bytes where the filesystem refuses one
 * (another volume, a filesystem without links). `to` is only ever created here, never opened for writing once it is a link.
 */
export async function linkOrCopy (from: string, to: string, makeLink: (from: string, to: string) => Promise<void> = link): Promise<boolean> {
  if (!await isRegularFile(from)) throw new Error('not a regular file')
  try {
    await makeLink(from, to)
    return true
  } catch {
    await copyFile(from, to, constants.COPYFILE_EXCL)
    return false
  }
}

/** A new staged file in `area` that is the file at `from`, linked or copied (`linkOrCopy`). */
export async function stageCopyOf (folder: string, area: string, from: string, makeLink?: (from: string, to: string) => Promise<void>): Promise<StagedCopy> {
  if (!isHeld(folder, area)) throw new Error('not a staging area this storage issued')
  await mkdir(join(folder, area), { recursive: true })
  const file = randomUUID()
  const linked = await linkOrCopy(from, join(folder, area, file), makeLink)
  return { id: `${area}/${file}`, linked }
}

/**
 * Renames a hard link to `from` over `target` when `unchanged` still says `target` is the file that was checked, so a reader sees
 * the old file or the new one and a file an install replaced meanwhile is left as it is. False, with `target` untouched, when no
 * link can be made: replacing a file with a copy of itself saves nothing.
 */
export async function replaceByLink (folder: string, target: string, from: string, unchanged: () => Promise<boolean>): Promise<boolean> {
  const area = claim(folder)
  try {
    await mkdir(join(folder, area), { recursive: true })
    const temporary = join(folder, area, 'link')
    if (!await isRegularFile(from)) return false
    try {
      await link(from, temporary)
    } catch {
      return false
    }
    if (!await unchanged()) return false
    try {
      await rename(temporary, target)
    } catch (error) {
      console.warn('[loader] a pinned file could not be replaced by a link', (error as NodeJS.ErrnoException).code)
      return false
    }
    return true
  } finally {
    release(folder, area)
    await removeArea(folder, area).catch((error: unknown) => { console.error('[loader] could not remove a temporary link', folder, error) })
  }
}
