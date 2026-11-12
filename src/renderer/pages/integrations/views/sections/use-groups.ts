// The groups of a code an integration uses, one line each: the module's words for the group, how risky the install question drew it,
// and a switch. A group the integration cannot do without is labelled Required, and one an integration of its type could not be given
// is labelled Off, not drawn as a switch that would be refused.
import { h } from '../../../shared/dom.js'
import { stopIcon } from '../../../shared/icons.js'
import type { DetailUse, DetailUseGroup, PageContext } from '../../types.js'
import { command } from '../command.js'

const RISK_WORD: Readonly<Record<DetailUseGroup['risk'], string>> = { low: 'Low', medium: 'Medium', high: 'High', severe: 'Severe' }

/** The chip beside a group's words. Four levels, none of them green; severe wears a stop icon so it is not told from high by colour alone. */
export function riskMark (risk: DetailUseGroup['risk']): HTMLElement {
  const chip = h('span', { className: 'risk-chip', title: `${RISK_WORD[risk]} risk` }, risk === 'severe' ? stopIcon() : null, RISK_WORD[risk])
  chip.dataset['risk'] = risk
  chip.setAttribute('aria-label', `${RISK_WORD[risk]} risk`)
  return chip
}

function control (id: string, use: DetailUse, group: DetailUseGroup, ctx: PageContext, canSwitch: boolean): HTMLElement {
  if (group.required) return h('span', { className: 'badge', textContent: 'Required' })
  if (!group.switchable || !canSwitch) {
    const badge = h('span', { className: 'badge', textContent: group.on ? 'On' : 'Off' })
    if (!group.on && !group.switchable) {
      badge.title = 'An integration of this kind cannot be given this.'
      badge.setAttribute('aria-label', `${group.words} is off and cannot be turned on for this kind of integration`)
    }
    return badge
  }
  const input = h('input', {
    type: 'checkbox',
    checked: group.on,
    onchange: () => { command(ctx, 'setUseGroup', { id, code: use.code, group: group.id, on: input.checked }) }
  })
  input.setAttribute('aria-label', `${group.words} is ${group.on ? 'on' : 'off'}`)
  input.dataset['focus'] = `${id}\n${use.code}:group:${group.id}`
  return h('label', { className: 'switch' }, input, h('span', { className: 'track' }))
}

/** The list of a code's groups, or nothing when the entry lists none. `canSwitch` is false for an integration Orivon turned off. */
export function useGroups (id: string, use: DetailUse, ctx: PageContext, canSwitch: boolean): HTMLElement | null {
  const groups = use.groups ?? []
  if (groups.length === 0) return null
  const list = h('ul', { className: 'entry-groups' }, ...groups.map((group) =>
    h('li', { className: 'entry-group' },
      h('span', { className: 'entry-group-words' }, h('span', { textContent: group.words }), riskMark(group.risk)),
      control(id, use, group, ctx, canSwitch))))
  list.setAttribute('aria-label', `What ${use.words} may do for it`)
  return list
}
