// Reading one of the small files kept beside the verifier. A power cut can leave
// one empty, cut short or full of noise: it then reads as missing, is written
// again by whoever owns it, and the log (so a report) says so once.

import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { whileHeld } from '../../broker/adapters/atomic-write.js'

const said = new Set<string>()

/** The file's JSON, or undefined when there is none to read. Never throws. */
export function readKeptJson (path: string): unknown {
  try {
    return JSON.parse(whileHeld(() => readFileSync(path, 'utf8')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && !said.has(path)) {
      said.add(path)
      console.warn(`[verifier] ${basename(path)} cannot be read (${(error as NodeJS.ErrnoException).code ?? 'damaged'}); going on without it`)
    }
    return undefined
  }
}
