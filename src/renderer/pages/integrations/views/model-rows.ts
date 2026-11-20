// One connection of the Models page as a row: its place in the order with the two buttons that move it, who it is and how it is paid, how it is
// doing, what it answered today, and the buttons of its state. Remove asks once, in a line under the row that says what it drops. Every control
// carries a `data-focus` key, so the keyboard comes back to it when the row is drawn again.
import { h } from '../../shared/dom.js'
import { chevronDownIcon } from '../../shared/icons.js'
import { serviceIcon } from '../../shared/service-icon.js'
import { ROW_BUTTONS } from '../model-words.js'
import type { RowAction, RowModel } from '../models-model.js'
import { modelChoice } from './model-choice.js'
import type { ChoiceHandlers } from './model-choice.js'

export interface RowHandlers extends ChoiceHandlers {
  /** Whether the question before Remove is open on this row. */
  confirming: (id: string) => boolean
  /** Whether a request for this row is under way: its buttons wait. */
  busy: (id: string) => boolean
  move: (id: string, direction: 'up' | 'down') => void
  act: (id: string, action: Exclude<RowAction, 'remove'>) => void
  ask: (id: string) => void
  cancel: (id: string) => void
  remove: (id: string) => void
}

const DOT = { ok: 'ok', warn: 'warn', danger: 'danger', idle: 'idle' } as const

function moveButton (model: RowModel, direction: 'up' | 'down', handlers: RowHandlers): HTMLElement {
  const enabled = direction === 'up' ? model.canUp : model.canDown
  const button = h('button', { className: `btn icon model-move ${direction}`, type: 'button', disabled: !enabled || handlers.busy(model.id), onclick: () => { handlers.move(model.id, direction) } }, chevronDownIcon())
  button.setAttribute('aria-label', `${direction === 'up' ? ROW_BUTTONS.up : ROW_BUTTONS.down}: ${model.title}, now ${String(model.position)}`)
  button.title = direction === 'up' ? ROW_BUTTONS.up : ROW_BUTTONS.down
  button.dataset['focus'] = `model:${model.id}:${direction}`
  return button
}

function actionButton (model: RowModel, label: string, action: RowAction, handlers: RowHandlers): HTMLElement {
  const remove = action === 'remove'
  const button = h('button', {
    className: remove ? 'btn small danger' : 'btn small',
    type: 'button',
    textContent: label,
    disabled: handlers.busy(model.id),
    onclick: () => { if (remove) handlers.ask(model.id); else handlers.act(model.id, action) }
  })
  button.setAttribute('aria-label', `${label}: ${model.title}`)
  button.dataset['focus'] = `model:${model.id}:${action}`
  return button
}

/** The question before Remove: what it drops, then the two answers. */
function question (model: RowModel, handlers: RowHandlers): HTMLElement {
  const yes = h('button', { className: 'btn small danger armed', type: 'button', textContent: model.removeLabel, disabled: handlers.busy(model.id), onclick: () => { handlers.remove(model.id) } })
  yes.setAttribute('aria-label', `Confirm: ${model.removeLabel} ${model.title}`)
  yes.dataset['focus'] = `model:${model.id}:confirm`
  const no = h('button', { className: 'btn small', type: 'button', textContent: 'Keep it', onclick: () => { handlers.cancel(model.id) } })
  no.dataset['focus'] = `model:${model.id}:keep`
  return h('div', { className: 'model-ask', role: 'group' }, h('p', { textContent: model.removeWords }), h('div', { className: 'btn-row' }, no, yes))
}

export function modelRow (model: RowModel, handlers: RowHandlers): HTMLElement {
  const asking = handlers.confirming(model.id)
  const item = h('li', { className: 'irow model-row' },
    h('div', { className: 'model-lead' },
      h('span', { className: 'row-pos', textContent: String(model.position) }),
      h('div', { className: 'model-moves' }, moveButton(model, 'up', handlers), moveButton(model, 'down', handlers))),
    serviceIcon(model.icon, model.title, 'row-tile', 'div'),
    h('div', { className: 'row-main model-main' },
      h('span', { className: 'row-name model-name', textContent: model.title }),
      h('span', { className: 'row-origin model-kind', textContent: model.kindLine, title: model.billingDetail }),
      h('span', { className: 'row-origin model-models', textContent: model.models }),
      h('span', { className: 'row-origin model-usage', textContent: model.usage })),
    h('div', { className: 'model-state' },
      h('span', { className: 'row-health model-health' }, h('span', { className: `dot ${DOT[model.health.tone]}` }), h('span', { textContent: model.health.words })),
      h('div', { className: 'model-actions' }, ...model.actions.filter((each) => !(asking && each.action === 'remove')).map((each) => actionButton(model, each.label, each.action, handlers)))),
    modelChoice(model, handlers),
    asking ? question(model, handlers) : null)
  item.dataset['model'] = model.id
  return item
}
