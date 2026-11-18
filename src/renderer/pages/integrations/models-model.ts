// What the Models page works out from the list main sent, with no DOM: one view model for each connection (its words, its tone and the buttons it
// offers), and which rows a new list changes, so a connection whose health changed redraws its row and no other. A view model is made of
// known fields alone: whatever else a reply carried never reaches a row.
import type { ModelRowView, ModelsList } from '../../../main/standards/models-view.js'
import { choiceOf } from './models-choice.js'
import type { ChoiceModel } from './models-choice.js'
import { BILLING_WORDS, ROW_BUTTONS, healthWords, kindWords, modelsWords, removeWords, usageWords } from './model-words.js'
import type { Tone } from './model-words.js'

export type RowAction = 'check' | 'resume' | 'signIn' | 'remove'

export interface RowModel {
  readonly id: string
  /** The id of the bundled mark of the service the connection is, when it names one. */
  readonly icon: string | undefined
  readonly title: string
  readonly kindLine: string
  readonly billing: string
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
  readonly choice: ChoiceModel | null
  /** The sentence of the question that asks before Remove: what it drops. */
  readonly removeWords: string
  readonly removeLabel: string
  /** Everything above in one string: two rows with the same signature draw the same. */
  readonly signature: string
}

/** What a row offers in its state: the way to make it work again, then Remove. */
function actionsOf (row: ModelRowView, now: number): RowModel['actions'] {
  const remove = { action: 'remove' as const, label: row.kind === 'claude-code' ? ROW_BUTTONS.disconnect : ROW_BUTTONS.remove }
  // A spent plan waits until the time it is asked again; a connection paid per request is asked on every call, so there is nothing to bring forward.
  if (row.state === 'usage-limit') return row.retryAt !== undefined && row.retryAt > now ? [{ action: 'resume', label: ROW_BUTTONS.tryAgain }, remove] : [remove]
  if (row.state === 'needs-sign-in' && row.kind === 'chatgpt-plan') return [{ action: 'signIn', label: ROW_BUTTONS.signIn }, remove]
  if (row.state === 'needs-sign-in' && row.kind === 'claude-code') return [{ action: 'check', label: ROW_BUTTONS.check }, remove]
  // A key the service refused is not replaced here: the person removes the connection and connects again with a new key.
  if (row.state !== 'connected' && row.kind !== 'chatgpt-plan') return [{ action: 'check', label: ROW_BUTTONS.check }, remove]
  return [remove]
}

export function rowModel (row: ModelRowView, index: number, total: number, now: number): RowModel {
  const health = healthWords(row, now)
  const parts = {
    id: row.id,
    icon: row.icon,
    title: row.name,
    kindLine: kindWords(row),
    billing: BILLING_WORDS[row.billing].label,
    billingDetail: BILLING_WORDS[row.billing].detail,
    models: modelsWords(row.models),
    health,
    usage: usageWords(row),
    position: index + 1,
    canUp: index > 0,
    canDown: index < total - 1,
    actions: actionsOf(row, now),
    choice: choiceOf(row),
    removeWords: removeWords(row),
    removeLabel: row.kind === 'claude-code' ? ROW_BUTTONS.disconnect : ROW_BUTTONS.remove
  }
  return { ...parts, signature: JSON.stringify(parts) }
}

export const rowModels = (list: Pick<ModelsList, 'rows'>, now: number): RowModel[] => list.rows.map((row, at) => rowModel(row, at, list.rows.length, now))

/** What a new list does to the rows drawn: the ones to make again (new, or drawn differently), the ones to leave as they are, and the ones that are gone. */
export interface RowDiff {
  readonly make: readonly string[]
  readonly keep: readonly string[]
  readonly gone: readonly string[]
}

export function diffRows (drawn: ReadonlyMap<string, string>, next: readonly Pick<RowModel, 'id' | 'signature'>[]): RowDiff {
  const make: string[] = []
  const keep: string[] = []
  for (const row of next) (drawn.get(row.id) === row.signature ? keep : make).push(row.id)
  const ids = new Set(next.map((row) => row.id))
  return { make, keep, gone: [...drawn.keys()].filter((id) => !ids.has(id)) }
}
