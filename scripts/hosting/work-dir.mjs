// @ts-check
// The folder a hosting job packs and downloads into. What it uploads or signs is read back from there by path, so the
// folder must be one no other user of the machine can put their own files in.
import { mkdirSync, statSync } from 'node:fs'

/** Makes `dir` for this user alone, or takes the one there: one another user owns, or every user can write, is refused. @param {string} dir */
export function ownWorkDir (dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  // Windows has neither owners nor modes of this kind.
  const uid = process.getuid?.()
  if (uid === undefined) return
  const found = statSync(dir)
  if (found.uid !== uid && found.uid !== 0) throw new Error(`the work folder ${dir} belongs to another user; set WORK_DIR to one of your own`)
  if ((found.mode & 0o002) !== 0) throw new Error(`the work folder ${dir} is one every user can write; set WORK_DIR to one of your own`)
}
