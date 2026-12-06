// The Dashboard list: its usual rows with, above them, the choice of what a new tab opens. Orivon's own new tab comes first,
// then each dashboard that was installed; the radio is the one in use, and Use makes the picked one the dashboard. Choosing an
// installed dashboard is asked in a panel first (main asks, this page only sends the choice). The page draws again whenever main
// announces a change, so the row picked and a Use pressed live in `pending`, not in the nodes a draw replaces.
import { isPageKey } from '../../../../integrations/registry-model.js'
import { h } from '../../shared/dom.js'
import type { IntegrationRow, PageContext, TypeView } from '../types.js'
import { command } from './command.js'
import { putFirst, typeListView } from './type-list.js'

const NAME = 'dashboard-choice'

/** What a choice is called: the built-in by its name, an installed dashboard with the site it came from. */
export function choiceWords (row: Pick<IntegrationRow, 'builtIn' | 'name' | 'site'>): string {
  return row.builtIn ? `${row.name} (built in)` : `${row.name} (${row.site ?? 'unknown site'})`
}

/** The rows that can be the dashboard, built-in first, then in the person's order: neither a widget nor the page a package shows (`isDashboardChoice`, which main holds a choice to). */
export function choicesOf (rows: readonly IntegrationRow[]): readonly IntegrationRow[] {
  return rows.filter((row) => row.type === 'dashboard' && row.widget !== true && !isPageKey(row.key)).sort((a, b) => Number(b.builtIn) - Number(a.builtIn) || a.order - b.order)
}

/** What the person did on the choice that main has not yet acted on: the row picked, and whether Use was pressed and not yet answered. */
export interface Pending {
  pick: string | null
  using: boolean
}

export interface ChoiceState {
  readonly active: IntegrationRow
  /** The pending pick while that row is still offered, else the one in use. */
  readonly picked: IntegrationRow
  readonly canUse: boolean
}

/** What the choice shows for what is pending: a pick that stopped being offered, or became the one in use, shows the one in use. */
export function choiceState (choices: readonly IntegrationRow[], doing: Readonly<Pending>): ChoiceState {
  const active = choices.find((row) => row.state === 'on') ?? choices[0] as IntegrationRow
  const picked = choices.find((row) => row.id === doing.pick) ?? active
  return { active, picked, canUse: picked.id !== active.id && picked.turnedOff === undefined && !doing.using }
}

const pending: Pending = { pick: null, using: false }

export function dashboardChoice (ctx: PageContext): HTMLElement | null {
  const choices = choicesOf(ctx.snapshot.rows)
  if (choices.length < 2) {
    pending.pick = null
    return null
  }
  const { active, picked, canUse } = choiceState(choices, pending)
  pending.pick = picked.id === active.id ? null : picked.id
  const use = h('button', { className: 'btn small', type: 'button', textContent: 'Use', disabled: !canUse })
  use.dataset['focus'] = 'dashboard:use'
  const list = h('fieldset', { className: 'dashboard-choice' }, h('legend', { className: 'dashboard-choice-legend', textContent: 'A new tab opens' }))
  for (const row of choices) {
    const input = h('input', {
      type: 'radio',
      name: NAME,
      value: row.id,
      checked: row.id === picked.id,
      onchange: () => {
        // A new pick is the person's own act: it also frees a Use whose answer never came.
        pending.pick = row.id === active.id ? null : row.id
        pending.using = false
        use.disabled = !choiceState(choices, pending).canUse
      }
    })
    input.dataset['focus'] = `dashboard:${row.id}`
    list.append(h('label', { className: 'dashboard-choice-row' }, input, h('span', { textContent: choiceWords(row) }), row.turnedOff === undefined ? null : h('span', { className: 'dashboard-choice-off', textContent: 'Turned off by Orivon' })))
  }
  use.onclick = () => {
    const chosen = choiceState(choices, pending).picked
    pending.using = true
    use.disabled = true
    command(ctx, 'useDashboard', { id: chosen.id, key: chosen.key }, (reply) => {
      pending.using = false
      if (reply.ok) ctx.announce(`${chosen.name} is your dashboard`)
    })
  }
  return h('div', { className: 'dashboard-choice-wrap' }, list, use)
}

export const dashboardView: TypeView = {
  render: (root, info, ctx, place) => {
    typeListView.render(root, info, ctx, place)
    const choice = dashboardChoice(ctx)
    if (choice !== null) putFirst(root, choice)
  },
  leave: () => {
    pending.pick = null
    pending.using = false
    typeListView.leave?.()
  },
  ...(typeListView.remark === undefined ? {} : { remark: typeListView.remark })
}
