// The "other kinds of names" control: the kinds the integrations bring, each with a way to its page, and the person's own, with a form to add, edit and
// remove them. One view is kept across redraws, so a draft in the form, its messages and the keyboard survive them.
import { h } from '../shared/dom.js'
import { pencilIcon } from '../shared/icons.js'
import { createDraftForm } from './controls/draft-form.js'
import type { FormField } from './controls/draft-form.js'
import { removeButton } from './controls/remove-button.js'
import { draftOf, emptyDraft, exampleText, problemFor } from './own-names-form.js'
import type { Draft, Field } from './own-names-form.js'
import type { NameKind, OwnNameRow, OwnNamesPart } from './own-names-part.js'
import type { SettingsState } from './state.js'

const FIELDS: ReadonlyArray<FormField<Field>> = [
  { field: 'name', label: 'Name', placeholder: 'for example: My GitHub', maxLength: 200 },
  { field: 'written', label: 'How you write it, with each changing part in braces', placeholder: '~{name}', maxLength: 200 },
  { field: 'opens', label: 'What it opens', placeholder: 'https://github.com/{name}', maxLength: 2048 }
]

interface OwnNamesView {
  readonly root: HTMLElement
  update: (part: OwnNamesPart) => void
  takeFocus: () => HTMLElement | null
}

function createView (): OwnNamesView {
  let part: OwnNamesPart | null = null
  const kindsTitle = h('p', { className: 'own-names-heading', textContent: 'From integrations' })
  const kinds = h('ul', { className: 'saved-items own-name-kinds', role: 'list', ariaLabel: 'Kinds of names from integrations' })
  const ownTitle = h('p', { className: 'own-names-heading', textContent: 'Added by you' })
  const list = h('ul', { className: 'saved-items own-name-items', role: 'list', ariaLabel: 'Ways of writing addresses that you added' })
  const empty = h('p', { className: 'muted own-names-empty', textContent: 'No other kinds of names yet.' })
  const note = h('p', { className: 'muted saved-note own-name-note', textContent: 'This window is private, so names cannot be added or changed here.' })
  note.hidden = true
  const editButton = (id: string): HTMLElement | null => list.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"] .own-name-edit`)

  const preview = h('p', { className: 'own-name-example', role: 'status' })
  let asked = 0
  const showExample = (draft: Draft): void => {
    const mine = ++asked
    void part?.example(draft).then((found) => { if (mine === asked) preview.textContent = exampleText(found) })
  }

  const draftForm = createDraftForm<Field>({
    kind: 'own-name',
    fields: FIELDS,
    addLabel: 'Add',
    addTitle: 'Add a way of writing addresses',
    editTitle: 'Edit a way of writing addresses',
    emptyDraft,
    editButton,
    preview: { node: preview, update: showExample },
    submit: async (id, draft) => {
      if (part === null) return null
      const refusal = id === null ? await part.add(draft) : await part.update(id, draft)
      return refusal === null ? null : problemFor(refusal)
    }
  })
  const root = h('div', { className: 'saved-list own-names' }, kindsTitle, kinds, ownTitle, list, empty, note, draftForm.addButton, draftForm.form)
  root.dataset['keepFocus'] = 'true'

  function kindRow (kind: NameKind, current: OwnNamesPart): HTMLElement {
    return h('li', { className: 'saved-item own-name-kind' },
      h('span', { className: 'saved-name', textContent: kind.by, title: kind.by }),
      h('span', { className: 'saved-detail', textContent: kind.sample, title: kind.sample }),
      h('span', { className: 'saved-actions own-name-kind-actions' },
        h('button', { className: 'link-btn own-name-manage', type: 'button', textContent: 'Manage', ariaLabel: `Manage ${kind.by}`, onclick: () => { current.manage(kind.row) } })))
  }

  function ownRow (entry: OwnNameRow, current: OwnNamesPart): HTMLElement {
    const item = h('li', { className: 'saved-item own-name-item' },
      h('span', { className: 'saved-name', textContent: entry.name, title: entry.name }),
      h('kbd', { textContent: entry.written, title: 'Written' }),
      h('span', { className: 'saved-detail', textContent: entry.opens, title: entry.opens }))
    if (!current.isPrivate) {
      item.append(h('span', { className: 'saved-actions own-name-actions' },
        h('button', { className: 'btn icon own-name-edit', type: 'button', title: 'Edit', ariaLabel: `Edit ${entry.name}`, onclick: () => { draftForm.open(entry.id, draftOf(entry)) } }, pencilIcon()),
        removeButton('own-name-remove', entry.name, async () => await current.remove(entry.id))))
    }
    item.dataset['id'] = entry.id
    return item
  }

  return {
    root,
    update: (current) => {
      part = current
      kinds.replaceChildren(...current.kinds.map((kind) => kindRow(kind, current)))
      list.replaceChildren(...current.names.map((entry) => ownRow(entry, current)))
      kinds.hidden = kindsTitle.hidden = current.kinds.length === 0
      list.hidden = ownTitle.hidden = current.names.length === 0
      empty.hidden = current.kinds.length > 0 || current.names.length > 0
      note.hidden = !current.isPrivate
      draftForm.setReadOnly(current.isPrivate)
    },
    takeFocus: () => {
      const id = draftForm.takeFocus()
      return id === null ? null : editButton(id)
    }
  }
}

let view: OwnNamesView | null = null

export function renderOwnNames (state: SettingsState): HTMLElement {
  view ??= createView()
  view.update(state.part<OwnNamesPart>('ownNames'))
  const target = view.takeFocus()
  if (target !== null) queueMicrotask(() => { target.focus() })
  return view.root
}
