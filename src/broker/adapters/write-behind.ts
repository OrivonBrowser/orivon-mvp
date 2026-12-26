// Whole-file writes that do not hold the main thread while the disk confirms them. The new file takes its place at once; until the disk has it,
// the last version the disk is known to hold stays beside it, and the next start puts that one back if the computer stopped in between.
// DESIGN.md says what is given up, and which files are not for this.
import { createHash, randomBytes } from 'node:crypto'
import { close, closeSync, existsSync, fsync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlink, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { tmpPathFor, writeFileAtomic } from './atomic-write.js'

/** The folder, below the root, that names each folder a write was made in, so a start looks only in those. */
const FOLDERS = 'unconfirmed-writes'
/** The longest name every file system here takes. */
const MAX_NAME = 255
/**
 * What stands beside a file the disk has not confirmed: `<file>.<digest of the new version>.<run>-<turn>.was`, its last confirmed version, or `.new`, an empty file that
 * says there was none. The run is the process's, so what an earlier one left never speaks for a file written since; the turn makes each name one write's own.
 */
const BESIDE = /^(.+)\.([0-9a-f]{32})\.([0-9a-f]{8})-(\d+)\.(was|new)$/
const FOLDER_MARK = /^([0-9a-f]{8})\.(.*)$/

let root: string | undefined
const run = randomBytes(4).toString('hex')
let turns = 0
const noted = new Set<string>()
/** The version kept beside each file the disk has not confirmed; a new write of the file makes a new record. */
const unconfirmed = new Map<string, { readonly beside: string }>()
/** The newest version of each file that waits for the disk, open. */
const waiting = new Map<string, number>()
let confirming = false

const digestOf = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex').slice(0, 32)

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code

function removeIfThere (path: string): void {
  try { unlinkSync(path) } catch (error) { if (codeOf(error) !== 'ENOENT') throw error }
}

/** Names the folder of `path` for the next start. False when it cannot be: outside the root, or a name no file system takes. */
function noteFolder (path: string): boolean {
  if (root === undefined) return false
  const folder = relative(root, dirname(path))
  if (noted.has(folder)) return true
  const name = `${run}.${encodeURIComponent(folder)}`
  if (folder === '..' || folder.startsWith(`..${sep}`) || resolve(root, folder) !== dirname(resolve(path)) || name.length > MAX_NAME) return false
  mkdirSync(join(root, FOLDERS), { recursive: true })
  closeSync(openSync(join(root, FOLDERS, name), 'a'))
  noted.add(folder)
  return true
}

/** Keeps what the disk holds of `path` beside it, under a name that says which version replaces it. */
function keepBeside (path: string, digest: string): string {
  const kept = unconfirmed.get(path)?.beside
  const mark = `${path}.${digest}.${run}-${String(++turns)}`
  const was = `${mark}.was`
  const none = `${mark}.new`
  try {
    // The version beside it is still the last one confirmed: the one in place never was. One removed since is not brought back.
    if (kept !== undefined) {
      if (existsSync(path)) {
        const beside = kept.endsWith('.was') ? was : none
        renameSync(kept, beside)
        return beside
      }
      // Left there it would pass, at the next start, for the version before what is written now.
      removeIfThere(kept)
    }
    linkSync(path, was)
    return was
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') throw error
    closeSync(openSync(none, 'w'))
    return none
  }
}

/** Has the disk confirm the files that wait, off the main thread and one at a time: the threads that do it also read files for every page. */
function confirmNext (): void {
  const [next] = waiting
  if (confirming || next === undefined) return
  const [path, fd] = next
  waiting.delete(path)
  confirming = true
  const record = unconfirmed.get(path)
  fsync(fd, (error) => {
    close(fd, () => {})
    confirming = false
    if (error !== null) console.warn(`[files] the disk did not confirm a write: ${String(error)}`)
    else if (record !== undefined && unconfirmed.get(path) === record) {
      unconfirmed.delete(path)
      unlink(record.beside, () => {})
    }
    confirmNext()
  })
}

/**
 * `writeFileAtomic` without the wait: a reader sees the new file when this returns, and the disk confirms it soon after. Writes as `writeFileAtomic` does before
 * `startWriteBehind`, outside its root, on Windows (a file held open there cannot be replaced), and where a link cannot be made. Every write of a path goes through
 * the same one of the two.
 */
export function writeFileBehind (path: string, text: string | Uint8Array, mode?: number): void {
  if (process.platform === 'win32' || !noteFolder(path)) { writeFileAtomic(path, text, mode); return }
  const tmp = tmpPathFor(path)
  const fd = openSync(tmp, 'w', mode)
  let beside: string | undefined
  try {
    writeFileSync(fd, text)
    try { beside = keepBeside(path, digestOf(text)) } catch { /* no link can be made here: written the other way below */ }
    if (beside !== undefined) renameSync(tmp, path)
  } catch (error) {
    closeSync(fd)
    unlink(tmp, () => {})
    throw error
  }
  if (beside === undefined) {
    closeSync(fd)
    writeFileAtomic(path, text, mode)
    return
  }
  unconfirmed.set(path, { beside })
  const older = waiting.get(path)
  if (older !== undefined) close(older, () => {})
  waiting.set(path, fd)
  confirmNext()
}

/** Puts right what the run `of` left in `folder`: a file that is not whole gets the newest version beside it back. Answers how many did. */
function settle (folder: string, of: string): number {
  const besides = new Map<string, Array<{ readonly beside: string, readonly digest: string, readonly turn: number }>>()
  for (const name of readdirSync(folder)) {
    const [, file, digest, by, turn] = BESIDE.exec(name) ?? []
    if (file === undefined || digest === undefined) continue
    if (by === of) besides.set(file, [...besides.get(file) ?? [], { beside: join(folder, name), digest, turn: Number(turn) }])
    else removeIfThere(join(folder, name))
  }
  let restored = 0
  for (const [file, kept] of besides) {
    const path = join(folder, file)
    let held: Uint8Array | undefined
    try { held = readFileSync(path) } catch (error) { if (codeOf(error) !== 'ENOENT') throw error }
    const digest = held === undefined ? undefined : digestOf(held)
    // No file at all is one the browser removed since: a replacement always leaves one.
    if (digest !== undefined && !kept.some((one) => one.digest === digest)) {
      const newest = kept.reduce((a, b) => a.turn > b.turn ? a : b)
      if (newest.beside.endsWith('.was')) renameSync(newest.beside, path)
      else removeIfThere(path)
      restored += 1
      console.warn(`[files] ${file} had not reached the disk when the computer stopped, so it is as it was before that write`)
    }
    for (const { beside } of kept) removeIfThere(beside)
  }
  return restored
}

/**
 * Settles what the last run left in the folders below `dir` and lets `writeFileBehind` leave its writes unconfirmed there from now on. Called once, by the one process that holds
 * `dir`, before anything reads a file of it. Never throws: a folder that cannot be settled is looked at again at the next start.
 */
export function startWriteBehind (dir: string): number {
  let restored = 0
  let names: string[] = []
  try { names = readdirSync(join(dir, FOLDERS)) } catch { /* no write was ever left behind here */ }
  for (const name of names) {
    const [, by, folder] = FOLDER_MARK.exec(name) ?? []
    if (by === undefined || folder === undefined) continue
    try {
      restored += settle(join(dir, decodeURIComponent(folder)), by)
      unlinkSync(join(dir, FOLDERS, name))
    } catch (error) {
      if (codeOf(error) === 'ENOENT') removeIfThere(join(dir, FOLDERS, name))
      else console.warn(`[files] a folder of unconfirmed writes was not settled: ${String(error)}`)
    }
  }
  root = resolve(dir)
  noted.clear()
  return restored
}
