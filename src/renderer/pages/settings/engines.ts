// The "site search and keywords" control: every engine with its keyword, a way to make one the default, and
// for the person's own a form to add, edit and remove them. One view is kept across redraws: the page draws
// itself again on every change, and a draft in the form, its messages and the keyboard have to survive that.
import { h } from '../shared/dom.js'
import { pencilIcon } from '../shared/icons.js'
import { vettedIcon } from '../shared/service-icon.js'
import type { EngineView } from '../../../main/browsing/search-resolve.js'
import { createDraftForm } from './controls/draft-form.js'
import type { FormField } from './controls/draft-form.js'
import { removeButton } from './controls/remove-button.js'
import { draftOf, emptyDraft, markColor, markLetter, problemFor } from './engines-form.js'
import type { Field } from './engines-form.js'
import type { SettingsState } from './state.js'

const FIELD_LABELS: ReadonlyArray<FormField<Field>> = [
  { field: 'name', label: 'Name', placeholder: '', maxLength: 200 },
  { field: 'keyword', label: 'Keyword', placeholder: 'for example: w', maxLength: 200 },
  { field: 'template', label: 'Address with %s in place of the search', placeholder: 'https://example.org/search?q=%s', maxLength: 2048 }
]

interface EnginesView {
  readonly root: HTMLElement
  update: (state: SettingsState) => void
  /** The Edit button of the row just saved, to focus once the list is drawn again. */
  takeFocus: () => HTMLElement | null
}

function createView (): EnginesView {
  let state: SettingsState | null = null
  const list = h('ul', { className: 'saved-items engine-items', role: 'list' })
  const note = h('p', { className: 'muted saved-note engine-note', textContent: 'This window is private, so search engines cannot be added or changed here.' })
  note.hidden = true
  const editButton = (id: string): HTMLElement | null => list.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"] .engine-edit`)

  const draftForm = createDraftForm<Field>({
    kind: 'engine',
    fields: FIELD_LABELS,
    addLabel: 'Add search engine',
    addTitle: 'Add search engine',
    editTitle: 'Edit search engine',
    emptyDraft,
    editButton,
    submit: async (id, draft) => {
      if (state === null) return null
      const refusal = id === null ? await state.engines.add(draft) : await state.engines.update(id, draft)
      return refusal === null ? null : problemFor(refusal)
    }
  })
  const root = h('div', { className: 'saved-list engines' }, list, note, draftForm.addButton, draftForm.form)
  root.dataset['keepFocus'] = 'true'

  function row (engine: EngineView, current: SettingsState): HTMLElement {
    const isDefault = current.engines.defaultId === engine.id
    const own = (engine.kind === 'site' || engine.kind === 'custom') && !current.engines.isPrivate
    const mark = engineMark(engine)
    const actions = h('span', { className: 'saved-actions engine-actions' },
      isDefault
        ? h('span', { className: 'badge ok', textContent: 'Default' })
        : h('button', { className: 'link-btn engine-default', type: 'button', textContent: 'Make default', ariaLabel: `Make ${engine.name} the default search engine`, onclick: () => { void current.engines.makeDefault(engine.id) } }))
    if (own) {
      actions.append(h('button', {
        className: 'btn icon engine-edit', type: 'button', title: 'Edit', ariaLabel: `Edit ${engine.name}`,
        onclick: () => { draftForm.open(engine.id, draftOf(engine)) }
      }, pencilIcon()), removeButton('engine-remove', engine.name, async () => await current.engines.remove(engine.id)))
    } else {
      // The two button slots stay reserved, so "Make default" lines up in every row.
      actions.append(h('span', { className: 'engine-slot', ariaHidden: 'true' }), h('span', { className: 'engine-slot', ariaHidden: 'true' }))
    }
    const item = h('li', { className: 'saved-item engine-item' },
      mark,
      h('span', { className: 'saved-name engine-name', textContent: engine.name, title: engine.name }),
      // An engine of an integration is searched by its keyword while it holds one, else by being chosen as the default; a site's is removed on the Integrations page.
      engine.keyword === '' && engine.origin !== undefined
        ? h('span', { className: 'engine-origin', textContent: `from ${engine.origin}`, title: `Added from ${engine.origin}` })
        : h('kbd', { textContent: engine.keyword, title: 'Keyword' }),
      h('span', { className: 'saved-detail engine-template', textContent: engine.template, title: engine.template }),
      actions)
    item.dataset['id'] = engine.id
    return item
  }

  return {
    root,
    update: (current) => {
      state = current
      list.replaceChildren(...current.engines.engines.map((engine) => row(engine, current)))
      note.hidden = !current.engines.isPrivate
      draftForm.setReadOnly(current.engines.isPrivate)
    },
    takeFocus: () => {
      const id = draftForm.takeFocus()
      return id === null ? null : editButton(id)
    }
  }
}

/** The icon an engine is listed with: the one its own files carry, as main vetted it, else its first letter on a colour. */
function engineMark (engine: EngineView): HTMLElement {
  const src = vettedIcon(engine.iconUrl)
  if (src !== undefined) {
    const img = h('img', { className: 'engine-mark service-mark', src, alt: '', draggable: false })
    img.setAttribute('aria-hidden', 'true')
    return img
  }
  const mark = h('span', { className: 'mark engine-mark', textContent: markLetter(engine.name), ariaHidden: 'true' })
  mark.dataset['color'] = markColor(engine.name)
  return mark
}

let view: EnginesView | null = null

export function renderEngines (state: SettingsState): HTMLElement {
  view ??= createView()
  view.update(state)
  const target = view.takeFocus()
  if (target !== null) queueMicrotask(() => { target.focus() })
  return view.root
}
