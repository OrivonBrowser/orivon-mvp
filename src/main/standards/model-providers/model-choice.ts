// What the person chose for a connection, and the rules that keep it true: the model a call that names none runs, and the effort it is asked to work at.
// Plain TypeScript over the list a connection offers, whatever route it speaks (a service's list, or the models the person's Claude Code offers). The
// choice is the person's, so a request to change it is checked here against what the connection lists now; a choice kept that the list no longer holds is
// not an error and is never applied (`runsAs`, `effortOn`).
import { isEffortLevel } from './model-types.js'
import type { EffortLevel } from './model-types.js'

/** What is kept of the choice: each field is absent when the person chose none and the connection's own default stands. */
export interface StoredChoice {
  readonly model?: string
  readonly effort?: EffortLevel
}

/** A model a connection offers, as far as the choice needs: its id and the efforts it takes (none for one that takes no choice of effort). */
export interface Choosable {
  readonly id: string
  readonly effortLevels: readonly EffortLevel[]
}

/** A change to the choice: a field left out stays as it is, `null` returns it to the default. */
export interface ChoiceChange {
  readonly model?: string | null
  readonly effort?: EffortLevel | null
}

export type ChoiceRefusal = 'unknown-model' | 'no-effort'

export type ChoiceResult = { readonly ok: true, readonly choice: StoredChoice } | { readonly ok: false, readonly reason: ChoiceRefusal }

/** Why the person's choice was not kept: the connection is not there, the model is not one it lists, the effort is not one the model that will run takes, or the choice could not be written. */
export type ChooseRefusal = ChoiceRefusal | 'unknown-connection' | 'not-saved'
export type ChooseResult = { readonly ok: true } | { readonly ok: false, readonly reason: ChooseRefusal }

/** The ids of a list of models: all a check of the person's model needs of them. */
type Listed = ReadonlyArray<{ readonly id: string }>

/** Whether the connection still lists the model the person chose. A choice of none is never missing. */
export const modelListed = (models: Listed, stored: StoredChoice): boolean => stored.model === undefined || models.some((model) => model.id === stored.model)

/** The model a call that names none runs: the one the person chose while the list still holds it, else the connection's default. */
export const runsAs = (models: Listed, defaultId: string, stored: StoredChoice): string => stored.model !== undefined && modelListed(models, stored) ? stored.model : defaultId

/** The effort `model` takes of the one wanted: the level itself when the model lists it, else none, and the model's own default applies. */
export const effortOn = (model: Choosable | undefined, wanted: string | undefined): EffortLevel | undefined => model?.effortLevels.find((level) => level === wanted)

/** Whether the effort the person chose is one the model that runs without being named takes. A choice of none is never missing. */
export function effortListed (models: readonly Choosable[], defaultId: string, stored: StoredChoice): boolean {
  if (stored.effort === undefined) return true
  return effortOn(models.find((model) => model.id === runsAs(models, defaultId, stored)), stored.effort) !== undefined
}

/** Whether `value` is what the page may send as an effort: a level, `null` to clear it, or nothing. */
export const isEffortChange = (value: unknown): value is EffortLevel | null | undefined => value === undefined || value === null || isEffortLevel(value)

/**
 * The choice `change` makes of `stored`, or why it cannot be made. A model must be one the list holds, and an effort one the model that will run takes: the
 * chosen model, or the default when none is. A model the list no longer holds, kept earlier, is forgotten by any change; an effort the model that will run
 * does not take is forgotten with it unless the change names one, which is then refused.
 */
export function changeChoice (models: readonly Choosable[], defaultId: string, stored: StoredChoice, change: ChoiceChange): ChoiceResult {
  const kept = modelListed(models, stored) ? stored.model : undefined
  const model = change.model === undefined ? kept : change.model ?? undefined
  if (model !== undefined && !models.some((each) => each.id === model)) return { ok: false, reason: 'unknown-model' }
  const takes = models.find((each) => each.id === (model ?? defaultId))?.effortLevels ?? []
  const asked = change.effort === undefined ? stored.effort : change.effort ?? undefined
  if (change.effort !== undefined && change.effort !== null && !takes.includes(change.effort)) return { ok: false, reason: 'no-effort' }
  const effort = asked !== undefined && takes.includes(asked) ? asked : undefined
  return { ok: true, choice: { ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) } }
}

/** A model as the Models page is told of it: what it is called, what the program says of it (nothing for a service's model) and the efforts it takes. */
export interface ChoiceOffer extends Choosable {
  readonly name: string
  readonly description: string
}

/** What the page is told of one connection's choice: the models it may choose from, what is chosen, and whether the connection still offers it. */
export interface ChoiceView {
  readonly models: readonly ChoiceOffer[]
  /** The id a call that names no model runs while none is chosen (or the one chosen is gone). */
  readonly defaultModel: string
  /** The id chosen, or null for the default. It is the one kept even when the list no longer holds it, so that the page can say so. */
  readonly model: string | null
  readonly effort: EffortLevel | null
  /** False only when a model is chosen and the connection no longer lists it. */
  readonly modelListed: boolean
  /** False only when an effort is chosen and the model that runs does not take it. */
  readonly effortListed: boolean
}

export function choiceView (models: readonly ChoiceOffer[], defaultId: string, stored: StoredChoice): ChoiceView {
  return {
    models: models.map(({ id, name, description, effortLevels }) => ({ id, name, description, effortLevels: [...effortLevels] })),
    defaultModel: defaultId,
    model: stored.model ?? null,
    effort: stored.effort ?? null,
    modelListed: modelListed(models, stored),
    effortListed: effortListed(models, defaultId, stored)
  }
}

/** How a report states whether the model the person chose is still on the connection's list, in fixed words and never the id. */
export const MODEL_STATES = ['none', 'listed', 'not-listed'] as const
export type ModelState = typeof MODEL_STATES[number]

export const modelStateOf = (models: Listed, stored: StoredChoice): ModelState => stored.model === undefined ? 'none' : modelListed(models, stored) ? 'listed' : 'not-listed'

/** The word a report uses for the effort of a connection that has none chosen. */
export const MODEL_DEFAULT_EFFORT = 'model-default'

/** What a bug report says of what the person chose for a connection: fixed words, never the id of a model. */
export interface ChoiceStatus {
  /** `none` when no model is chosen, else whether the connection still lists the one chosen. */
  readonly model: ModelState
  /** The level chosen, or `model-default` when none is. */
  readonly effort: string
}

export const choiceStatusOf = (models: Listed, stored: StoredChoice): ChoiceStatus => ({ model: modelStateOf(models, stored), effort: stored.effort ?? MODEL_DEFAULT_EFFORT })

/** The choice as a file keeps it, or nothing when it holds no valid field: a model is a short text, an effort one of the levels. */
export function storedChoiceOf (value: unknown, maxModelChars: number): StoredChoice {
  if (typeof value !== 'object' || value === null) return {}
  const raw = value as Record<string, unknown>
  const model = typeof raw['model'] === 'string' && raw['model'] !== '' && raw['model'].length <= maxModelChars ? raw['model'] : undefined
  const effort = isEffortLevel(raw['effort']) ? raw['effort'] : undefined
  return { ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) }
}
