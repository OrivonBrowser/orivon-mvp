// The bubble that says a package was added or updated: its picture or letter tile, what happened, and Open and Manage. Main sends what is drawn and
// decides where each button goes; the page only names the button, and tells main while the pointer rests on it so it stays.
import type { BubbleView } from '../../../main/page-install/install-bubble-overlay.js'
import { pictureOf } from '../../pages/shared/data-picture.js'
import { h, replaceChildren } from '../../pages/shared/dom.js'
import { letterTile } from '../../pages/shared/letter-tile.js'
import type { Overlay, OverlayPage } from '../kit.js'
import './install-bubble.css'

const isView = (value: unknown): value is BubbleView => {
  if (typeof value !== 'object' || value === null) return false
  const { name, picture, did, opens } = value as Record<string, unknown>
  return typeof name === 'string' && (picture === undefined || typeof picture === 'string') && (did === 'added' || did === 'updated') && (opens === 'its page' || opens === 'its entry')
}

export const installBubblePage: OverlayPage = {
  mount (content, overlay: Overlay) {
    const bubble = h('div', { className: 'install-bubble', role: 'status' })
    bubble.setAttribute('aria-live', 'polite')
    content.append(bubble)
    bubble.addEventListener('mouseenter', () => { void overlay.request({ type: 'hold' }) })
    bubble.addEventListener('mouseleave', () => { void overlay.request({ type: 'release' }) })
    return {
      shown (payload) {
        if (!isView(payload)) { overlay.close(); return }
        const picture = pictureOf(payload.picture)
        const tile = picture === undefined ? letterTile(payload.name, 'ib-tile') : h('img', { className: 'ib-tile', src: picture, alt: '', draggable: false })
        const open = h('button', { type: 'button', className: 'btn small primary', textContent: 'Open', onclick: () => { void overlay.request({ type: 'open' }) } })
        open.title = payload.opens === 'its page' ? 'Open the package\'s own page' : 'Open the package among the integrations'
        replaceChildren(bubble,
          tile,
          h('span', { className: 'ib-text' }, h('bdi', { className: 'ib-name', title: payload.name, textContent: payload.name }), ` was ${payload.did}`),
          h('span', { className: 'ib-actions' },
            open,
            h('button', { type: 'button', className: 'btn small', textContent: 'Manage', onclick: () => { void overlay.request({ type: 'manage' }) } })))
        open.focus()
      }
    }
  }
}
