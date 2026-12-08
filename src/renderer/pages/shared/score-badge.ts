// The asker's Web3 Score as a surface draws it beside a name: the shield in its level's colour and the words, and the marks a provider draws its
// verdict in. Shared by the question panel and the install sheet, so one score reads the same wherever it is asked about.
import { h } from './dom.js'
import { markChips } from './integration-mark-view.js'
import { withQualifier } from './provider-name-view.js'
import { badgeName, paintAddedMark, paintMark, paintShield, web3Shield } from '../../web3-shield.js'
import type { QuestionBadge } from '../../../main/shell/question/question-rows.js'

/** What the badge says: `L4 · <provider>`, `L2` for a level nobody judged, `Not rated`. */
export function badgeText (badge: QuestionBadge): string {
  if (badge.level === null) return 'Not rated'
  return badge.by === undefined ? `L${String(badge.level)}` : `L${String(badge.level)} · ${badge.by}`
}

/**
 * The asker's Web3 Score beside the origin: the shield in its level's colour, then the words. When the provider that judged
 * the asker draws its verdict in marks of its own, the graded mark in its look and the mark it added follow, as in the address bar.
 * An integration asker has the mark alone.
 */
export function scoreBadge (badge: QuestionBadge): HTMLElement {
  // An integration asker wears the mark its row in Settings wears: Web3, Web2.5, Web2, or Web? when no provider has judged it.
  if (badge.integration !== undefined) return h('span', { className: 'q-badge' }, ...markChips(badge.integration))
  const shield = web3Shield()
  paintShield(shield, badge.level)
  const element = h('span', { className: 'q-badge' }, shield, h('span', { className: 'q-badge-text' }, ...withQualifier(badgeText(badge))))
  element.setAttribute('aria-label', badgeName(badge.level, badge.by, badge.look))
  if (badge.level !== null && badge.look !== undefined) {
    const graded = h('span', { className: 'web3-mark small' })
    paintMark(graded, badge.level, false, false, false, badge.look)
    const added = h('span', { className: 'web3-mark small', hidden: true })
    paintAddedMark(added, badge.look)
    element.append(graded, added)
  }
  return element
}
