// 'Used by': the sites that hold a code grant this integration answers, and since when.
import { h } from '../../../shared/dom.js'
import { dayWords } from '../../entry-words.js'
import type { EntrySection } from '../../types.js'
import { frame, line } from './frame.js'

export const usedBySection: EntrySection = {
  id: 'used-by',
  title: 'Used by',
  order: 60,
  render: (_rows, _ctx, entry) => {
    if (!entry.provides.some((each) => each.label === 'Codes')) return null
    if (entry.usedBy.length === 0) return frame('used-by', 'Used by', line('No site uses it yet.', 'muted'))
    return frame('used-by', 'Used by', h('ul', { className: 'entry-list' }, ...entry.usedBy.map((site) =>
      h('li', { className: 'entry-site' },
        h('span', { className: 'entry-site-name', textContent: site.site }),
        h('span', { className: 'muted', textContent: `allowed ${dayWords(site.grantedAt)}` })))))
  }
}
