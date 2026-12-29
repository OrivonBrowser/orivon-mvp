// What a build leaves in the browser's own code, read back where it is needed. The main build replaces names in a carrying file with JSON text and with the
// values read apart from it (`scripts/build/bundles/embed-bundle-plugin.ts`), and only that file can spell the names, so each carrying file hands over a
// function that reads each. A payload too long for the code is in a file beside the build and the code carries its path and digest (`./stored-payload.ts`).
// A run that never went through that build has no such name: the read fails, and the payload is absent in the way the caller says.
import { noteProblem } from '../diagnostics/problem-hook.js'
import { isStoredPayload, payloadText } from './stored-payload.js'

/** The files already told as refused, so a payload asked for again is not logged again. */
const refused = new Set<string>()

/** Notes a file the build wrote that cannot be used: the log says what is wrong, a report the fixed words. */
function refuseStored (carried: string, error: unknown): void {
  if (refused.has(carried)) return
  refused.add(carried)
  console.warn(`[shipped-bundle] a file the build wrote beside the browser cannot be used: ${String(error)}`)
  noteProblem({ area: 'integration', code: 'embedded-unread', summary: 'A file that comes with Orivon is missing or damaged. Reinstalling Orivon puts it back.' })
}

/**
 * The payload `read` returns as JSON text, or names a file of (below `dir`, the main build's output), checked by `check`; `absent()` when the read,
 * the file or the parse fails, which it may answer or throw. Read at each call.
 */
export function embeddedPayload<T> (read: () => string, check: (parsed: unknown) => T, absent: () => T, dir: string = import.meta.dirname): () => T {
  return () => {
    let carried: string | undefined
    try {
      carried = read()
      return check(JSON.parse(payloadText(carried, dir)))
    } catch (error) {
      if (carried !== undefined && isStoredPayload(carried)) refuseStored(carried, error)
      return absent()
    }
  }
}
