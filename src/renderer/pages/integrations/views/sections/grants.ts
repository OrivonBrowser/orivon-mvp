// 'What it may do': the grants it was given when it was installed, drawn as the site-info popup draws the permissions of a site: the glyph, the
// words and a switch. One it cannot do without is labelled Required, or reads Off with an Allow once it is gone and may be given back; one an integration of its type cannot be given a switch for
// says On or Off.
import { h } from '../../../shared/dom.js'
import { createSwitch, grantRow, stateBadge } from '../../../shared/grant-rows.js'
import { isGrantIconKind } from '../../../shared/grant-icons.js'
import type { DetailGrant, EntrySection } from '../../types.js'
import { command } from '../command.js'
import { frame, popupWell } from './frame.js'

export const grantsSection: EntrySection = {
  id: 'grants',
  title: 'What it may do',
  column: 'main',
  order: 40,
  render: (_rows, ctx, entry) => {
    if (entry.grants.length === 0) return null
    const switchable = entry.turnedOffByOrivon === undefined
    const control = (grant: DetailGrant): HTMLElement => {
      if (grant.allow === true) {
        const allow = h('button', { type: 'button', className: 'btn small', textContent: 'Allow', onclick: () => { command(ctx, 'setGrant', { id: entry.id, grant: grant.id, on: true }) } })
        allow.setAttribute('aria-label', `Allow: ${grant.words}`)
        allow.dataset['focus'] = `${entry.id}:grant:${grant.id}`
        return h('span', { className: 'grant-off' }, stateBadge('Off'), allow)
      }
      if (!grant.optional || !switchable) return stateBadge(grant.optional ? (grant.on ? 'On' : 'Off') : 'Required')
      const toggle = createSwitch(grant.on, false, (next) => { command(ctx, 'setGrant', { id: entry.id, grant: grant.id, on: next }) })
      toggle.setAttribute('aria-label', grant.words)
      toggle.dataset['focus'] = `${entry.id}:grant:${grant.id}`
      return toggle
    }
    const row = (grant: DetailGrant): HTMLElement => grantRow(isGrantIconKind(grant.icon) ? grant.icon : 'code-network', grant.words, false, control(grant), grant.detail)
    return frame('grants', 'What it may do', popupWell(h('ul', { className: 'row-list' }, ...entry.grants.map(row))))
  }
}
