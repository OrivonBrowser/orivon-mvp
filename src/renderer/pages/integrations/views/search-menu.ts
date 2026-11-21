// What an engine's row of the Search page keeps of the generic row's controls, which the radio and the Default chip leave no room for: its
// page, its switch (Turn off, Turn on) and, for an engine a site offered, Remove, taken on a second press. A row Orivon turned off has
// no switch and shows Remove on the row itself, the one way out of it.
import { h } from '../../shared/dom.js'
import { moreIcon } from '../../shared/icons.js'
import { openRowMenu } from '../../shared/row-menu.js'
import type { MenuItem } from '../../shared/row-menu.js'
import { offersControls, showsRemove } from '../model.js'
import { pathFor } from '../router.js'
import type { IntegrationRow, PageContext } from '../types.js'
import { command } from './command.js'
import { removeKey } from './row.js'
import { arm, isArmed, press } from './two-press.js'

function items (row: IntegrationRow, ctx: PageContext): MenuItem[] {
  const list: MenuItem[] = [{ label: 'Details', run: () => { ctx.navigate(pathFor({ view: 'entry', id: row.id })) } }]
  if (!offersControls(row)) return list
  const off = row.state === 'off'
  list.push({ label: off ? 'Turn on' : 'Turn off', run: () => { command(ctx, 'setState', { id: row.id, key: row.key, state: off ? 'on' : 'off' }) } })
  // A built-in is turned off, never removed; a private window removes nothing.
  if (!row.builtIn && !ctx.isPrivate) list.push({ label: '', run: () => {}, separator: true }, { label: 'Remove', danger: true, run: () => { arm(removeKey(row)) } })
  return list
}

/** The button that removes `row` on its second press, as the generic row draws it. */
function removeButton (row: IntegrationRow, ctx: PageContext, focus: string): HTMLElement {
  const armed = isArmed(removeKey(row))
  const button = h('button', {
    className: armed ? 'btn danger small armed' : 'btn danger small',
    type: 'button',
    textContent: armed ? 'Click again to remove' : 'Remove',
    onclick: () => { press(removeKey(row), () => { command(ctx, 'remove', { id: row.id }) }) }
  })
  button.setAttribute('aria-label', armed ? `Confirm removing ${row.name}` : `Remove ${row.name}`)
  button.dataset['focus'] = focus
  return button
}

/** The end of an engine's row: its menu, Remove while that waits for its second press, or Remove alone for a row Orivon turned off. `place` is the row's focus key. */
export function engineControls (row: IntegrationRow, ctx: PageContext, place: string): HTMLElement {
  const focus = `${place}:menu`
  if (showsRemove(row, ctx.isPrivate) || isArmed(removeKey(row))) return removeButton(row, ctx, focus)
  const button = h('button', { className: 'btn icon', type: 'button', onclick: () => {
    const box = button.getBoundingClientRect()
    openRowMenu(items(row, ctx), { x: box.right, y: box.bottom + 4, alignRight: true }, () => {
      document.querySelector<HTMLElement>(`[data-focus="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true })
    }, `${row.name} actions`)
  } }, moreIcon())
  button.setAttribute('aria-label', `More for ${row.name}`)
  button.setAttribute('aria-haspopup', 'menu')
  button.dataset['focus'] = focus
  return button
}
