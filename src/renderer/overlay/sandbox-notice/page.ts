// The bar that says Chromium's sandbox is off (main/shell/sandbox-notice.ts). It never takes focus.
import { h } from '../../pages/shared/dom.js'
import { closeIcon, warningIcon } from '../../pages/shared/icons.js'
import type { Overlay, OverlayPage } from '../kit.js'
import './sandbox-notice.css'

export const SANDBOX_OFF_TEXT = 'Sandbox off: a harmful web page could reach your files.'

export const sandboxNoticePage: OverlayPage = {
  mount (content, overlay: Overlay) {
    const dismiss = h('button', { type: 'button', className: 'btn icon', ariaLabel: 'Dismiss', title: 'Dismiss', onclick: () => { void overlay.request({ type: 'dismiss' }) } }, closeIcon())
    content.append(h('div', { className: 'sandboxbar' },
      h('span', { className: 'sandbox-mark' }, warningIcon()),
      h('span', { className: 'sandbox-text', role: 'status', title: 'This system does not let Orivon use it here. The .deb package runs with it on.' }, SANDBOX_OFF_TEXT),
      dismiss))
    return { shown: () => {} }
  }
}
