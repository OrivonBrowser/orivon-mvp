// The sheet over a page that failed to load: what went wrong, the address, the error's short name, Try again, and
// Report this problem when main offers it. Main sends every string; the page only names a button.
import type { LoadErrorView } from '../../../main/sad-tab/load-error-overlay.js'
import { h } from '../../pages/shared/dom.js'
import { warningIcon } from '../../pages/shared/icons.js'
import type { Overlay, OverlayPage } from '../kit.js'
import { shortenAddress } from '../sad-tab/address.js'
import './load-error.css'

/** What fits on one line of the sheet at its width. */
const ADDRESS_FIT = 52

export function isLoadErrorView (value: unknown): value is LoadErrorView {
  if (typeof value !== 'object' || value === null) return false
  const { title, body, address, note, name, canReport } = value as Record<string, unknown>
  return typeof title === 'string' && typeof body === 'string' && typeof address === 'string' && typeof note === 'string' && typeof name === 'string' && typeof canReport === 'boolean'
}

export type LoadErrorAction = 'report' | 'retry'

/** The sheet's buttons, left to right: the report only when main offers it, Try again last and primary. */
export function loadErrorActions (view: Pick<LoadErrorView, 'canReport'>): ReadonlyArray<{ readonly type: LoadErrorAction, readonly label: string, readonly primary: boolean }> {
  return [
    ...(view.canReport ? [{ type: 'report' as const, label: 'Report this problem', primary: false }] : []),
    { type: 'retry', label: 'Try again', primary: true }
  ]
}

export const loadErrorPage: OverlayPage = {
  mount (content, overlay: Overlay) {
    const card = h('div', { className: 'load-error', role: 'alertdialog' })
    content.append(card)
    return {
      shown (payload) {
        if (!isLoadErrorView(payload)) { overlay.close(); return }
        const buttons = loadErrorActions(payload).map(({ type, label, primary }) => {
          const button = h('button', { type: 'button', className: primary ? 'btn primary' : 'btn' }, label)
          button.addEventListener('click', () => { void overlay.request({ type }) })
          return button
        })
        card.setAttribute('aria-labelledby', 'load-error-title')
        card.setAttribute('aria-describedby', 'load-error-text')
        card.replaceChildren(
          h('span', { className: 'load-error-icon' }, warningIcon()),
          h('h1', { className: 'sheet-title', id: 'load-error-title' }, payload.title),
          ...(payload.address === '' ? [] : [h('p', { className: 'origin load-error-address', title: payload.address }, shortenAddress(payload.address, ADDRESS_FIT))]),
          h('p', { className: 'load-error-text', id: 'load-error-text' }, payload.body),
          ...(payload.note === '' ? [] : [h('p', { className: 'load-error-note' }, payload.note)]),
          ...(payload.name === '' ? [] : [h('p', { className: 'load-error-name' }, payload.name)]),
          h('div', { className: 'btn-row' }, ...buttons))
        buttons.at(-1)?.focus()
      }
    }
  }
}
