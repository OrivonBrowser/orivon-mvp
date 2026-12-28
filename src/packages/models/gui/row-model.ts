// What the page works out from the state the host sent, with no DOM: one view model for each connection (its words, its tone and the buttons it offers), and which rows a new state changes, so a
// connection whose health changed redraws its row and no other. A view model is made of known fields alone: whatever else a message carried never reaches a row.
import type { ConnectionKind, ConnectionRow } from '../gui-wire.js'
import { choiceOf } from './choice.js'
import type { Choice } from './choice.js'
import { BILLING_WORDS, ROW_BUTTONS, healthWords, kindWords, modelsWords, removeWords, usageWords } from './words.js'
import type { Tone } from './words.js'

export type RowAction = 'check' | 'resume' | 'signIn' | 'turnOn' | 'turnOff' | 'remove'

/** The picture of the service a connection is, among the files of the packet; a server of no known service has none and shows a letter. */
const MARKS: Partial<Record<ConnectionKind, string>> = {
  openai: 'openai', 'chatgpt-plan': 'openai', anthropic: 'anthropic', gemini: 'gemini', xai: 'xai', openrouter: 'openrouter', ollama: 'ollama'
}

export const markPath = (kind: ConnectionKind): string | undefined => {
  const name = MARKS[kind]
  return name === undefined ? undefined : `/marks/${name}.png`
}

export interface RowModel {
  readonly id: string
  readonly mark: string | undefined
  readonly title: string
  readonly kindLine: string
  readonly billingDetail: string
  readonly models: string
  readonly health: { readonly tone: Tone, readonly words: string }
  readonly usage: string
  readonly position: number
  readonly canUp: boolean
  readonly canDown: boolean
  /** The buttons beside the health, in the order they are drawn; Remove is always last. */
  readonly actions: ReadonlyArray<{ readonly action: RowAction, readonly label: string }>
  /** The model and the effort the person may choose on this row, or none when it is not connected or lists no model. */
  readonly choice: Choice | null
  /** The sentence of the question that asks before Remove: what it drops. */
  readonly removeWords: string
  /** Everything above in one string: two rows with the same signature draw the same. */
  readonly signature: string
}

/** What a row offers in its state: the way to make it work again, then turning it off or on, then Remove. */
function actionsOf (row: ConnectionRow, now: number): RowModel['actions'] {
  const remove = { action: 'remove' as const, label: ROW_BUTTONS.remove }
  if (!row.on) return [{ action: 'turnOn', label: ROW_BUTTONS.turnOn }, remove]
  const rest = [{ action: 'turnOff' as const, label: ROW_BUTTONS.turnOff }, remove]
  // A spent plan waits until the time it is asked again; a connection paid per request is asked on every call, so there is nothing to bring forward.
  if (row.state === 'usage-limit') return row.retryAt !== undefined && row.retryAt > now ? [{ action: 'resume', label: ROW_BUTTONS.tryAgain }, ...rest] : rest
  if (row.state === 'needs-sign-in' && row.kind === 'chatgpt-plan') return [{ action: 'signIn', label: ROW_BUTTONS.signIn }, ...rest]
  // A key the service refused is not replaced here: the person removes the connection and connects again with a new key.
  if (row.state !== 'connected' && row.kind !== 'chatgpt-plan') return [{ action: 'check', label: ROW_BUTTONS.check }, ...rest]
  return rest
}

export function rowModel (row: ConnectionRow, index: number, total: number, now: number): RowModel {
  const parts = {
    id: row.id,
    mark: markPath(row.kind),
    title: row.name,
    kindLine: kindWords(row),
    billingDetail: BILLING_WORDS[row.billing].detail,
    models: modelsWords(row.choice.models),
    health: healthWords(row, now),
    usage: usageWords(row),
    position: index + 1,
    canUp: index > 0,
    canDown: index < total - 1,
    actions: actionsOf(row, now),
    choice: choiceOf(row),
    removeWords: removeWords(row)
  }
  return { ...parts, signature: JSON.stringify(parts) }
}

export const rowModels = (rows: readonly ConnectionRow[], now: number): RowModel[] => rows.map((row, at) => rowModel(row, at, rows.length, now))

/** What a new state does to the rows drawn: the ones to make again (new, or drawn differently) and the ones that are gone. */
export interface RowDiff {
  readonly make: readonly string[]
  readonly gone: readonly string[]
}

export function diffRows (drawn: ReadonlyMap<string, string>, next: readonly Pick<RowModel, 'id' | 'signature'>[]): RowDiff {
  const ids = new Set(next.map((row) => row.id))
  return { make: next.filter((row) => drawn.get(row.id) !== row.signature).map((row) => row.id), gone: [...drawn.keys()].filter((id) => !ids.has(id)) }
}
