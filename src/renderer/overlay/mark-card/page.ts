// The card a pressed `<orivon-mark>` opens: the mark as the address bar draws it, the subject the page named, who judged it
// and which page placed the mark. Orivon's own HTML under the address pill, so a page cannot draw it; a mark that opens
// nothing like this is not the browser's.
import { h } from '../../pages/shared/dom.js'
import { paintAddedMark, paintMark, web3Shield } from '../../web3-shield.js'
import type { MarkCard } from '../../../trust/mark-card.js'
import type { Overlay, OverlayPage } from '../kit.js'
import { cardOf, verdictWords } from './view.js'
import './mark-card.css'

function markOf (card: MarkCard): HTMLElement {
  const mark = h('span', { className: 'web3-mark' })
  const judged = card.why === 'judged' && card.level !== null
  paintMark(mark, judged ? card.level : 2, !judged, false, card.warnings.length > 0, judged ? card.look : undefined)
  const added = h('span', { className: 'web3-mark wm-added', hidden: true })
  paintAddedMark(added, judged ? card.look : undefined)
  return h('span', { className: 'wm-marks' }, mark, added)
}

function fact (name: string, value: string, extra = ''): HTMLElement {
  return h('div', { className: `wm-fact ${extra}`.trim() }, h('dt', {}, name), h('dd', {}, value))
}

function body (card: MarkCard): HTMLElement[] {
  const facts = h('dl', { className: 'wm-facts' },
    fact('Subject', card.subject === '' ? '(none)' : card.subject, 'wm-subject'),
    fact('Placed by', card.origin, 'wm-origin'))
  const out: HTMLElement[] = [
    h('p', { className: 'wm-verdict' }, verdictWords(card)),
    facts
  ]
  if (card.warnings.length > 0) out.push(h('ul', { className: 'wm-warnings' }, ...card.warnings.map((line) => h('li', {}, line))))
  if (card.placedUnprotected) out.push(h('p', { className: 'wm-unprotected' }, 'The page that placed this mark is itself Unprotected: it came over plain HTTP, so nothing checked its files.'))
  return out
}

export const markCardPage: OverlayPage = {
  mount (content, overlay: Overlay) {
    const icon = web3Shield()
    const root = h('div', { className: 'wm', role: 'dialog', ariaLabel: 'Web3 mark' })
    const provider = h('button', { type: 'button', className: 'link-btn', onclick: () => { void overlay.request({ type: 'provider' }) } }, 'Choose a score provider')
    const learn = h('button', { type: 'button', className: 'link-btn', onclick: () => { void overlay.request({ type: 'learn' }) } }, 'How scores work')
    content.append(root)
    return {
      shown (reply) {
        const card = cardOf(reply)
        root.replaceChildren(
          h('div', { className: 'wm-head' }, icon, h('h1', { className: 'sheet-title' }, 'Web3 mark')),
          ...(card === null
            ? [h('p', { className: 'wm-verdict' }, 'This mark could not be read.')]
            : [h('div', { className: 'wm-mark' }, markOf(card)), ...body(card)]),
          h('div', { className: 'wm-foot' }, provider, learn))
      }
    }
  }
}
