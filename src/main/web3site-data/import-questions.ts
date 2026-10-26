// The words of the questions an import asks, as data for `askQuestion`. A question names the site by its domain and the
// folder by its name only, never by its path.
import type { QuestionSpec } from '../shell/question/question-spec.js'

const KIB = 1024

/** A size a person reads: bytes up to a kilobyte, then one decimal below ten and none above. The Settings page words the same sizes alike. */
export function sizeWords (bytes: number): string {
  if (bytes < KIB) return `${String(bytes)} bytes`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / KIB
  let unit = 0
  while (unit < units.length - 1 && Number(value.toFixed(value < 10 ? 1 : 0)) >= KIB) {
    value /= KIB
    unit += 1
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit] ?? 'GB'}`
}

/** "1 file" or "214 files". */
export const fileCountWords = (count: number): string => `${String(count)} ${count === 1 ? 'file' : 'files'}`

/** Replace the files of `domain` by the folder: the browser storage and permissions are not asked about because they are not touched. */
export function folderReplaceQuestion (domain: string, folderName: string, count: number, size: number): QuestionSpec {
  return {
    kind: 'confirm',
    warning: true,
    title: `Replace the files of ${domain}?`,
    message: `Its files are replaced by the ${fileCountWords(count)} (${sizeWords(size)}) in ${folderName}.`,
    detail: 'Its browser storage and permissions stay as they are. Browser storage from another app, such as a desktop app\'s own database, is not imported.',
    buttons: ['Replace', 'Cancel'],
    cancelId: 1,
    guarded: [0],
    focus: 'dialog'
  }
}
