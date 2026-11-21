// 'Daily limits': each metered group the integration holds that no row of 'Uses from your browser' stands for (a group it answers for sites, not
// one it uses), today's use against its daily budget and the calls refused, and a box that sets the budget. The integration is the page's own;
// main takes the number only for the integration named by id.
import { h } from '../../../shared/dom.js'
import { budgetItem } from '../../../shared/budget-row.js'
import type { EntrySection } from '../../types.js'
import { command } from '../command.js'
import { frame } from './frame.js'
import { limitHasRow } from './use-groups.js'

export const budgetsSection: EntrySection = {
  id: 'budgets',
  title: 'Daily limits',
  column: 'main',
  order: 55,
  render: (_rows, ctx, entry) => {
    const rows = (entry.budgets ?? []).filter((limit) => !limitHasRow(entry, limit))
    if (rows.length === 0 || entry.turnedOffByOrivon !== undefined) return null
    return frame('budgets', 'Daily limits', h('ul', { className: 'entry-list budgets' }, ...rows.map((row) => {
      const item = budgetItem(row, {
        mark: (control, kind) => { control.dataset['focus'] = `${entry.id}\n${row.code}\n${row.group}:budget-${kind}` },
        set: (dailyBudget) => { command(ctx, 'setBudget', { id: entry.id, code: row.code, group: row.group, dailyBudget }) }
      })
      item.dataset['budget'] = `${row.code}|${row.group}`
      return item
    })))
  }
}
