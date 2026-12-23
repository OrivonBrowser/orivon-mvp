// Reading one of the small files kept beside the verifier. A power cut can leave
// one empty, cut short or full of noise: it then reads as missing, is written
// again by whoever owns it, and the log (so a report) says so once.

import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { whileHeld } from '../../broker/adapters/atomic-write.js'

const said = new Set<string>()
/** Files another program still held after every wait: read once, without them, until a read gets through. */
const stuck = new Set<string>()

/** The file's JSON, or undefined when there is none to read. Never throws. */
export function readKeptJson (path: string): unknown {
  try {
    const read = (): string => readFileSync(path, 'utf8')
    const text = stuck.has(path) ? read() : whileHeld(read)
    stuck.delete(path)
    return JSON.parse(text)
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code !== undefined && code !== 'ENOENT') stuck.add(path)
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && !said.has(path)) {
      said.add(path)
      console.warn(`[verifier] ${basename(path)} cannot be read (${(error as NodeJS.ErrnoException).code ?? 'damaged'}); going on without it`)
    }
    return undefined
  }
}
