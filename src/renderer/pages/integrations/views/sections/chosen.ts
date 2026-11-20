// 'Chosen for this integration': for each code that more than one row answers, who answers it for this integration alone, drawn as the site-info
// popup draws what the browser chose for a site, with [Change] opening the choice. The first choice is the browser's own, so a change to the
// order of providers still reaches it; any other pins one provider.
import { h } from '../../../shared/dom.js'
import { CHANGE_LABEL, chosenHeading, chosenRow } from '../../../shared/grant-rows.js'
import { chosenValue, defaultChoice, notAnsweringLine } from '../../entry-words.js'
import type { DetailUse, EntrySection, PageContext } from '../../types.js'
import { command } from '../command.js'
import { isChoosing, stopChoosing, toggleChoosing } from './choosing.js'
import { frame, popupWell } from './frame.js'

const keyOf = (id: string, use: DetailUse): string => `${id}\n${use.code}`

function choice (name: string, checked: boolean, pick: () => void, focus: string): HTMLElement {
  const input = h('input', { type: 'radio', name: 'provider', checked, onchange: pick })
  input.dataset['focus'] = focus
  return h('label', { className: 'check provider-choice' }, input, h('span', { textContent: name }))
}

function chooser (id: string, use: DetailUse, ctx: PageContext): HTMLElement {
  const pick = (chosen: string | null): void => {
    stopChoosing()
    command(ctx, 'override', { id, code: use.code, chosen })
  }
  const others = use.options.filter((option, at) => at > 0 || option.id === use.chosen)
  return h('div', { className: 'provider-list', role: 'radiogroup' },
    choice(defaultChoice(use), use.chosen === undefined, () => { pick(null) }, `${keyOf(id, use)}:default`),
    ...others.map((option) => choice(option.name, use.chosen === option.id, () => { pick(option.id) }, `${keyOf(id, use)}:${option.id}`)))
}

function row (id: string, use: DetailUse, ctx: PageContext, canChange: boolean): HTMLElement {
  const key = keyOf(id, use)
  const open = canChange && use.changeable && isChoosing(key)
  const li = chosenRow({
    id: use.code,
    label: use.title,
    value: chosenValue(use),
    ...(canChange && use.changeable
      ? {
          change: {
            words: open ? 'Done' : CHANGE_LABEL,
            label: `${open ? 'Done changing' : 'Change who answers'} ${use.words}`,
            onPress: () => { toggleChoosing(key, ctx.repaint) },
            mark: (link: HTMLButtonElement) => { link.dataset['focus'] = `${key}:change` }
          }
        }
      : {})
  })
  const lost = notAnsweringLine(use)
  if (lost !== undefined) li.append(h('p', { className: 'uses-warn', textContent: lost }))
  if (open) li.append(chooser(id, use, ctx))
  return li
}

export const chosenSection: EntrySection = {
  id: 'chosen',
  title: chosenHeading('integration'),
  column: 'main',
  order: 52,
  render: (_rows, ctx, entry) => {
    // A choice is listed when it can be changed or when the row chosen stopped answering, which the row says under itself.
    const listed = entry.uses.filter((use) => use.changeable || use.notAnswering !== undefined)
    if (listed.length === 0) return null
    const canChange = entry.turnedOffByOrivon === undefined
    return frame('chosen', chosenHeading('integration'), popupWell(h('ul', { className: 'row-list' }, ...listed.map((use) => row(entry.id, use, ctx, canChange)))))
  }
}
