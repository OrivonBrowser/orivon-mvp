// The private folder each program works in, and the ones a run that crashed left behind.
import { lstatSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'

const PREFIX = 'run-'
/** The names `workFolderIn` makes: the prefix and the six characters `mkdtemp` adds. */
const MADE_HERE = /^run-[A-Za-z0-9]{6}$/

/** A fresh, empty folder of this person's alone in `root`. */
export function workFolderIn (root: string): string {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  return mkdtempSync(join(root, PREFIX))
}

/**
 * Removes the folders an earlier run made in `root` and did not live to remove. Listed at the call, before a program of this run has one, so it is called once, before the first start; the
 * removal is waited for by nobody. Nothing is reached through a link: a `root` that is one is left alone, a link in it is not one of these folders, and a link inside one is
 * removed and not followed. What cannot be removed is tried again at the next start.
 */
export async function sweepWorkFolders (root: string, log: (line: string) => void): Promise<void> {
  let left: string[]
  try {
    if (!lstatSync(root).isDirectory()) return
    left = readdirSync(root, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() && MADE_HERE.test(entry.name) ? [entry.name] : [])
  } catch {
    // Absent: no program was ever started.
    return
  }
  for (const name of left) {
    try {
      await rm(join(root, name), { recursive: true, force: true })
    } catch (error) {
      log(`[native] a folder an earlier run left was not removed: ${String((error as NodeJS.ErrnoException).code ?? 'unknown')}`)
    }
  }
}
