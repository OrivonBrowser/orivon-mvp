// The button that opens a form and the form itself, for a list a person adds to and edits in place (search engines, ways of writing addresses).
// The form lives in one node across redraws, so a draft, its messages and the keyboard survive them.
import { h } from '../../shared/dom.js'
import { plusIcon } from '../../shared/icons.js'

export interface FormField<F extends string> {
  readonly field: F
  readonly label: string
  readonly placeholder: string
  readonly maxLength: number
}

/** A refusal in a person's words, under `field`, or under the form when it is null. */
export interface Problem<F extends string> {
  readonly field: F | null
  readonly text: string
}

export interface DraftFormOptions<F extends string> {
  /** The class prefix of this list's own rules, beside the shared `saved-` ones. */
  readonly kind: string
  readonly fields: ReadonlyArray<FormField<F>>
  readonly addLabel: string
  readonly addTitle: string
  readonly editTitle: string
  readonly emptyDraft: () => Record<F, string>
  /** Saves the draft, `id` null for a new entry; the problem, or null when it was taken. */
  readonly submit: (id: string | null, draft: Record<F, string>) => Promise<Problem<F> | null>
  /** The Edit button of the row `id`, for the keyboard after its form closes. */
  readonly editButton: (id: string) => HTMLElement | null
  /** A line under the fields that follows what is typed, given each draft as it changes. */
  readonly preview?: { readonly node: HTMLElement, readonly update: (draft: Record<F, string>) => void }
}

export interface DraftForm<F extends string> {
  readonly addButton: HTMLElement
  readonly form: HTMLElement
  open: (id: string | null, draft: Record<F, string>) => void
  /** A list that cannot be changed closes the form and hides the button. */
  setReadOnly: (readOnly: boolean) => void
  /** The id of the row whose Edit is to be focused once the list is drawn again, once. */
  takeFocus: () => string | null
}

export function createDraftForm<F extends string> (options: DraftFormOptions<F>): DraftForm<F> {
  const { kind } = options
  /** Undefined while closed; null while adding. */
  let editing: string | null | undefined
  let readOnly = false
  let focusId: string | null = null

  const inputs = {} as Record<F, HTMLInputElement>
  const problems = {} as Record<F, HTMLElement>
  const names = options.fields.map(({ field }) => field)
  const draft = (): Record<F, string> => Object.fromEntries(names.map((field) => [field, inputs[field].value])) as Record<F, string>

  const fields = options.fields.map(({ field, label, placeholder, maxLength }) => {
    const input = h('input', { className: 'text', type: 'text', placeholder, maxLength, autocomplete: 'off', spellcheck: false })
    // The draft lives in this node, so a redraw may come at any time and hands the keyboard straight back to it.
    input.dataset['settled'] = 'true'
    const problem = h('p', { className: 'problem', role: 'alert' })
    input.addEventListener('input', () => { clearProblems(); options.preview?.update(draft()) })
    inputs[field] = input
    problems[field] = problem
    return h('label', { className: 'field' }, h('span', { textContent: label }), input, problem)
  })
  const formProblem = h('p', { className: 'problem', role: 'alert' })
  const title = h('h4', { className: `saved-form-title ${kind}-form-title` })
  const save = h('button', { className: 'btn primary', type: 'button', textContent: 'Save', onclick: () => { void submit() } })
  const cancel = h('button', { className: 'btn', type: 'button', textContent: 'Cancel', onclick: () => { close() } })
  const form = h('div', { className: `saved-form ${kind}-form`, role: 'group' }, title, ...fields,
    ...(options.preview === undefined ? [] : [options.preview.node]), formProblem, h('div', { className: 'btn-row' }, cancel, save))
  form.hidden = true
  form.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); void submit() }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
  })

  const addButton = h('button', { className: `btn saved-add ${kind}-add`, type: 'button', onclick: () => { open(null, options.emptyDraft()) } }, plusIcon(), h('span', { textContent: options.addLabel }))

  function clearProblems (): void {
    for (const field of names) {
      problems[field].textContent = ''
      inputs[field].setAttribute('aria-invalid', 'false')
    }
    formProblem.textContent = ''
  }

  function open (id: string | null, values: Record<F, string>): void {
    editing = id
    clearProblems()
    for (const field of names) inputs[field].value = values[field]
    title.textContent = id === null ? options.addTitle : options.editTitle
    form.hidden = false
    addButton.hidden = true
    options.preview?.update(draft())
    inputs[names[0] as F].focus()
  }

  function close (): void {
    const edited = editing ?? null
    editing = undefined
    form.hidden = true
    addButton.hidden = readOnly
    focusId = edited
    if (edited === null) addButton.focus()
    else options.editButton(edited)?.focus()
  }

  async function submit (): Promise<void> {
    if (editing === undefined) return
    const values = draft()
    clearProblems()
    const problem = await options.submit(editing, values)
    if (problem === null) { close(); return }
    if (problem.field === null) { formProblem.textContent = problem.text; return }
    problems[problem.field].textContent = problem.text
    inputs[problem.field].setAttribute('aria-invalid', 'true')
    inputs[problem.field].focus()
  }

  return {
    addButton,
    form,
    open,
    setReadOnly: (value) => {
      readOnly = value
      if (value) { form.hidden = true; editing = undefined }
      addButton.hidden = value || editing !== undefined
    },
    takeFocus: () => {
      const id = focusId
      focusId = null
      return id
    }
  }
}
