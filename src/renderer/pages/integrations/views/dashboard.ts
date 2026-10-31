// The Dashboard list: its usual rows with, above them, the choice of what a new tab opens. Orivon's own new tab comes first,
// then each dashboard that was installed; the radio is the one in use, and Use makes the picked one the dashboard. Choosing an
// installed dashboard is asked in a panel first (main asks, this page only sends the choice).
import { h } from '../../shared/dom.js'
import type { IntegrationRow, PageContext, TypeView } from '../types.js'
import { command } from './command.js'
import { typeListView } from './type-list.js'

const NAME = 'dashboard-choice'

/** What a choice is called: the built-in by its name, an installed dashboard with the site it came from. */
export function choiceWords (row: Pick<IntegrationRow, 'builtIn' | 'name' | 'site'>): string {
  return row.builtIn ? `${row.name} (built in)` : `${row.name} (${row.site ?? 'unknown site'})`
}

/** The rows that can be the dashboard, built-in first, then in the person's order. */
export function choicesOf (rows: readonly IntegrationRow[]): readonly IntegrationRow[] {
  return rows.filter((row) => row.type === 'dashboard' && row.widget !== true).sort((a, b) => Number(b.builtIn) - Number(a.builtIn) || a.order - b.order)
}

export function dashboardChoice (ctx: PageContext): HTMLElement | null {
  const choices = choicesOf(ctx.snapshot.rows)
  if (choices.length < 2) return null
  const active = choices.find((row) => row.state === 'on') ?? choices[0] as IntegrationRow
  let picked = active
  const use = h('button', { className: 'btn small', type: 'button', textContent: 'Use', disabled: true })
  use.dataset['focus'] = 'dashboard:use'
  const list = h('fieldset', { className: 'dashboard-choice' }, h('legend', { className: 'dashboard-choice-legend', textContent: 'A new tab opens' }))
  for (const row of choices) {
    const input = h('input', { type: 'radio', name: NAME, value: row.id, checked: row === active, onchange: () => { picked = row; use.disabled = picked === active || row.turnedOff !== undefined } })
    input.dataset['focus'] = `dashboard:${row.id}`
    list.append(h('label', { className: 'dashboard-choice-row' }, input, h('span', { textContent: choiceWords(row) }), row.turnedOff === undefined ? null : h('span', { className: 'dashboard-choice-off', textContent: 'Turned off by Orivon' })))
  }
  use.onclick = () => {
    use.disabled = true
    command(ctx, 'useDashboard', { id: picked.id, key: picked.key }, (reply) => { if (reply.ok) ctx.announce(`${picked.name} is your dashboard`) })
  }
  return h('div', { className: 'dashboard-choice-wrap' }, list, use)
}

export const dashboardView: TypeView = {
  render: (root, info, ctx, place) => {
    typeListView.render(root, info, ctx, place)
    const choice = dashboardChoice(ctx)
    if (choice !== null) root.querySelector('.type-blurb')?.after(choice)
  },
  ...(typeListView.leave === undefined ? {} : { leave: typeListView.leave })
}
