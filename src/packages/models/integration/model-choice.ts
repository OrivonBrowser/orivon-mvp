// What the person chose for a connection, and the rules that keep it true: the model a call that names none runs, and the effort it is asked to work at.
// Plain TypeScript over the list a connection offers, whatever route it speaks. The
// choice is the person's, so a request to change it is checked here against what the connection lists now; a choice kept that the list no longer holds is
// not an error and is never applied (`runsAs`, `effortOn`).
import type { EffortLevel, ModelOffer } from '../gui-wire.js'

/** The reasoning efforts a model may be asked to work at, lowest first. */
export const EFFORT_LEVELS: readonly EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max']
export const isEffortLevel = (value: unknown): value is EffortLevel => (EFFORT_LEVELS as readonly unknown[]).includes(value)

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

export type ChoiceView = import('../gui-wire.js').ModelChoice

export function choiceView (models: readonly ModelOffer[], defaultId: string, stored: StoredChoice): ChoiceView {
  return {
    models: models.map(({ id, name, description, effortLevels }) => ({ id, name, description, effortLevels: [...effortLevels] })),
    defaultModel: defaultId,
    model: stored.model ?? null,
    effort: stored.effort ?? null,
    modelListed: modelListed(models, stored),
    effortListed: effortListed(models, defaultId, stored)
  }
}

/** What a bug report says of what the person chose: fixed words, never the id of a model. */
export const choiceStatusOf = (models: Listed, stored: StoredChoice): string => `${stored.model === undefined ? 'none' : modelListed(models, stored) ? 'listed' : 'not-listed'}.${stored.effort ?? 'default'}`

/** The choice as a file keeps it, or nothing when it holds no valid field: a model is a short text, an effort one of the levels. */
export function storedChoiceOf (value: unknown, maxModelChars: number): StoredChoice {
  if (typeof value !== 'object' || value === null) return {}
  const raw = value as Record<string, unknown>
  const model = typeof raw['model'] === 'string' && raw['model'] !== '' && raw['model'].length <= maxModelChars ? raw['model'] : undefined
  const effort = isEffortLevel(raw['effort']) ? raw['effort'] : undefined
  return { ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) }
}
