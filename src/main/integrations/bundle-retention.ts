// The earlier trees of an origin's bundle, kept beside the pinned one while a record still names them. A bundle is pinned over the
// one before it, and the loader writes the new files into the same code folder, so without this an update that fails after the
// pin would leave records naming files that are gone. A tree is the code folder with its pin and hash tree; it moves by rename,
// so keeping one costs no copy. The pin moves last, so a folder is a whole tree only once its pin is in it.
import { mkdir, readdir, rename, rm, rmdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { BUNDLE_HASH_PATTERN } from '../../broker/policy/pin.js'

/** What a tree is made of, in the origin's folder, the pin last. */
const TREE_PARTS = ['code', 'ddoc.json', 'pin.json'] as const

const KEPT_DIR = 'kept'
const PREFIX = 'sha256:'
const DIGEST = /^[0-9a-f]{64}$/

const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT'

/** A hash as a folder name: the digest alone, since a colon is not a name every file system takes. */
function nameOf (hash: string): string | undefined {
  return BUNDLE_HASH_PATTERN.test(hash) ? hash.slice(PREFIX.length) : undefined
}

const keptFolder = (folder: string, hash: string): string | undefined => {
  const name = nameOf(hash)
  return name === undefined ? undefined : join(folder, KEPT_DIR, name)
}

async function moveTree (from: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true })
  for (const part of TREE_PARTS) {
    try {
      await rename(join(from, part), join(to, part))
    } catch (error) {
      if (!isMissing(error)) throw error
    }
  }
}

/** Puts the tree pinned in `folder` aside as the one with `hash`, leaving the folder with no pin. A tree already kept under that hash is replaced. */
export async function shelve (folder: string, hash: string): Promise<boolean> {
  const aside = keptFolder(folder, hash)
  if (aside === undefined) return false
  await rm(aside, { recursive: true, force: true })
  await moveTree(folder, aside)
  return true
}

/** Makes the kept tree with `hash` the pinned one, dropping whatever is pinned now. False when no such tree is kept. */
export async function unshelve (folder: string, hash: string): Promise<boolean> {
  const aside = keptFolder(folder, hash)
  if (aside === undefined) return false
  try {
    await stat(join(aside, 'pin.json'))
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
  // A part is dropped only when the kept tree holds the part that takes its place: a crash between the renames can leave the code in the folder with the pin aside.
  for (const part of TREE_PARTS) {
    if (await exists(join(aside, part))) await rm(join(folder, part), { recursive: true, force: true })
  }
  await moveTree(aside, folder)
  await rm(aside, { recursive: true, force: true })
  return true
}

async function exists (path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
}

/**
 * Brings back the tree with `hash` that a shelve left half done: its parts are aside without a pin, because the pin moves last, and the
 * folder still holds the pin. Does nothing when the tree is not kept, or kept whole.
 */
export async function mendShelved (folder: string, hash: string): Promise<void> {
  const aside = keptFolder(folder, hash)
  if (aside === undefined || !await exists(aside) || await exists(join(aside, 'pin.json'))) return
  await moveTree(aside, folder)
  await rm(aside, { recursive: true, force: true })
}

/** The hashes of the trees kept in `folder`. */
export async function keptHashes (folder: string): Promise<readonly string[]> {
  try {
    return (await readdir(join(folder, KEPT_DIR))).filter((name) => DIGEST.test(name)).map((name) => `${PREFIX}${name}`)
  } catch (error) {
    if (isMissing(error)) return []
    throw error
  }
}

/** Removes every kept tree `wanted` does not want, and the folder that held them once it is empty. */
export async function dropUnwanted (folder: string, wanted: (hash: string) => boolean): Promise<void> {
  for (const hash of await keptHashes(folder)) {
    if (wanted(hash)) continue
    const aside = keptFolder(folder, hash)
    if (aside !== undefined) await rm(aside, { recursive: true, force: true })
  }
  try {
    await rmdir(join(folder, KEPT_DIR))
  } catch {
    // Not empty, or not there: a tree is still wanted, or none was kept.
  }
}
