// What the Unpacked view reads of main, with no DOM: the answers of `unpacked.list` and the commands, as `src/main/integrations/unpacked-commands.ts` makes them (a copy of the
// shapes, so a change to one is made in both), and what a card shows of a folder. Pure.
import { refusalWords } from './model.js'

export type UnpackedState =
  | { readonly kind: 'loaded', readonly count: number }
  | { readonly kind: 'changed' }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'refused', readonly words: string, readonly detail?: string }

/** What came of the last try for a folder, kept in main's memory. */
export interface UnpackedLast {
  readonly kind: 'loaded' | 'unchanged' | 'cancelled' | 'refused'
  readonly words: string
  /** What a reload added, updated and removed, when it did any: the sentence under the count. */
  readonly changes?: string
  readonly detail?: string
  /** The id of the note a refused try left for a report. */
  readonly problem?: string
}

export interface UnpackedFolder {
  readonly origin: string
  readonly path: string
  readonly basename: string
  /** The host the folder is served at while it is loaded. */
  readonly host: string
  /** `sha256:` and the digits the SDK prints for the same files; absent for a folder whose files could not be hashed. */
  readonly bundleHash?: string
  /** One for each declaration the folder loaded: its id, the name the declaration gives it (the one every other list of integrations shows) and the id a Web3 Score provider files its verdict under. */
  readonly declarations: ReadonlyArray<{ readonly id: string, readonly name?: string, readonly providerId?: string }>
  readonly state: UnpackedState
  readonly lastOutcome?: UnpackedLast
}

export interface UnpackedList {
  readonly on: boolean
  readonly folders: readonly UnpackedFolder[]
}

const isText = (value: unknown): value is string => typeof value === 'string'

function readFolder (value: unknown): UnpackedFolder | undefined {
  const folder = value as Partial<UnpackedFolder> | null
  if (typeof folder !== 'object' || folder === null || !isText(folder.origin) || !isText(folder.path) || !isText(folder.basename) || !isText(folder.host) || (folder.bundleHash !== undefined && !isText(folder.bundleHash))) return undefined
  if (!Array.isArray(folder.declarations) || typeof folder.state !== 'object' || folder.state === null) return undefined
  return folder as UnpackedFolder
}

/** The list main answered, or undefined for an answer that is not one (the feature is unavailable, or the page is talking to another build). */
export function readUnpackedList (value: unknown): UnpackedList | undefined {
  const list = value as Partial<UnpackedList> | null
  if (typeof list !== 'object' || list === null || typeof list.on !== 'boolean' || !Array.isArray(list.folders)) return undefined
  const folders = list.folders.map(readFolder)
  return folders.some((folder) => folder === undefined) ? undefined : { on: list.on, folders: folders as UnpackedFolder[] }
}

/**
 * What a card is titled: the name of each integration the folder loaded, as every other list of integrations names it (two of one name are told once), so a card
 * says what it holds and not the name of the folder, which is the same for every project the SDK makes. A folder that loaded nothing (its first add was refused)
 * has the folder's own name.
 */
export function titleOf (folder: UnpackedFolder): string {
  const names = [...new Set(folder.declarations.map((each) => each.name).filter((name): name is string => typeof name === 'string' && name !== ''))]
  return names.length === 0 ? folder.basename : names.join(', ')
}

/** The detail a refused state carries under its words. */
export const detailOf = (folder: UnpackedFolder): string | undefined => folder.state.kind === 'refused' ? folder.state.detail : undefined

/** The words of the last press, shown under a folder that is as loaded: the files were as loaded, the person kept what ran, or a reload added, updated or removed entries. When the folder changed, is gone or was refused, the state is the one line said of its files, and the last press never contradicts it. */
export function lastWords (folder: UnpackedFolder): string | undefined {
  const last = folder.lastOutcome
  if (folder.state.kind !== 'loaded' || last === undefined) return undefined
  return last.kind === 'unchanged' || last.kind === 'cancelled' ? last.words : last.kind === 'loaded' ? last.changes : undefined
}

/** Whether a report can be opened for the folder: its last try was refused and a note was made of it. */
export const canReport = (folder: UnpackedFolder): boolean => folder.lastOutcome?.problem !== undefined

/** What a command answered, in the words a refusal is shown by; null when it did what was asked. */
export function answerWords (answer: unknown): string | null {
  const reply = answer as { kind?: unknown, ok?: unknown, reason?: unknown, detail?: unknown, words?: unknown, bundleHash?: unknown } | null | undefined
  if (reply === null || reply === undefined || typeof reply !== 'object') return refusalWords('invalid-request')
  if (reply.kind === 'unavailable' && isText(reply.words)) return reply.words
  if (reply.kind === 'refused' && isText(reply.words)) return isText(reply.detail) ? `${reply.words} ${reply.detail}` : reply.words
  if (reply.ok === false) return refusalWords(isText(reply.reason) ? reply.reason : 'failed', isText(reply.detail) ? reply.detail : undefined)
  return null
}
