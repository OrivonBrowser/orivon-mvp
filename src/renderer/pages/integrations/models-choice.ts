// What a connected row of the Models page offers of the person's choice, worked out from what main sent with no DOM: the model list with "Default" first,
// the effort list of the model that runs, the description or the line that says a choice is gone, and whether the program can be asked again. The
// view draws it as it is; main decides what a choice may be, and a request it refuses is said in its words.
import type { ModelRowView } from '../../../main/standards/models-view.js'
import { CHOICE_WORDS, EFFORT_WORDS, defaultModelWords } from './model-words.js'

/** One option of a select. `value` is what is sent when it is chosen (`''` is the default); a `gone` option stands for a choice no longer offered and cannot be chosen. */
export interface ChoiceOption {
  readonly value: string
  readonly label: string
  readonly gone?: true
}

/** One select with the line under it: the option shown is `selected`, an index, so no id of a model has to differ from a marker. */
export interface ChoiceSelect {
  readonly options: readonly ChoiceOption[]
  readonly selected: number
  /** The line under the select: a description, or what is gone. Empty when there is none. */
  readonly note: string
  /** Whether `note` says a choice is gone, so the page words it as a notice. */
  readonly gone: boolean
}

export interface ChoiceModel {
  readonly model: ChoiceSelect
  /** Absent when the model that runs takes no effort and none is chosen. */
  readonly effort: ChoiceSelect | null
  readonly help: string
  /** The person's Claude Code can be asked for its models again. */
  readonly detect: boolean
}

type Models = ModelRowView['models']

/** Whether a model is the connection's default listed under a name of its own, which the first option already is. */
const isDefaultAlias = (model: Models[number], defaultModel: string): boolean => model.id === defaultModel && /^default\b/i.test(model.name)

/** Whether the row draws the choice: it is on, connected and lists models. */
export const offersChoice = (row: Pick<ModelRowView, 'on' | 'state' | 'models'>): boolean => row.on && row.state === 'connected' && row.models.length > 0

function modelSelect (row: ModelRowView): ChoiceSelect {
  const { models, choice } = row
  const defaultModel = models.find((model) => model.id === choice.defaultModel)
  const options: ChoiceOption[] = [{ value: '', label: defaultModelWords(defaultModel?.name ?? '') }]
  for (const model of models) if (!isDefaultAlias(model, choice.defaultModel)) options.push({ value: model.id, label: model.name })
  // A model that is chosen and no longer listed is shown as such: the default runs, and choosing the default (or any model) clears it.
  if (choice.model !== null && !choice.modelListed) {
    return { options: [{ value: '', label: CHOICE_WORDS.modelGone, gone: true }, ...options], selected: 0, note: CHOICE_WORDS.modelStale, gone: true }
  }
  const at = choice.model === null ? -1 : options.findIndex((option) => option.value === choice.model)
  const shown = at < 1 ? defaultModel : models.find((model) => model.id === choice.model)
  return { options, selected: Math.max(at, 0), note: shown?.description ?? '', gone: false }
}

/** The model that runs for a call that names none: the one chosen while it is listed, else the default. */
const runningOf = (row: ModelRowView): Models[number] | undefined => {
  const { models, choice } = row
  return models.find((model) => model.id === (choice.model !== null && choice.modelListed ? choice.model : choice.defaultModel))
}

function effortSelect (row: ModelRowView): ChoiceSelect | null {
  const levels = runningOf(row)?.effortLevels ?? []
  const { effort, effortListed } = row.choice
  const options: ChoiceOption[] = [{ value: '', label: CHOICE_WORDS.effortDefault }, ...levels.map((level): ChoiceOption => ({ value: level, label: EFFORT_WORDS[level] }))]
  if (effort !== null && !effortListed) {
    return { options: [{ value: '', label: CHOICE_WORDS.effortGone, gone: true }, ...options], selected: 0, note: CHOICE_WORDS.effortStale, gone: true }
  }
  if (levels.length === 0) return null
  const at = effort === null ? -1 : options.findIndex((option) => option.value === effort)
  return { options, selected: Math.max(at, 0), note: '', gone: false }
}

/** The choice a row offers, or none for a row that is not connected or lists no model. */
export function choiceOf (row: ModelRowView): ChoiceModel | null {
  if (!offersChoice(row)) return null
  const effort = effortSelect(row)
  return { model: modelSelect(row), effort, help: effort === null ? '' : CHOICE_WORDS.effortHelp, detect: row.kind === 'claude-code' }
}
