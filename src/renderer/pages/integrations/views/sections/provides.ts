// 'What it provides': the codes, record types, names and schemes it answers; for an installed one whether the tests that ran
// at install earn 'Verified implementation'; and how well connected the answer is.
import { h } from '../../../shared/dom.js'
import type { EntrySection } from '../../types.js'
import { frame, line } from './frame.js'

export const providesSection: EntrySection = {
  id: 'provides',
  title: 'What it provides',
  order: 20,
  render: (_rows, _ctx, entry) => {
    const lines = entry.provides.map((each) => h('p', { className: 'entry-line provided' },
      h('span', { className: 'entry-label', textContent: each.label }),
      h('span', { className: 'entry-values', textContent: each.values.join(' · ') })))
    const verification = entry.verification === undefined ? null : line(entry.verification.words, entry.verification.verified ? 'entry-line verification verified' : 'entry-line verification')
    const connection = entry.connection === undefined ? null : line(entry.connection, 'entry-line connection')
    if (lines.length === 0 && verification === null && connection === null) return null
    return frame('provides', 'What it provides', ...lines, verification, connection)
  }
}
