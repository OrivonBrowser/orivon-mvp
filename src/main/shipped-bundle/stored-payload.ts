// A payload the build wrote beside the main build in place of putting it in the code: what the code then carries, and how the file is read back.
// The build writes the file and this text from one string, and a run reads the file only when it needs the payload.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The folder of such files, relative to the main build's output. */
export const EMBEDDED_DIR = 'embedded'

/** How the text a carrying file holds starts when it names a file. No JSON text starts with it, so it is never read as a payload. */
const STORED = 'orivon-file:'

const digestOf = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** The text the code carries for the payload `json` written to `path`, relative to the main build's output. */
export const storedPayload = (path: string, json: string): string => `${STORED}${digestOf(json)}:${path}`

export const isStoredPayload = (carried: string): boolean => carried.startsWith(STORED)

/**
 * The payload's text of `carried`, itself when it names no file, or the file below `dir` it names. Throws, with what is wrong, when the file
 * cannot be read or is not the bytes the build wrote: nothing of it is used before that is checked.
 */
export function payloadText (carried: string, dir: string): string {
  if (!isStoredPayload(carried)) return carried
  const rest = carried.slice(STORED.length)
  const colon = rest.indexOf(':')
  const path = rest.slice(colon + 1)
  const bytes = readFileSync(join(dir, path))
  if (digestOf(bytes) !== rest.slice(0, colon)) throw new Error(`${path} is not the file this build wrote`)
  return bytes.toString('utf8')
}
