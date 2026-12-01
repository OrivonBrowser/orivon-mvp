// `rename` that survives Windows refusing to replace a file another handle holds open. Electron-free, over `node:fs/promises`.
// graceful-fs is not used: its Windows rename tries again only when the target is gone, and here the target is there and held.

import { rename } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

/**
 * Windows answers a rename onto a file that any handle still holds open with `EPERM`, `EACCES` or `EBUSY`, where Linux
 * and macOS replace it: a page of the earlier build still reading an app file holds one. Another reader or a scanner lets
 * go within milliseconds, so the rename is tried again.
 */
const HELD_CODES: ReadonlySet<string> = new Set(['EPERM', 'EACCES', 'EBUSY'])

/** The first wait, and how much each one grows by, up to `RENAME_CEILING_MS`. */
const RENAME_STEP_MS = 10
const RENAME_CEILING_MS = 100

/**
 * The most a rename waits in all. A reader lets go of an app file in milliseconds, so a refusal that outlasts this is
 * not a reader's and is reported in a quarter of a minute (graceful-fs waits 60 s, for scanners that lock a whole folder
 * during a package install).
 */
export const RENAME_BUDGET_MS = 15_000

/** The calls a rename makes, so a test can refuse them and name the system. */
export interface RenameIo {
  readonly platform: NodeJS.Platform
  readonly rename: (from: string, to: string) => Promise<void>
  readonly wait: (ms: number) => Promise<void>
}

const SYSTEM_IO: RenameIo = {
  get platform () { return process.platform },
  rename,
  wait: async (ms) => { await sleep(ms) }
}

function isHeld (error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code !== undefined && HELD_CODES.has(code)
}

/**
 * Renames `from` over `to`. On Windows a refusal for a held file is tried again with a growing wait until
 * `RENAME_BUDGET_MS` has been waited, then the last error is thrown as it came; every other error, and every error on
 * another system, is thrown at once.
 */
export async function renameOver (from: string, to: string, io: RenameIo = SYSTEM_IO): Promise<void> {
  let waited = 0
  for (let step = RENAME_STEP_MS; ; step = Math.min(step + RENAME_STEP_MS, RENAME_CEILING_MS)) {
    try {
      await io.rename(from, to)
      return
    } catch (error) {
      if (io.platform !== 'win32' || !isHeld(error) || waited >= RENAME_BUDGET_MS) throw error
    }
    const pause = Math.min(step, RENAME_BUDGET_MS - waited)
    waited += pause
    await io.wait(pause)
  }
}
