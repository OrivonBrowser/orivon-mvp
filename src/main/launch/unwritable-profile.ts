// A profile nothing can be written in (read-only, a full disk) cannot hold the
// lock one browser takes of it, so a start would end without a word, as for a
// second start. It says what is wrong instead.

import { unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { App, Dialog } from 'electron'

/** Whether a file can be made in `dir`. */
export function canWrite (dir: string): boolean {
  const probe = join(dir, `.orivon-write-${String(process.pid)}`)
  try {
    writeFileSync(probe, '')
    unlinkSync(probe)
    return true
  } catch {
    return false
  }
}

export const cannotWriteMessage = (dir: string): string =>
  `Orivon cannot write to the profile folder:\n${dir}\n\nCheck that the disk is not full or read-only, and that you may change the folder.`

/** Prints it, shows it in a box, and ends the process. */
export function sayCannotWrite (app: Pick<App, 'whenReady' | 'exit'>, dialog: Pick<Dialog, 'showErrorBox'>): (dir: string) => void {
  return (dir) => {
    console.error(`[orivon] cannot start: ${cannotWriteMessage(dir)}`)
    void app.whenReady().then(() => {
      dialog.showErrorBox('Orivon cannot start', cannotWriteMessage(dir))
      app.exit(2)
    }).catch((error: unknown) => {
      console.error('[orivon] the box could not be shown:', error)
      app.exit(2)
    })
  }
}
