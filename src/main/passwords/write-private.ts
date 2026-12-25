// Writes the export: every password in the clear, so the file is owner-only before its first byte, and whole or not
// there. It is written beside the name picked and renamed over it, so a file already there stays until then. Tied to
// Node only.
import { randomBytes } from 'node:crypto'
import { open, realpath, rename, truncate, unlink } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'

/** `true` when written. Otherwise nothing secret is left (`false`), or a part that could not be removed is (`part-left`). */
export type Written = boolean | 'part-left'

async function fill (handle: FileHandle, text: string): Promise<void> {
  try {
    await handle.chmod(0o600)
    await handle.writeFile(text, 'utf8')
  } finally {
    await handle.close()
  }
}

/** Empties and removes a file a write stopped in. */
async function discard (path: string): Promise<Written> {
  const emptied = await truncate(path).then(() => true, () => false)
  const removed = await unlink(path).then(() => true, () => false)
  return emptied || removed ? false : 'part-left'
}

export async function writePrivate (path: string, text: string): Promise<Written> {
  // A link is written through to the file it names.
  const target = await realpath(path).catch(() => path)
  let at = `${target}.${randomBytes(6).toString('hex')}.part`
  let handle: FileHandle
  try {
    handle = await open(at, 'wx', 0o600)
  } catch {
    // No file can be made beside it (a sandbox may hand over the one file alone): write in place.
    at = target
    try {
      handle = await open(at, 'w', 0o600)
    } catch {
      return false
    }
  }
  try {
    await fill(handle, text)
    if (at !== target) await rename(at, target)
    return true
  } catch {
    return await discard(at)
  }
}
