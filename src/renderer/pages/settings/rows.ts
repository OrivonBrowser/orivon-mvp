// Draws one row and its control. A control changes a setting through the
// state, which asks main; main's answer, not the control, decides what the
// value is.
import { armEnded } from '../shared/armed.js'
import { h } from '../shared/dom.js'
import { renderClearData } from './clear-data.js'
import { renderEngines } from './engines.js'
import { renderPageList } from './controls/page-list.js'
import { renderUsage } from './usage-view.js'
import { renderWeb3sites } from './web3sites/web3sites-view.js'
import type { Control, Row } from './model.js'
import type { SettingsState } from './state.js'

let controlCount = 0

const SEARCH_ADDRESS_PROBLEM = 'That is not an address this can search with. It must start with https:// and contain %s where the search goes.'

function choiceOptions (control: Extract<Control, { type: 'choice' }>, state: SettingsState): Array<{ value: string, label: string }> {
  if (control.options !== undefined) return [...(typeof control.options === 'function' ? control.options(state) : control.options)]
  const description = state.description(control.key)
  if (description?.kind !== 'enum') return []
  return description.options.map((value) => ({ value, label: description.labels[value] ?? value }))
}

export function renderChoice (control: Extract<Control, { type: 'choice' }>, state: SettingsState, id: string): HTMLElement {
  const select = h('select', { className: 'select', id, disabled: control.locked?.(state) === true })
  for (const option of choiceOptions(control, state)) select.append(h('option', { value: option.value, textContent: option.label }))
  select.value = String(state.value(control.key))
  // A value no option stands for (an engine since removed) is read as the first option, as main reads it.
  if (select.selectedIndex === -1) select.selectedIndex = 0
  select.addEventListener('change', () => {
    // A choice can change what the page shows (another row, this row's help): it is finished once chosen, though it keeps focus.
    select.dataset['settled'] = 'true'
    if (control.intercept === undefined) {
      void state.set(control.key, select.value)
      return
    }
    void control.intercept(select.value, state).then((handled) => {
      if (handled) select.value = String(state.value(control.key))
      else void state.set(control.key, select.value)
    }, () => { select.value = String(state.value(control.key)) })
  })
  return select
}

/** A slider over an `int` setting: the readout follows the thumb as it moves, and the value is saved when the person lets go (a key press is a release). */
export function renderRange (control: Extract<Control, { type: 'range' }>, state: SettingsState, id: string): HTMLElement {
  const description = state.description(control.key)
  const spec = description?.kind === 'int' ? description : undefined
  const saved = (): number => {
    const value = state.value(control.key)
    return typeof value === 'number' ? value : spec?.default ?? 0
  }
  const shown = (value: number): string => `${String(value)}${control.unit}`
  // The type and the bounds first: a range input clamps whatever value it is given against the bounds it has by then.
  const input = h('input', { type: 'range', className: 'range', id, min: String(spec?.min ?? 0), max: String(spec?.max ?? 100), step: String(control.step), value: String(saved()) })
  const readout = h('span', { className: 'range-value', textContent: shown(saved()) })
  // The value is said by the slider itself (with its unit); the text beside it would be read a second time.
  readout.setAttribute('aria-hidden', 'true')
  const show = (value: number): void => {
    readout.textContent = shown(value)
    input.setAttribute('aria-valuetext', shown(value))
  }
  show(saved())
  // Moving the thumb again is unfinished, so a change made elsewhere does not redraw the page under the hand.
  input.addEventListener('input', () => {
    delete input.dataset['settled']
    show(Number(input.value))
  })
  input.addEventListener('change', () => {
    // A slider that was just used keeps the keyboard, and a focused input that is not settled holds every redraw (main.ts).
    input.dataset['settled'] = 'true'
    void state.set(control.key, Number(input.value)).then((error) => {
      if (error === null) return
      input.value = String(saved())
      show(saved())
    })
  })
  return h('span', { className: 'range-control' }, input, readout)
}

/** A switch that cannot act shows what is really happening: off when the setting has no effect, its saved value when it is locked. */
export function toggleState (control: Extract<Control, { type: 'toggle' }>, state: SettingsState): { readonly checked: boolean, readonly disabled: boolean } {
  const disabled = control.disabled?.(state) === true
  return { checked: !disabled && state.value(control.key) === true, disabled: disabled || control.locked?.(state) === true }
}

function renderToggle (control: Extract<Control, { type: 'toggle' }>, state: SettingsState, id: string): HTMLElement {
  const input = h('input', { type: 'checkbox', id, ...toggleState(control, state) })
  input.addEventListener('change', () => {
    // A click leaves the switch focused, and a focused input that is not settled holds every redraw (main.ts).
    input.dataset['settled'] = 'true'
    void state.set(control.key, input.checked)
  })
  return h('span', { className: 'switch' }, input, h('span', { className: 'track' }))
}

function renderText (control: Extract<Control, { type: 'text' }>, state: SettingsState, id: string): HTMLElement {
  const maxLength = state.description(control.key)?.kind === 'text' ? (state.description(control.key) as { maxLength: number }).maxLength : 2048
  const input = h('input', { className: 'text', type: 'text', id, placeholder: control.placeholder, maxLength, value: String(state.value(control.key) ?? ''), disabled: control.locked?.(state) === true })
  const problem = h('p', { className: 'problem', role: 'alert' })
  // Saved when the person is done (Enter or leaving the box), not on every key:
  // a half-typed address is not a value.
  input.addEventListener('change', () => {
    void state.set(control.key, input.value.trim()).then((error) => {
      input.setAttribute('aria-invalid', error === null ? 'false' : 'true')
      problem.textContent = error === null ? '' : control.problem ?? SEARCH_ADDRESS_PROBLEM
    })
  })
  return h('div', { className: 'text-control' }, input, problem)
}

/** A button that runs `control`, after a second click when it has a `confirm` label. */
export function renderAction (control: Extract<Control, { type: 'action' }>, state: SettingsState): HTMLElement {
  const button = h('button', { className: control.danger === true ? 'btn danger' : 'btn', type: 'button', textContent: control.label })
  let disarm: ReturnType<typeof setTimeout> | undefined
  button.addEventListener('click', () => {
    if (control.confirm !== undefined && disarm === undefined) {
      button.textContent = control.confirm
      button.classList.add('armed')
      disarm = setTimeout(() => {
        disarm = undefined
        button.textContent = control.label
        button.classList.remove('armed')
        // A redraw held back while this waited for its second click runs now.
        armEnded()
      }, 4000)
      return
    }
    const wasArmed = disarm !== undefined
    if (disarm !== undefined) clearTimeout(disarm)
    disarm = undefined
    button.textContent = control.label
    button.classList.remove('armed')
    void control.run(state)
    if (wasArmed) armEnded()
  })
  return button
}

function caps (keys: readonly string[]): HTMLElement {
  return h('span', { className: 'keys' }, ...keys.map((key) => h('kbd', { textContent: key })))
}

function renderShortcut (control: Extract<Control, { type: 'shortcut' }>, state: SettingsState): HTMLElement {
  const shortcuts = state.shortcuts
  const shortcut = shortcuts.rows.find((candidate) => candidate.id === control.id)
  if (shortcut === undefined) return h('span')
  const button = (label: string, onclick: () => void, title?: string): HTMLElement =>
    h('button', { className: 'link-btn', type: 'button', textContent: label, title: title ?? '', onclick })
  const mode = shortcuts.modeOf(control.id)

  if (mode.mode === 'recording') {
    return h('div', { className: 'shortcut' },
      h('span', { className: 'listening', textContent: 'Press the new shortcut…', role: 'status' }),
      button('Cancel', () => { void shortcuts.cancel(control.id) }))
  }
  if (mode.mode === 'conflict') {
    return h('div', { className: 'shortcut stacked' },
      h('p', { className: 'problem', role: 'alert', textContent: `That combination already belongs to "${mode.withLabel}".` }),
      h('div', { className: 'shortcut' },
        mode.canSwap ? button('Swap', () => { void shortcuts.swap(control.id) }, `"${mode.withLabel}" gets the keys "${shortcut.label}" has now`) : null,
        button('Cancel', () => { shortcuts.dismiss(control.id) })))
  }
  return h('div', { className: 'shortcut stacked' },
    mode.mode === 'problem' ? h('p', { className: 'problem', role: 'alert', textContent: mode.message }) : null,
    h('div', { className: 'shortcut' },
      shortcut.keys === null ? h('span', { className: 'muted', textContent: 'Not set' }) : caps(shortcut.keys),
      shortcut.aliases.length === 0 ? null : h('span', { className: 'muted also' }, 'Also ', ...shortcut.aliases.map((alias) => caps(alias))),
      button('Change', () => { void shortcuts.record(control.id) }),
      clearButton(shortcut.keys === null, button('Clear', () => { void shortcuts.clear(control.id) })),
      shortcut.isDefault ? null : button('Reset', () => { void shortcuts.reset(control.id) })))
}

/** A shortcut with no keys has nothing to clear, but keeps the button's room so Change stays in one column down the list. */
function clearButton (nothingToClear: boolean, button: HTMLElement): HTMLElement {
  if (!nothingToClear) return button
  button.setAttribute('disabled', '')
  button.setAttribute('aria-hidden', 'true')
  button.tabIndex = -1
  button.style.visibility = 'hidden'
  return button
}

export function renderRow (row: Row, state: SettingsState): HTMLElement {
  controlCount += 1
  const controlId = `control-${String(controlCount)}`
  const { control } = row
  let field: HTMLElement
  switch (control.type) {
    case 'choice': field = renderChoice(control, state, controlId); break
    case 'toggle': field = renderToggle(control, state, controlId); break
    case 'text': field = renderText(control, state, controlId); break
    case 'range': field = renderRange(control, state, controlId); break
    case 'pageList': field = renderPageList(control, state, controlId); break
    case 'action': {
      const button = renderAction(control, state)
      if (control.shows === undefined) { field = button; break }
      const shown = control.shows(state)
      field = h('span', { className: 'action-value' }, h('span', { className: control.wrap === true ? 'value wrap' : 'value', textContent: shown, title: shown }), button)
      break
    }
    case 'shortcut': field = renderShortcut(control, state); break
    case 'clearData': field = renderClearData(state); break
    case 'web3sites': field = renderWeb3sites(state, control.list); break
    case 'engines': field = renderEngines(state); break
    case 'usage': field = renderUsage(state); break
    case 'custom': field = control.render(state); break
    case 'info': field = h(control.keys === true ? 'kbd' : 'span', { className: 'value', textContent: control.text(state) }); break
  }

  const helpText = row.helpFor?.(state) ?? row.help ?? ''
  // A list is emptied by its own remove buttons, so it carries no Changed pill or Reset of its own.
  // A setting this window is held to is not a choice of the person's here, so it carries neither the pill nor a Reset.
  const changed = 'key' in control && control.type !== 'pageList' && !state.isHeld(control.key) && state.isChanged(control.key)
  const reset = changed
    ? h('button', {
      className: 'link-btn',
      type: 'button',
      textContent: 'Reset',
      title: 'Back to the default',
      onclick: () => { void state.reset(control.key) }
    })
    : null
  const labelsControl = control.type === 'choice' || control.type === 'toggle' || control.type === 'text' || control.type === 'range' || control.type === 'pageList'
  // A control that is more than one compact field (several checkboxes, a
  // list of apps, the usage-statistics block) stacks under its own label
  // full width, rather than squeezed beside it at the row's right edge.
  const isWide = control.type === 'web3sites' || control.type === 'engines' || control.type === 'usage' || control.type === 'clearData' || control.type === 'pageList' || (control.type === 'custom' && control.wide === true)
  return h('div', { className: isWide ? 'row wide' : 'row', id: `row-${row.id}` },
    h('div', { className: 'row-text' },
      labelsControl
        ? h('label', { className: 'row-label', htmlFor: controlId, textContent: row.label })
        : h('span', { className: 'row-label', textContent: row.label }),
      changed ? h('span', { className: 'changed', title: 'Changed from the default', textContent: 'Changed' }) : null,
      helpText === '' ? null : h('p', { className: 'row-help', textContent: helpText }),
      row.below?.(state) ?? null),
    h('div', { className: 'row-control' }, field, reset))
}
