// 'Used by': the sites that hold a code grant this integration answers, and since when, one chip for each with a globe before the site.
import { h } from '../../../shared/dom.js'
import { globeIcon } from '../../../shared/globe-icon.js'
import { dayWords } from '../../entry-words.js'
import type { EntrySection } from '../../types.js'
import { frame, line } from './frame.js'

export const usedBySection: EntrySection = {
  id: 'used-by',
  title: 'Used by',
  column: 'side',
  order: 60,
  render: (_rows, _ctx, entry) => {
    if (!entry.provides.some((each) => each.label === 'Codes')) return null
    if (entry.usedBy.length === 0) return frame('used-by', 'Used by', line('No site uses it yet.', 'muted'))
    return frame('used-by', 'Used by', h('ul', { className: 'pwe-used' }, ...entry.usedBy.map((site) => {
      const glyph = globeIcon()
      glyph.classList.add('icon')
      return h('li', { className: 'entry-site' }, glyph,
        h('span', { className: 'entry-site-name', textContent: site.site }),
        h('span', { className: 'muted', textContent: `allowed ${dayWords(site.grantedAt)}` }))
    })))
  }
}
