// The choice of a model and an effort on a connected row: two selects with their lines, and the words the host refused a choice with. A change sends the one field that changed; the row is drawn again
// from the state the host sends next, so what is shown is what the host holds. Every control carries a `data-focus` key, so the keyboard comes back to it.
import type { EffortLevel } from '../gui-wire.js'
import type { ChoiceSelect } from './choice.js'
import { h } from './dom.js'
import type { RowModel } from './row-model.js'
import { CHOICE_WORDS, EFFORT_WORDS, choiceGroupWords } from './words.js'

/** The one field that changed. A field left out stays as it is, and `null` returns it to the default. */
export interface ChoiceChange {
  readonly model?: string | null
  readonly effort?: EffortLevel | null
}

export interface ChoiceHandlers {
  choose: (id: string, change: ChoiceChange) => void
  /** The words the host refused the last choice with, or an empty string. */
  refusal: (id: string) => string
}

const effortOf = (value: string): EffortLevel | null => (Object.keys(EFFORT_WORDS) as EffortLevel[]).find((level) => level === value) ?? null

/** An id safe to use in an `id` and an `aria-describedby` list: what names a connection is not drawn into one as it is. */
const safe = (id: string): string => id.replace(/[^A-Za-z0-9_-]/g, '_')

function selectOf (id: string, spec: ChoiceSelect, key: string, describedBy: readonly string[], onChange: (value: string) => void): HTMLSelectElement {
  const select = h('select', { className: 'select', id })
  for (const option of spec.options) select.append(h('option', { value: option.value, textContent: option.label, disabled: option.gone === true }))
  select.selectedIndex = spec.selected
  select.dataset['focus'] = key
  if (describedBy.length > 0) select.setAttribute('aria-describedby', describedBy.join(' '))
  select.addEventListener('change', () => { onChange(select.value) })
  return select
}

/** The choice under a row's name, or nothing for a row that offers none. */
export function modelChoice (model: RowModel, handlers: ChoiceHandlers): HTMLElement | null {
  const choice = model.choice
  if (choice === null) return null
  const base = `model-choice-${safe(model.id)}`
  const refusal = handlers.refusal(model.id)
  const refusalId = `${base}-refusal`
  const withRefusal = (ids: string[]): string[] => refusal === '' ? ids : [...ids, refusalId]

  const modelNoteId = `${base}-model-note`
  const modelSelect = selectOf(`${base}-model`, choice.model, `model:${model.id}:model`, withRefusal(choice.model.note === '' ? [] : [modelNoteId]), (value) => { handlers.choose(model.id, { model: value === '' ? null : value }) })
  const modelField = h('div', { className: 'model-choice-field' },
    h('label', { htmlFor: modelSelect.id, textContent: CHOICE_WORDS.model }),
    modelSelect,
    choice.model.note === '' ? null : h('p', { className: choice.model.gone ? 'model-choice-note gone' : 'muted model-choice-note', id: modelNoteId, textContent: choice.model.note }))

  let effortField: HTMLElement | null = null
  if (choice.effort !== null) {
    const noteId = `${base}-effort-note`
    const helpId = `${base}-effort-help`
    const effortSelect = selectOf(`${base}-effort`, choice.effort, `model:${model.id}:effort`, withRefusal([...(choice.effort.note === '' ? [] : [noteId]), helpId]), (value) => { handlers.choose(model.id, { effort: value === '' ? null : effortOf(value) }) })
    effortField = h('div', { className: 'model-choice-field' },
      h('label', { htmlFor: effortSelect.id, textContent: CHOICE_WORDS.effort }),
      effortSelect,
      choice.effort.note === '' ? null : h('p', { className: 'model-choice-note gone', id: noteId, textContent: choice.effort.note }),
      h('p', { className: 'muted model-choice-note', id: helpId, textContent: choice.help }))
  }

  const group = h('div', { className: 'model-choice', role: 'group' },
    modelField,
    effortField,
    refusal === '' ? null : h('p', { className: 'model-choice-refusal', id: refusalId, role: 'alert', textContent: refusal }))
  group.setAttribute('aria-label', choiceGroupWords(model.title))
  return group
}
