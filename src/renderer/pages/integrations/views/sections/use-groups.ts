// The rows of 'Uses from your browser': one for each group of a code the integration uses, drawn as the site-info popup draws a site's row of the
// same group: the glyph, the words, the code and who answers it, a chip for what to look at, and the switch. A group the integration cannot do
// without is labelled Required, and one an integration of its type could not be given is labelled Off, not drawn as a switch main would refuse.
// A held group a rule left off is a switch whose title and label say it can only be taken away. A daily limit of the group stands under its row. A group it holds of a code whose standard the person switched off in Settings is drawn as the popup draws it: dim, "Off in Standards"
// under it, the switch still there so the grant can be taken back.
import { budgetItem } from '../../../shared/budget-row.js'
import { h } from '../../../shared/dom.js'
import { createSwitch, stateBadge, useRow, useSwitchLabel } from '../../../shared/grant-rows.js'
import type { BudgetRow } from '../../../../../main/standards/budget-rows.js'
import { answererWords } from '../../entry-words.js'
import type { DetailUse, DetailUseGroup, EntryDetail, PageContext } from '../../types.js'
import { command } from '../command.js'

/** The limit of a metered group, when the integration holds one for it. */
const limitOf = (entry: EntryDetail, code: string, group: string): BudgetRow | undefined =>
  entry.budgets?.find((row) => row.code === code && row.group === group)

/** Whether a limit is drawn under a use row, and so is not in 'Daily limits' as well. */
export const limitHasRow = (entry: EntryDetail, limit: BudgetRow): boolean =>
  entry.uses.some((use) => use.code === limit.code && use.groups?.some((group) => group.id === limit.group) === true)

/** A held group of a code whose standard is off serves nothing; a group the integration does not hold has nothing to say about it. */
const standardOffOf = (use: DetailUse, held: boolean): { readonly standardOff?: true } => use.standardOff === true && held ? { standardOff: true } : {}

function groupControl (entry: EntryDetail, use: DetailUse, group: DetailUseGroup, ctx: PageContext, canSwitch: boolean): HTMLElement {
  if (group.required) return stateBadge('Required')
  if (!group.switchable || !canSwitch) {
    const badge = stateBadge(group.on ? 'On' : 'Off')
    if (!group.on && !group.switchable) {
      badge.title = group.leftOff ?? 'An integration of this kind cannot be given this.'
      badge.setAttribute('aria-label', group.leftOff === undefined ? `${group.rowWords} is off and cannot be turned on for this kind of integration` : `${group.rowWords} is off. ${group.leftOff}`)
    }
    return badge
  }
  const toggle = createSwitch(group.on, false, (next) => { command(ctx, 'setUseGroup', { id: entry.id, code: use.code, group: group.id, on: next }) })
  const label = useSwitchLabel({ words: group.rowWords, tag: use.code, ...standardOffOf(use, group.on) })
  // A group a rule left off that the integration still holds is a switch that can only go off: it says so before it is pressed, not after.
  const rule = group.leftOff === undefined ? undefined : `${group.leftOff} Once it is off it cannot be turned on again.`
  if (rule !== undefined) toggle.title = rule
  toggle.setAttribute('aria-label', rule === undefined ? label : `${label}. ${rule}`)
  toggle.dataset['focus'] = `${entry.id}\n${use.code}:group:${group.id}`
  return toggle
}

function limitRow (entry: EntryDetail, limit: BudgetRow, ctx: PageContext): HTMLElement {
  const item = budgetItem(limit, {
    compact: true,
    mark: (control, kind) => { control.dataset['focus'] = `${entry.id}\n${limit.code}\n${limit.group}:budget-${kind}` },
    set: (dailyBudget) => { command(ctx, 'setBudget', { id: entry.id, code: limit.code, group: limit.group, dailyBudget }) }
  })
  item.dataset['budget'] = `${limit.code}|${limit.group}`
  return h('ul', { className: 'budgets use-budget' }, item)
}

/** The rows of one code: a row for each group the entry lists, or one row for the code when it lists none. `canSwitch` is false for an integration Orivon turned off. */
export function useRows (entry: EntryDetail, use: DetailUse, ctx: PageContext, canSwitch: boolean): HTMLElement[] {
  const meta = { code: use.code, icon: use.icon, tag: use.code, provider: answererWords(use) }
  const groups = use.groups ?? []
  if (groups.length === 0) return [useRow({ ...meta, group: '', words: use.words, on: true, ...(use.why === undefined ? {} : { note: use.why }), ...standardOffOf(use, true) }, stateBadge(use.optional ? 'Optional' : 'Required'), null)]
  return groups.map((group, at) => {
    const limit = canSwitch ? limitOf(entry, use.code, group.id) : undefined
    return useRow({
      ...meta,
      group: group.id,
      words: group.rowWords,
      detail: group.words,
      on: group.on,
      optional: use.optional,
      risk: group.risk,
      ...(at === 0 && use.why !== undefined ? { note: use.why } : {}),
      ...standardOffOf(use, group.on)
    }, groupControl(entry, use, group, ctx, canSwitch), limit === undefined ? null : limitRow(entry, limit, ctx))
  })
}
