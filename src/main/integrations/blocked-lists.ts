// What the person is told, and what a report notes, while a file of the registry is there and this build cannot use it: another version of
// Orivon wrote it, or it is cut or damaged. The file is left as it is, so nothing is added, changed or removed that it would have to record.
import { noteProblem } from '../diagnostics/problem-hook.js'
import { BUILTINS_FILE, GRANTS_FILE, INSTALLED_FILE, INTEGRATIONS_DIR, MAX_FILE_BYTES } from './stored-file.js'
import type { NoCopyCause } from './stored-file.js'

/** The files of the registry whose loss of use stops a change. */
export type BlockedFile = typeof BUILTINS_FILE | typeof INSTALLED_FILE | typeof GRANTS_FILE

export const BLOCKED_FILES: readonly BlockedFile[] = [INSTALLED_FILE, GRANTS_FILE, BUILTINS_FILE]

/** Whether `value` names a file of the registry that can be blocked. */
export const isBlockedFile = (value: unknown): value is BlockedFile => typeof value === 'string' && (BLOCKED_FILES as readonly string[]).includes(value)

interface Words {
  /** What the file holds, in the person's words. */
  readonly what: string
  /** What the run is like while the file stays as it is. */
  readonly meanwhile: string
  /** What the run stops listing when a new file takes its place. */
  readonly stops: string
  /** What a new file may forget. */
  readonly forgets: string
}

const WORDS: Readonly<Record<BlockedFile, Words>> = {
  [INSTALLED_FILE]: {
    what: 'the list of integrations you installed',
    meanwhile: 'The integrations you installed are left out of this run. An integration can be added only from an address on this computer, and it lasts for this run only; none can be removed, and no choice about the built-ins can be changed',
    stops: 'the integrations you installed',
    forgets: 'the Account key pins and the records it kept for them'
  },
  [GRANTS_FILE]: {
    what: 'the record of what you allowed each of them',
    meanwhile: 'No integration can be added, changed or removed, and what you allowed cannot be switched',
    stops: 'what you allowed each integration, the publisher it was accepted from and the records kept with them',
    forgets: 'the Account key pins and the records kept with each integration'
  },
  [BUILTINS_FILE]: {
    what: 'your choices for the built-in integrations',
    meanwhile: 'The built-in integrations run as Orivon ships them, so one you turned off may run until the list is mended, and none of your choices about them can be changed',
    stops: 'which built-in integrations you turned off and the order you put them in',
    forgets: 'those choices, which return to how Orivon ships them'
  }
}

const pathOf = (file: BlockedFile): string => `${INTEGRATIONS_DIR}/${file}`

const joined = (parts: readonly string[]): string => parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1] ?? ''}`

/**
 * The words of the Integrations page, of a refused change and of the question of an install: what Orivon cannot use, what that stops, and the ways out.
 * The file may be another version's or damaged, so the words name both. The ways out: the version that wrote the file reads it, and a new list is
 * used from the next start; Health says how to start one for each file (a button, or by hand when Orivon has no copy of the file to keep).
 */
export function blockedWords (files: readonly BlockedFile[]): string {
  const many = files.length > 1
  const it = many ? 'them' : 'it'
  const what = joined(files.map((file) => WORDS[file].what))
  const paths = joined(files.map(pathOf))
  const meanwhile = files.map((file) => WORDS[file].meanwhile)
  const forgets = [...new Set(files.map((file) => WORDS[file].forgets))]
  return `Orivon cannot use ${what} (${paths}): ${many ? 'another version of Orivon wrote them, or they are cut or damaged' : 'another version of Orivon wrote it, or it is cut or damaged'}. Orivon leaves ${it} as ${many ? 'they are' : 'it is'} and writes nothing over ${it}. ${meanwhile.join('. ')}. To go on, open the version of Orivon that can read ${it}, or start with ${many ? 'new lists' : 'a new list'}: Integrations, Health says how, and Orivon uses ${many ? 'new lists' : 'a new list'} after you quit it and start it again. A new list may forget ${joined(forgets)}.`
}

/** The words of a card that offers a new list for one file. */
export interface BlockedItem {
  readonly file: BlockedFile
  /** What the file holds. */
  readonly what: string
  /** Where the file is, below the profile folder. */
  readonly path: string
  /** What the second press does and what it costs, in full. Absent when Orivon has no copy of the file to keep, which `byHand` then explains. */
  readonly confirm?: string
  /** Set instead of `confirm` when no copy of the file can be made: the card offers no new list, and says to quit Orivon and move the file by hand. */
  readonly byHand?: string
  /** The name the file was moved to, once it was: a new list is used after Orivon starts again. */
  readonly movedTo?: string
  /** What the card says once the file was moved. */
  readonly moved?: string
}

/** The confirmation of "Start with a new list": what is done, what this version stops listing, what it may forget, and where the old file stays. */
export function newListConfirmation (file: BlockedFile): string {
  const words = WORDS[file]
  return `Orivon renames ${pathOf(file)} to ${pathOf(file)}.set-aside- and the time, in the same folder, and starts a new empty file the next time it starts. This version then stops listing ${words.stops}. It may forget ${words.forgets}. The old file is kept there under its new name, so the version of Orivon that can read it still can once you name it back. Press again to do it.`
}

/** Why Orivon will not move a file it has no copy of, after "Orivon cannot copy <the file>:". A file that is gone has words of its own (`byHandWords`). */
const NO_COPY_WORDS: Readonly<Record<Exclude<NoCopyCause, 'gone'>, string>> = {
  'too-large': `the file is larger than ${String(MAX_FILE_BYTES / (1024 * 1024))} MB.`,
  unreadable: 'it is not a file Orivon can read.',
  'copies-used-up': 'the copies of damaged files beside it are used up.',
  'not-written': 'a copy could not be written beside it.'
}

/**
 * What the card of a file says when Orivon has no copy of it to keep: the way out is by hand, and the card's own button shows the file in its folder where the page
 * can. A file the person already moved needs no move, only a start.
 */
function byHandWords (file: BlockedFile, cause: NoCopyCause): string {
  const words = WORDS[file]
  const costs = `A new list stops listing ${words.stops} and may forget ${words.forgets}.`
  if (cause === 'gone') return `${pathOf(file)} is not there any more, so there is nothing to move. Quit Orivon and start it again: with no file there it begins a new list. ${costs}`
  return `Orivon cannot copy ${pathOf(file)}: ${NO_COPY_WORDS[cause]} It moves no file it has no copy of. To start with a new list, quit Orivon, move the file out of its folder by hand, and start Orivon again. Keep the file: the version of Orivon that can read it still can. ${costs}`
}

/** What the new tab says on the move buttons of its widgets while a file of the integrations cannot be used: moving one would have to be recorded in it. */
export const ORDER_HELD_WORDS = 'The order cannot be changed now: a file of your integrations cannot be used. Integrations, Health says how.'

/** What a row added in this run is told when it is removed while a file is blocked: it was held in memory only, as no file records it. */
export const HELD_FOR_RUN = 'This integration was added for this run only, because a file of your integrations cannot be used. It cannot be removed now, and it is gone when Orivon starts again.'

/** The card of one blocked file for the Health view; `cannotCopy` says why Orivon has no copy of it to keep, which takes the button of a new list away. */
export function blockedItem (file: BlockedFile, movedTo?: string, cannotCopy?: NoCopyCause): BlockedItem {
  const own = { file, what: WORDS[file].what, path: pathOf(file) }
  if (movedTo !== undefined) return { ...own, confirm: newListConfirmation(file), movedTo, moved: movedAsideWords(movedTo) }
  return cannotCopy === undefined ? { ...own, confirm: newListConfirmation(file) } : { ...own, byHand: byHandWords(file, cannotCopy) }
}

/** What the card says once the file was moved aside. */
function movedAsideWords (movedTo: string): string {
  return `The old file is now called ${movedTo}. Quit Orivon and start it again to use a new list. Until then nothing is changed.`
}

/** The words of a report: fixed, and naming no path. */
export const BLOCKED_SUMMARY = 'Orivon could not use a file of the integrations you installed, so it left the file as it is and changed no integration.'

/** Notes the blocked state for a report (asked again within the minute, it writes no new log line); returns the id of the note for the page that offers the report. */
export function noteBlocked (files: readonly BlockedFile[]): string | undefined {
  if (files.length === 0) return undefined
  return noteProblem({ area: 'integration', summary: BLOCKED_SUMMARY, code: 'list-unreadable', detail: `${files.join(', ')} cannot be used and is not written over` })
}

/** The words of a report about a file that was set aside, and about one that was not: fixed, and naming no path. */
export const SET_ASIDE_SUMMARY = 'Orivon set a file of the integrations you installed aside, and starts a new list the next time it starts.'
export const SET_ASIDE_FAILED_SUMMARY = 'Orivon could not set a file of the integrations you installed aside, so it left the file as it is.'

/** Notes the outcome of "Start with a new list" for a report, whichever it was; returns the id of the note. The reason is a code, and the file's name reaches the log only. */
export function noteSetAside (file: BlockedFile, outcome: { readonly ok: true } | { readonly ok: false, readonly reason: 'no-copy' | 'failed', readonly cause?: NoCopyCause }): string | undefined {
  if (outcome.ok) return noteProblem({ area: 'integration', summary: SET_ASIDE_SUMMARY, code: 'list-set-aside', detail: `${file} was set aside` })
  return noteProblem({ area: 'integration', summary: SET_ASIDE_FAILED_SUMMARY, code: `list-set-aside-${outcome.reason}`, detail: `${file} was not set aside${outcome.cause === undefined ? '' : `: ${outcome.cause}`}` })
}
