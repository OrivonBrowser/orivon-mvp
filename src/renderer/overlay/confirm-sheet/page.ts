// The sheet a signature is confirmed in: who asks and what the score of the operation is (the shell's frame), what the
// code's decoder read from the payload (the shell's facts strip), the body, and the only two buttons that answer.
// Main sends every word and enforces every guard, counting from this page's report that the sheet is drawn; the page
// names a button. Whatever came out of the payload is set as text and drawn in a style the shell's own rows never wear.
import { h, replaceChildren } from '../../pages/shared/dom.js'
import { stopIcon } from '../../pages/shared/icons.js'
import { paintShield, web3Shield } from '../../web3-shield.js'
import type { ConfirmPhase, ConfirmRow, ConfirmView } from '../../../main/shell/confirm-sheet/confirm-spec.js'
import type { Overlay, OverlayPage } from '../kit.js'
import { againButtonText, askerScoreText, confirmButtonText, isConfirmView, operationScoreText } from './view.js'
import './confirm-sheet.css'

const NOTE = 'Only Reject and Confirm here answer'

/** The words under the asker: what is being asked, in the shell's voice. */
const asksLine = (view: ConfirmView): string => `asks you to ${view.verb}`

function asker (view: ConfirmView): HTMLElement {
  if (view.asker.kind === 'internal') {
    return h('div', { className: 'cs-asker' }, h('span', { className: 'cs-origin cs-internal' }, view.asker.label))
  }
  const { origin, scoreLevel, provider } = view.asker
  const shield = web3Shield()
  paintShield(shield, scoreLevel)
  const badge = h('span', { className: 'cs-badge' }, shield, h('span', { className: 'cs-badge-text' }, askerScoreText(scoreLevel, provider)))
  badge.setAttribute('aria-label', scoreLevel === null ? 'Web3 Score: not rated' : `Web3 Score level ${String(scoreLevel)}${provider === undefined ? '' : `, judged by ${provider}`}`)
  const initial = origin.replace(/^[a-z][a-z0-9+.-]*:\/\//iu, '').charAt(0).toUpperCase()
  return h('div', { className: 'cs-asker' }, h('span', { className: 'cs-mark', ariaHidden: 'true' }, initial), h('span', { className: 'cs-origin' }, origin), badge)
}

function factsStrip (view: ConfirmView): HTMLElement {
  const shellRows = view.facts.rows.filter((row) => row.payload !== true)
  const payloadRows = view.facts.rows.filter((row) => row.payload === true)
  const risk = h('span', { className: 'cs-risk', title: view.riskWord }, view.risk === 'severe' ? stopIcon() : null, view.riskWord)
  const rowList = (rows: readonly ConfirmRow[], className: string): HTMLElement => h('dl', { className }, ...rows.flatMap((row) => [h('dt', null, row.label), h('dd', null, row.value)]))
  const strip = h('section', { className: 'cs-facts' },
    h('div', { className: 'cs-stripe', ariaHidden: 'true' }),
    h('div', { className: 'cs-facts-main' },
      h('div', { className: 'cs-headline-row' }, h('h1', { className: 'cs-headline', id: 'cs-headline' }, view.facts.headline), risk),
      view.facts.chips.length === 0 ? null : h('ul', { className: 'cs-chips' }, ...view.facts.chips.map((chip) => h('li', { className: `cs-chip ${chip.kind}` }, chip.kind === 'danger' ? stopIcon() : null, chip.text))),
      shellRows.length === 0 ? null : rowList(shellRows, 'cs-rows'),
      payloadRows.length === 0 ? null : h('div', { className: 'cs-payload' }, h('p', { className: 'cs-payload-caption' }, 'From the request'), rowList(payloadRows, 'cs-rows cs-payload-rows'))))
  strip.dataset['risk'] = view.risk
  return strip
}

function body (view: ConfirmView): HTMLElement {
  if (view.body.kind === 'integration') {
    // The wallet's panel placement fills this box.
    const slot = h('div', { className: 'cs-body-slot' })
    slot.dataset['origin'] = view.body.origin
    return h('section', { className: 'cs-body', ariaLabel: 'Details from your account' }, slot)
  }
  const detail = (label: string, value: string): HTMLElement[] => [h('dt', null, label), h('dd', null, value)]
  const who = view.asker.kind === 'site' ? view.asker.origin : view.asker.label
  return h('section', { className: 'cs-body', ariaLabel: 'Details' },
    h('h2', { className: 'cs-body-title' }, 'Details'),
    h('dl', { className: 'cs-details' }, ...detail('Asked by', who), ...(view.onBehalfOf === undefined ? [] : detail('For', view.onBehalfOf)), ...detail('Through', view.code)))
}

export const confirmSheetPage: OverlayPage = {
  mount (content, overlay: Overlay) {
    const root = h('div', { className: 'cs', tabIndex: -1 })
    root.setAttribute('role', 'alertdialog')
    root.setAttribute('aria-modal', 'true')
    content.append(root)
    // The answer is given and the account is signing: Escape must not take the sheet, and the wash with it, off the screen.
    root.addEventListener('keydown', (event) => { if (event.key === 'Escape' && showing?.phase === 'waiting') event.preventDefault() })
    let armTimer: ReturnType<typeof setTimeout> | undefined
    let againTimer: ReturnType<typeof setTimeout> | undefined
    let drawing = 0
    let showing: ConfirmView | undefined

    /** The buttons look not ready for the guard's length from now; main holds the real guard and counts from its own clock. */
    function arm (): void {
      clearTimeout(armTimer)
      root.classList.add('arming')
      armTimer = setTimeout(() => { root.classList.remove('arming') }, showing?.guardMs ?? 0)
    }

    /** Every draw reports, so main knows the sheet is on screen; its guard counts from taking this report. */
    function reportDrawn (id: string): void {
      clearTimeout(armTimer)
      root.classList.add('arming')
      const mine = ++drawing
      void overlay.request({ type: 'drawn', id }).then(() => { if (mine === drawing) arm() }, () => { if (mine === drawing) arm() })
    }

    const confirmButton = (): HTMLElement | null => root.querySelector<HTMLElement>('.cs-confirm')

    function restoreConfirm (): void {
      clearTimeout(againTimer)
      const button = confirmButton()
      if (button === null || showing === undefined) return
      button.classList.remove('pressed')
      button.textContent = confirmButtonText(showing)
    }

    function press (id: string, button: 'confirm' | 'reject'): void {
      if (root.classList.contains('arming')) return
      void overlay.request({ type: 'press', id, button })
    }

    function footer (view: ConfirmView, phase: ConfirmPhase, failure: string | undefined): HTMLElement {
      if (phase === 'waiting') {
        return h('div', { className: 'cs-foot cs-waiting', role: 'status' }, h('span', { className: 'cs-spinner', ariaHidden: 'true' }), h('span', null, 'Waiting for your account...'))
      }
      if (phase === 'failed') {
        const close = h('button', { type: 'button', className: 'btn primary cs-close', onclick: () => { void overlay.request({ type: 'close', id: view.id }) } }, 'Close')
        return h('div', { className: 'cs-foot cs-failed', role: 'alert' }, h('p', { className: 'cs-failure' }, `Your account could not sign: ${failure ?? 'it gave no reason'}`), h('div', { className: 'btn-row' }, close))
      }
      const reject = h('button', { type: 'button', className: 'btn cs-reject', onclick: () => { press(view.id, 'reject') } }, 'Reject')
      const confirm = h('button', { type: 'button', className: `btn primary cs-confirm${view.risk === 'severe' || view.risk === 'high' ? ' risky' : ''}`, onclick: () => { press(view.id, 'confirm') } }, confirmButtonText(view))
      return h('div', { className: 'cs-foot' }, h('p', { className: 'cs-note' }, NOTE), h('div', { className: 'btn-row' }, reject, confirm))
    }

    function draw (view: ConfirmView): void {
      showing = view
      clearTimeout(againTimer)
      root.className = 'cs'
      root.dataset['phase'] = view.phase
      root.setAttribute('aria-labelledby', 'cs-headline')
      replaceChildren(root,
        h('header', { className: 'cs-head' },
          h('div', { className: 'cs-head-main' }, asker(view), h('p', { className: 'cs-asks' }, asksLine(view)), view.onBehalfOf === undefined ? null : h('p', { className: 'cs-onbehalf' }, `for ${view.onBehalfOf}`)),
          h('p', { className: 'cs-op' }, operationScoreText(view.operationScore))),
        factsStrip(view),
        body(view),
        footer(view, view.phase, view.failure))
      reportDrawn(view.id)
      root.focus()
    }

    overlay.onEvent((event) => {
      if (typeof event !== 'object' || event === null || showing === undefined) return
      const { type } = event as { type?: unknown }
      if (type === 'arm') {
        arm()
        restoreConfirm()
      }
      if (type === 'again') {
        const { ms } = event as { ms?: unknown }
        const button = confirmButton()
        if (button === null || typeof ms !== 'number') return
        button.classList.add('pressed')
        button.textContent = againButtonText(showing)
        clearTimeout(againTimer)
        againTimer = setTimeout(restoreConfirm, ms)
      }
      if (type === 'phase') {
        const { phase, failure } = event as { phase?: unknown, failure?: unknown }
        if ((phase === 'waiting' || phase === 'failed') && (failure === undefined || typeof failure === 'string')) draw({ ...showing, phase, failure })
      }
    })

    return {
      shown (payload) {
        if (!isConfirmView(payload)) { overlay.close(); return }
        draw(payload)
      }
    }
  }
}
