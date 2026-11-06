// What the person is told, and what a report notes, while a file of the registry is there and this build cannot use it: another version of
// Orivon wrote it, or it is cut or damaged. The file is left as it is, so nothing is added, changed or removed that it would have to record.
import { noteProblem } from '../diagnostics/problem-hook.js'
import { BUILTINS_FILE, GRANTS_FILE, INSTALLED_FILE, INTEGRATIONS_DIR } from './stored-file.js'

/** The files of the registry whose loss of use stops a change. */
export type BlockedFile = typeof BUILTINS_FILE | typeof INSTALLED_FILE | typeof GRANTS_FILE

const WHAT: Readonly<Record<BlockedFile, string>> = {
  [INSTALLED_FILE]: 'the list of integrations you installed',
  [GRANTS_FILE]: 'the record of what you allowed each of them',
  [BUILTINS_FILE]: 'your choices for the built-in integrations'
}

const pathOf = (file: BlockedFile): string => `${INTEGRATIONS_DIR}/${file}`

const joined = (parts: readonly string[]): string => parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1] ?? ''}`

/**
 * The words of the Integrations page, of a refused change and of the question of an install: what Orivon cannot use, what that stops, and the way
 * out. Both ways out work: the version that wrote the file reads it, and a file moved out of the profile folder is not there at the next start.
 */
export function blockedWords (files: readonly BlockedFile[]): string {
  const many = files.length > 1
  const what = joined(files.map((file) => WHAT[file]))
  const paths = joined(files.map(pathOf))
  return `Orivon cannot use ${what} (${paths}): ${many ? 'another version of Orivon wrote them, or they cannot be read' : 'another version of Orivon wrote it, or it cannot be read'}. Orivon leaves ${many ? 'them' : 'it'} as ${many ? 'they are' : 'it is'} and writes nothing over ${many ? 'them' : 'it'}, so no integration is added, changed or removed until then. To go on, open the version of Orivon that wrote ${many ? 'them' : 'it'}, or quit Orivon, move ${paths} out of the profile folder to start with ${many ? 'new ones' : 'a new one'}, and start Orivon again.`
}

/** The words of a report: fixed, and naming no path. */
export const BLOCKED_SUMMARY = 'Orivon could not use a file of the integrations you installed, so it left the file as it is and changed no integration.'

/** Notes the blocked state for a report (asked again within the minute, it writes no new log line); returns the id of the note for the page that offers the report. */
export function noteBlocked (files: readonly BlockedFile[]): string | undefined {
  if (files.length === 0) return undefined
  return noteProblem({ area: 'integration', summary: BLOCKED_SUMMARY, code: 'list-unreadable', detail: `${files.join(', ')} cannot be used and is not written over` })
}
