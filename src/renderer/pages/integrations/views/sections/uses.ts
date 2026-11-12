// 'Uses from your browser': each code the integration calls, who answers it for the integration, the groups of it the person
// allows, and [Change] to give this integration alone another provider than the browser's. The first choice is the browser's
// own, so a change to the order of providers still reaches it; any other pins one provider.
import { h } from '../../../shared/dom.js'
import { defaultChoice, notAnsweringLine, useLine } from '../../entry-words.js'
import type { DetailUse, EntrySection, PageContext } from '../../types.js'
import { command } from '../command.js'
import { isChoosing, stopChoosing, toggleChoosing } from './choosing.js'
import { frame } from './frame.js'
import { useGroups } from './use-groups.js'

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
  const change = canChange && use.changeable
    ? h('button', {
      className: 'link-btn',
      type: 'button',
      textContent: open ? 'Done' : 'Change',
      onclick: () => { toggleChoosing(key, ctx.repaint) }
    })
    : null
  if (change !== null) {
    change.setAttribute('aria-label', `${open ? 'Done changing' : 'Change who answers'} ${use.words}`)
    change.dataset['focus'] = `${key}:change`
  }
  const lost = notAnsweringLine(use)
  return h('li', { className: 'entry-use' },
    h('div', { className: 'entry-use-head' },
      h('span', { className: 'entry-use-line', textContent: useLine(use) }),
      use.optional ? h('span', { className: 'badge', textContent: 'Optional' }) : null,
      change),
    use.why === undefined ? null : h('p', { className: 'muted', textContent: use.why }),
    use.chosen === undefined ? null : h('p', { className: 'muted', textContent: 'Chosen for this integration alone.' }),
    lost === undefined ? null : h('p', { className: 'uses-warn', textContent: lost }),
    useGroups(id, use, ctx, canChange),
    open ? chooser(id, use, ctx) : null)
}

export const usesSection: EntrySection = {
  id: 'uses',
  title: 'Uses from your browser',
  order: 50,
  render: (_rows, ctx, entry) => {
    if (entry.uses.length === 0) return null
    return frame('uses', 'Uses from your browser', h('ul', { className: 'entry-list' }, ...entry.uses.map((use) => row(entry.id, use, ctx, entry.turnedOffByOrivon === undefined))))
  }
}
