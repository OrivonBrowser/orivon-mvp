// 'Uses from your browser': a row for each group of each code the integration calls, as the site-info popup draws what a site uses. Who answers a
// code for this integration alone is chosen in the section under it (`chosen.ts`).
import { h } from '../../../shared/dom.js'
import { usesIntro } from '../../../shared/grant-rows.js'
import type { EntrySection } from '../../types.js'
import { frame, popupWell } from './frame.js'
import { useRows } from './use-groups.js'

export const usesSection: EntrySection = {
  id: 'uses',
  title: 'Uses from your browser',
  column: 'main',
  order: 50,
  render: (_rows, ctx, entry) => {
    if (entry.uses.length === 0) return null
    const canSwitch = entry.turnedOffByOrivon === undefined
    return frame('uses', 'Uses from your browser', popupWell(
      h('p', { className: 'muted uses-intro', textContent: usesIntro('integration') }),
      h('ul', { className: 'row-list' }, ...entry.uses.flatMap((use) => useRows(entry, use, ctx, canSwitch)))))
  }
}
