// What the question page accepts from main, checked once at the edge so the
// drawing code can rely on the shape. Anything else closes the panel rather
// than drawing a half-formed question.
import type { QuestionKind, QuestionView } from '../../../main/shell/question/question-spec.js'

const KINDS: readonly string[] = ['consent', 'confirm', 'notice', 'page-alert', 'page-confirm', 'page-prompt']
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const optionalString = (value: unknown): boolean => value === undefined || typeof value === 'string'
const RISKS: readonly unknown[] = ['low', 'medium', 'high', 'severe']
const LEVELS: readonly unknown[] = [1, 2, 3, 4]
const optionalBoolean = (value: unknown): boolean => value === undefined || typeof value === 'boolean'
const numbers = (value: unknown): boolean => Array.isArray(value) && value.every((index) => typeof index === 'number')

export function isQuestionView (value: unknown): value is QuestionView {
  if (!isRecord(value)) return false
  const { id, kind, message, buttons, cancelId, guarded, focus, input, guardMs } = value
  return typeof id === 'string' && typeof kind === 'string' && KINDS.includes(kind) && typeof message === 'string' &&
    Array.isArray(buttons) && buttons.length > 0 && buttons.every((label) => typeof label === 'string') &&
    typeof cancelId === 'number' && Array.isArray(guarded) && guarded.every((index) => typeof index === 'number') &&
    numbers(value['doublePress']) && numbers(value['doublePressWhenRisky']) && typeof value['doubleNote'] === 'string' && typeof value['doublePressMs'] === 'number' &&
    (focus === 'dialog' || typeof focus === 'number') && typeof guardMs === 'number' && (typeof value['warning'] === 'boolean' || value['warning'] === 'highest') &&
    optionalString(value['title']) && optionalString(value['detail']) && optionalString(value['origin']) && optionalString(value['checkboxLabel']) &&
    (input === undefined || (isRecord(input) && typeof input['initial'] === 'string' && typeof input['max'] === 'number')) &&
    optionalString(value['choicesNote']) && optionalString(value['optionsLabel']) && optionalString(value['link']) && optionalString(value['icon']) && isChoiceList(value['choices']) && isRoom(value['room']) &&
    (value['risk'] === undefined || RISKS.includes(value['risk'])) && isBadge(value['badge']) &&
    Array.isArray(value['facts']) && value['facts'].every((fact) => typeof fact === 'string') && isOptionList(value['options'])
}

/** The room the window leaves the card: a height in pixels, or nothing. */
export const isRoom = (value: unknown): value is number | undefined => value === undefined || (typeof value === 'number' && Number.isFinite(value) && value > 0)

function isBadge (value: unknown): boolean {
  return value === undefined || (isRecord(value) && (value['level'] === null || LEVELS.includes(value['level'])) && optionalString(value['by']))
}

function isOptionList (value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.length > 0 && value.every((entry) => isRecord(entry) && typeof entry['id'] === 'string' && typeof entry['message'] === 'string' &&
    optionalString(entry['detail']) && optionalString(entry['tag']) && (entry['score'] === undefined || entry['score'] === null || LEVELS.includes(entry['score'])) && optionalBoolean(entry['selected'])))
}

/** A number on a row: whole and between its bounds, or empty (`null`) where the row says in words what an empty box means. */
function isAmount (value: unknown): boolean {
  if (value === undefined) return true
  if (!isRecord(value) || ![value['min'], value['max']].every((number) => Number.isSafeInteger(number)) || typeof value['before'] !== 'string' || typeof value['after'] !== 'string') return false
  if (value['emptyWords'] !== undefined && (typeof value['emptyWords'] !== 'string' || value['emptyWords'] === '')) return false
  if (value['value'] === null) return value['emptyWords'] !== undefined
  return Number.isSafeInteger(value['value']) && (value['min'] as number) <= (value['value'] as number) && (value['value'] as number) <= (value['max'] as number)
}

function isChoiceList (value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.every((entry) => isRecord(entry) && typeof entry['id'] === 'string' && typeof entry['icon'] === 'string' && typeof entry['message'] === 'string' && optionalString(entry['detail']) &&
    optionalBoolean(entry['warning']) && optionalBoolean(entry['on']) && optionalBoolean(entry['fixed']) && optionalString(entry['tag']) && (entry['risk'] === undefined || RISKS.includes(entry['risk'])) && isAmount(entry['amount'])))
}

/** The kinds a page can raise: drawn as the page's own words, never as the browser's. */
export const isPageQuestion = (kind: QuestionKind): boolean => kind.startsWith('page-')

/** Cancel first, then the rest in the order given: the way out is always on the left, as in every other sheet. */
export function displayOrder (buttons: readonly string[], cancelId: number): number[] {
  const rest = buttons.map((_, index) => index).filter((index) => index !== cancelId)
  return cancelId >= 0 && cancelId < buttons.length ? [cancelId, ...rest] : rest
}

/** The button drawn filled: the first that is not the way out, and at the highest level the way out itself. */
export function filledIndex (view: { readonly buttons: readonly string[], readonly cancelId: number, readonly warning: boolean | 'highest' }): number {
  return view.warning === 'highest' ? view.cancelId : primaryIndex(view.buttons, view.cancelId)
}

/** The button that accepts: the first one that is not the way out. */
export function primaryIndex (buttons: readonly string[], cancelId: number): number {
  return displayOrder(buttons, cancelId).find((index) => index !== cancelId) ?? -1
}
