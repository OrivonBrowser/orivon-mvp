// 'What it provides': the codes, record types, names and schemes it answers; for an installed one whether the tests that ran
// at install earn 'Verified implementation'; and its integration level. Each is a line with a glyph on a tile.
import { h } from '../../../shared/dom.js'
import { gaugeIcon } from '../../../shared/icons.js'
import { atSignIcon, badgeCheckIcon, linkIcon, protocolIcon } from '../../../shared/integration-icons.js'
import type { EntrySection } from '../../types.js'
import { codeBracketsIcon } from '../entry-icons.js'
import { frame } from './frame.js'

/** The glyph of what a line provides, by the label main gives it; the brackets of a code stand for any label it has no glyph for. */
const GLYPH_OF: Readonly<Record<string, () => SVGSVGElement>> = {
  'Names ending': atSignIcon,
  'Link schemes': linkIcon,
  'Address schemes': protocolIcon
}

const tile = (glyph: SVGSVGElement): HTMLElement => h('span', { className: 'pwo-tg' }, glyph)

export const providesSection: EntrySection = {
  id: 'provides',
  title: 'What it provides',
  column: 'main',
  order: 20,
  render: (_rows, _ctx, entry) => {
    const lines = entry.provides.map((each) => h('li', { className: 'provided' },
      tile((GLYPH_OF[each.label] ?? codeBracketsIcon)()),
      h('span', { className: 'pwe-prov-text' },
        h('span', { className: 'entry-label', textContent: each.label }),
        h('span', { className: 'entry-values' }, ...each.values.map((value) => h('span', { className: 'pwo-cd mono', textContent: value }))))))
    const verification = entry.verification === undefined ? null
      : h('li', null, tile(badgeCheckIcon()), h('span', { className: entry.verification.verified ? 'pwe-prov-text entry-line verification verified' : 'pwe-prov-text entry-line verification', textContent: entry.verification.words }))
    const connection = entry.connection === undefined ? null
      : h('li', null, tile(gaugeIcon()), h('span', { className: 'pwe-prov-text entry-line connection', textContent: entry.connection }))
    if (lines.length === 0 && verification === null && connection === null) return null
    return frame('provides', 'What it provides', h('ul', { className: 'pwe-prov' }, ...lines, verification, connection))
  }
}
