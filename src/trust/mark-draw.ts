// What passes between the preload that draws a page's `<orivon-mark>` elements and the main process that decides what each
// one shows (`src/main/marks/`): the draw main sends for an element, and the messages the preload sends about them. Pure, so
// both sides read one definition, and the preload reads every draw again as a value that crossed a boundary.
import type { AddedMark, MarkGrade, MarkResult, MarkSize } from '../contracts/index.js'
import { MARK_LIMITS } from '../contracts/index.js'
import { isMarkId, markLabel, plainText } from './mark-values.js'
import { readLook } from './provider-look.js'
import type { ProviderLook } from './provider-look.js'

/** The element numbers the preload hands out, one for each element it draws in a document. */
export const MAX_SLOT = 4095
/** The most elements one message carries. */
export const MAX_ITEMS = 64
/** The largest version the watcher gives an element's naming. */
export const MAX_VERSION = 2 ** 31 - 1
/** The longest tooltip and accessible name. */
export const MAX_WORDS = 600
/** The marks a verdict adds beside the graded one: an evaluation names one. */
const MAX_ADDED = 4

/**
 * One element, as the preload reports it. `of` is cut at one character past the bound, so main can tell it was longer. The
 * page's `mark` attribute is not sent: it is honoured only when the resolution yields that mark, which it then draws anyway.
 * `v` names this naming of the element: a place is handed to another element once its own is gone, and a draw made for the
 * element that had it before carries that element's version, which the new one does not draw.
 */
export interface MarkSubject {
  readonly slot: number
  readonly v: number
  readonly of: string
  readonly size: MarkSize
}

/** What the preload tells main. `doc` is the number main gave this document in its config. */
export type MarkWatchMessage =
  | { readonly type: 'hello' }
  | { readonly type: 'subjects', readonly doc: string, readonly items: readonly MarkSubject[] }
  | { readonly type: 'press', readonly doc: string, readonly slot: number }

/** What an element shows, settled by main: all of it typed, and nothing the page said except which element it is. */
export interface MarkDraw {
  readonly slot: number
  /** The version the subject of this draw came with. */
  readonly v: number
  readonly mark: MarkGrade
  /** The red "!" after the mark: some provider warns about the subject. */
  readonly warned: boolean
  /** How the lead provider draws its verdict; undefined when it draws nothing of its own. */
  readonly look: ProviderLook | undefined
  /** The tooltip and the accessible name. */
  readonly words: string
  /** What the page may read and `orivon-mark-change` carries; present only when the page holds the grant. */
  readonly result: MarkResult | undefined
}

/** What main tells the preload. */
export type MarkFeedMessage =
  | { readonly type: 'config', readonly doc: string }
  | { readonly type: 'draw', readonly doc: string, readonly draws: readonly MarkDraw[] }
  | { readonly type: 'pulse', readonly doc: string }

const GRADES: readonly unknown[] = ['web3', 'web25', 'web2', 'unscored']
const isFields = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isSlot = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_SLOT
const isVersion = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_VERSION

function readAdded (value: unknown): AddedMark | undefined {
  if (!isFields(value) || !isMarkId(value['id'])) return undefined
  const label = markLabel(value['label'])
  return label === undefined ? undefined : { id: value['id'], label }
}

function readResult (value: unknown): MarkResult | undefined {
  if (!isFields(value) || !GRADES.includes(value['graded'])) return undefined
  const graded = value['graded'] as MarkGrade
  const { level, provider, providerMarks, warned } = value
  // `warned` is on a graded verdict only; Web? answers alike whatever its reason (src/main/marks/README.md).
  if (warned !== undefined && (warned !== true || graded === 'unscored')) return undefined
  if (level !== undefined && level !== 1 && level !== 2 && level !== 3 && level !== 4) return undefined
  const name = provider === undefined ? undefined : plainText(provider, 1, 80)
  if (provider !== undefined && name === undefined) return undefined
  const marks = Array.isArray(providerMarks) ? providerMarks.map(readAdded) : undefined
  if (providerMarks !== undefined && (marks === undefined || marks.length > MAX_ADDED || marks.some((mark) => mark === undefined))) return undefined
  return {
    graded,
    ...(level === undefined ? {} : { level }),
    ...(name === undefined ? {} : { provider: name }),
    ...(marks === undefined || marks.length === 0 ? {} : { providerMarks: marks as AddedMark[] }),
    ...(warned === true ? { warned } : {})
  }
}

/** A draw read again as the value main writes. Undefined for anything else, which the preload leaves undrawn. */
export function readDraw (value: unknown): MarkDraw | undefined {
  if (!isFields(value) || !isSlot(value['slot']) || !isVersion(value['v']) || !GRADES.includes(value['mark']) || typeof value['warned'] !== 'boolean') return undefined
  const words = plainText(value['words'], 1, MAX_WORDS)
  if (words === undefined) return undefined
  const result = value['result'] === undefined ? undefined : readResult(value['result'])
  if (value['result'] !== undefined && result === undefined) return undefined
  return { slot: value['slot'], v: value['v'], mark: value['mark'] as MarkGrade, warned: value['warned'], look: value['look'] === undefined ? undefined : readLook(value['look']), words, result }
}

/** A message from the preload read as what the preload writes. Undefined for anything else, which main drops. */
export function readWatchMessage (value: unknown): MarkWatchMessage | undefined {
  if (!isFields(value)) return undefined
  if (value['type'] === 'hello') return { type: 'hello' }
  const doc = value['doc']
  if (typeof doc !== 'string' || doc.length === 0 || doc.length > 64) return undefined
  if (value['type'] === 'press') return isSlot(value['slot']) ? { type: 'press', doc, slot: value['slot'] } : undefined
  if (value['type'] !== 'subjects' || !Array.isArray(value['items']) || value['items'].length > MAX_ITEMS) return undefined
  const items: MarkSubject[] = []
  for (const raw of value['items'] as unknown[]) {
    if (!isFields(raw) || !isSlot(raw['slot']) || !isVersion(raw['v']) || typeof raw['of'] !== 'string' || raw['of'].length > MARK_LIMITS.subjectChars + 1) return undefined
    if (raw['size'] !== 's' && raw['size'] !== 'm') return undefined
    items.push({ slot: raw['slot'], v: raw['v'], of: raw['of'], size: raw['size'] })
  }
  return { type: 'subjects', doc, items }
}
