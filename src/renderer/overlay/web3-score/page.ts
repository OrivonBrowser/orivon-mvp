// The card the Web3 Score shield opens on a new tab and every Web mark opens on a site: what the shield shows once a
// site is open, and each level drawn as the address bar draws it, the shield in its colour and the Web2 / Web2.5 / Web3
// mark beside it, and the gray Web? mark of a Level 2 site no provider has scored. From a mark, the row of the site's
// level reads "This site" and, for Web?, so does the note. A Level 1 page that came over plain HTTP wears the red
// Unprotected mark on its row, as the address bar does.
import { h } from '../../pages/shared/dom.js'
import { LEVEL_MEANINGS, UNSCORED_LEAD } from '../../pages/shared/web3-level-legend.js'
import type { ScoreLevel } from '../../../trust/website-level.js'
import { paintAddedMark, paintMark, paintShield, web3Shield } from '../../web3-shield.js'
import type { Overlay, OverlayPage } from '../kit.js'
import { marksOf, thisSiteOf } from './view.js'
import './web3-score.css'

function levelRow ({ level, meaning }: { level: ScoreLevel, meaning: string }): HTMLLIElement {
  const shield = web3Shield()
  paintShield(shield, level)
  const mark = h('span', { className: 'web3-mark small' })
  paintMark(mark, level)
  const added = h('span', { className: 'web3-mark small ws-added', hidden: true })
  const row = h('li', { className: 'ws-level' },
    shield,
    h('div', { className: 'ws-level-text' },
      h('div', { className: 'ws-level-head' }, h('span', { className: 'ws-level-name' }, `Level ${String(level)}`), mark, added),
      h('p', { className: 'ws-level-meaning' }, meaning)))
  row.dataset['level'] = String(level)
  return row
}

/** The closing note, with the gray mark a Level 2 site shows until the provider has judged it. */
function providerNote (): HTMLParagraphElement {
  const mark = h('span', { className: 'web3-mark small' })
  paintMark(mark, 2, true)
  return h('p', { className: 'ws-note ws-unscored' }, UNSCORED_LEAD, mark, '.')
}

export const web3ScorePage: OverlayPage = {
  mount (content, overlay: Overlay) {
    const icon = web3Shield()
    const provider = h('button', { type: 'button', className: 'link-btn', onclick: () => { void overlay.request({ type: 'provider' }) } }, 'Choose a score provider')
    const learn = h('button', { type: 'button', className: 'link-btn', onclick: () => { void overlay.request({ type: 'learn' }) } }, 'How scores work')
    const pulse = h('button', { type: 'button', className: 'link-btn ws-pulse', onclick: () => { void overlay.request({ type: 'marks' }) } }, 'Show this page\'s marks')
    const marks = h('div', { className: 'ws-foot ws-foot-marks' })
    const levels = LEVEL_MEANINGS.map(levelRow)
    const note = providerNote()
    content.append(h('div', { className: 'ws', role: 'dialog', ariaLabel: 'Web3 Score' },
      h('div', { className: 'ws-head' }, icon, h('h1', { className: 'sheet-title' }, 'Web3 Score')),
      h('p', { className: 'ws-lead' }, 'Open a site and this shield shows its Web3 Score: how little you have to trust the people behind it.'),
      h('ol', { className: 'ws-levels' }, ...levels),
      note,
      h('div', { className: 'ws-foot' }, provider, learn),
      marks))
    return {
      shown (reply) {
        marks.replaceChildren(...(marksOf(reply) ? [pulse] : []))
        const site = thisSiteOf(reply)
        for (const row of levels) {
          const here = site !== null && row.dataset['level'] === String(site.level)
          const mark = row.querySelector<HTMLElement>('.web3-mark')
          const added = row.querySelector<HTMLElement>('.ws-added')
          // The provider that judged the site draws its row's marks as the address bar draws them.
          const look = here ? site?.look : undefined
          if (mark !== null) paintMark(mark, Number(row.dataset['level']) as ScoreLevel, false, site !== null && here && site.unprotected, false, look)
          if (added !== null) paintAddedMark(added, look)
          row.classList.toggle('ws-here', here)
          row.querySelector('.ws-here-tag')?.remove()
          if (here) row.querySelector('.ws-level-head')?.append(h('span', { className: 'ws-here-tag' }, 'This site'))
        }
        note.classList.toggle('ws-here', site?.unscored === true)
      }
    }
  }
}
