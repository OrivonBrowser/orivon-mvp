// The sheet a signature is confirmed in: who asks and what the score of the operation is (the shell's frame), what the
// code's decoder read from the payload (the shell's facts strip), the body, and the only two buttons that answer.
// Main sends every word and enforces every guard, counting from this page's report that the sheet is drawn; the page
// names a button. Whatever came out of the payload is set as text and drawn in a style the shell's own rows never wear.
// The same sheet carries an Account's panel opened to set the Account up: a title, the panel and one Close, and no button that answers.
import { h, replaceChildren } from '../../pages/shared/dom.js'
import { stopIcon } from '../../pages/shared/icons.js'
import { withQualifier } from '../../pages/shared/provider-name-view.js'
import { badgeName, paintAddedMark, paintMark, paintShield, web3Shield } from '../../web3-shield.js'
import type { ConfirmExplained, ConfirmPhase, ConfirmRow, ConfirmView } from '../../../main/shell/confirm-sheet/confirm-spec.js'
import type { Overlay, OverlayPage } from '../kit.js'
import { chipPills, quotedChips, saidChips } from './chips-view.js'
import { explainBlock } from './explain-view.js'
import { holdFactsFloor } from './facts-floor.js'
import { paymentBody, paymentFoot } from './payment-view.js'
import type { PaymentActions, PaymentPageState } from './payment-view.js'
import { seriesBody } from './series-view.js'
import { AGENT_CAPTION, AGENT_NO_REASON, againButtonText, answerNote, askerScoreText, asCamera, asPanelBands, asStrip, CANCEL_LABEL, confirmButtonText, escapeOn, failureWords, headlineQuoted, isConfirmView, isFailureKind, isRoom, moreParamsText, operationScoreText, panelNamed, REJECT_LABEL, saysLabel, shownByParts, shownByText, stripLine, TIGHT_ROOM_PX, UNPROTECTED_LINE, waitingWords, withoutPanel } from './view.js'
import type { StripView } from './view.js'
import './confirm-sheet.css'

/** The sheet drawn again for the payment it already showed (its rows are named the same), as when the price changed. */
function samePayment (before: ConfirmView | undefined, after: ConfirmView): boolean {
  if (before === undefined || before.body.kind !== 'payment' || after.body.kind !== 'payment') return false
  return before.asker.kind === 'site' && after.asker.kind === 'site' && before.asker.origin === after.asker.origin && before.body.amount === after.body.amount
}

const PAYMENT_NOTE = 'Pay does not sign: each step asks for its own signature.'

/** The words under the asker: what is being asked, in the shell's voice. */
const asksLine = (view: ConfirmView): string => `asks you to ${view.verb}`

function asker (view: ConfirmView): HTMLElement {
  if (view.asker.kind === 'internal') {
    return h('div', { className: 'cs-asker' }, h('span', { className: 'cs-origin cs-internal' }, view.asker.label))
  }
  const { origin, scoreLevel, provider, look } = view.asker
  const shield = web3Shield()
  paintShield(shield, scoreLevel)
  const badge = h('span', { className: 'cs-badge' }, shield, h('span', { className: 'cs-badge-text' }, ...withQualifier(askerScoreText(scoreLevel, provider))))
  badge.setAttribute('aria-label', badgeName(scoreLevel, provider, look))
  if (scoreLevel !== null && look !== undefined) {
    const graded = h('span', { className: 'web3-mark small' })
    paintMark(graded, scoreLevel, false, false, false, look)
    const added = h('span', { className: 'web3-mark small', hidden: true })
    paintAddedMark(added, look)
    badge.append(graded, added)
  }
  const initial = origin.replace(/^[a-z][a-z0-9+.-]*:\/\//iu, '').charAt(0).toUpperCase()
  return h('div', { className: 'cs-asker' }, h('div', { className: 'cs-who' }, h('span', { className: 'cs-mark', ariaHidden: 'true' }, initial), h('span', { className: 'cs-origin' }, origin)), badge)
}

/** Who asks and what is asked, the first band of a signature. */
function signatureHead (view: ConfirmView): HTMLElement {
  const rule = view.body.kind === 'payment' ? view.body.rule : undefined
  return h('header', { className: 'cs-head' },
    h('div', { className: 'cs-head-main' }, asker(view), h('p', { className: 'cs-asks' }, asksLine(view)), view.onBehalfOf === undefined ? null : h('p', { className: 'cs-onbehalf' }, `for ${view.onBehalfOf}`),
      view.step === undefined ? null : h('p', { className: 'cs-step' }, view.step)),
    h('div', { className: 'cs-head-side' }, rule === undefined ? null : h('p', { className: 'cs-rule' }, rule), h('p', { className: 'cs-op' }, ...withQualifier(operationScoreText(view.operationScore)))))
}

/** The title of a setup: the Account's name and the word setup, in the shell's voice. */
function setupHead (view: ConfirmView): HTMLElement {
  return h('header', { className: 'cs-head cs-setup-head' }, h('h1', { className: 'cs-headline', id: 'cs-headline' }, view.facts.headline))
}

/** The address bar's red Unprotected mark, painted by the same call, and what it means for this page, in the shell's voice. */
function unprotectedNote (): HTMLElement {
  const mark = h('span', { className: 'web3-mark' })
  paintMark(mark, 1, false, true)
  return h('div', { className: 'cs-unprotected' }, mark, h('p', { className: 'cs-unprotected-line' }, UNPROTECTED_LINE))
}

/** Whether the shell's own Details are drawn under the facts, which is where a provider's note goes; a sheet that draws an Account's panel or a payment's routes there has no Details. */
const detailsShown = (view: ConfirmView): boolean => view.body.kind === 'shell' || (view.body.kind === 'integration' && view.panel === undefined)

/** The parameters of an explained call as rows of the request's box, shown only where the sheet is tight (`explainBlock` draws them in the block otherwise). */
function foldedParams (explained: ConfirmExplained | undefined): HTMLElement[] {
  if (explained === undefined) return []
  const rows = explained.params.map((param) => [param.name, param.value] as const)
  return [...rows, ...(explained.more === 0 ? [] : [['', moreParamsText(explained.more)] as const])].flatMap(([name, value]) => [h('dt', { className: 'cs-fold' }, name), h('dd', { className: 'cs-fold' }, value)])
}

/** The line that names who read the request, under the headline: the Crypto's row name and its level. Drawn by the shell, whoever wrote the facts beneath it. */
function readByLine (readBy: NonNullable<ConfirmView['readBy']>): HTMLElement {
  const level = askerScoreText(readBy.level, undefined)
  return h('p', { className: 'cs-readby', title: `Read by ${readBy.name}, ${level}` }, 'Read by ', h('span', { className: 'cs-readby-name' }, readBy.name), `, ${level}`)
}

function factsStrip (view: ConfirmView): HTMLElement {
  const shellRows = view.facts.rows.filter((row) => row.payload !== true)
  const payloadRows = view.facts.rows.filter((row) => row.payload === true)
  const said = quotedChips(view.facts.chips)
  const folded = foldedParams(view.explained)
  const risk = h('span', { className: 'cs-risk', title: view.riskWord }, view.risk === 'severe' ? stopIcon() : null, view.riskWord)
  const rowList = (rows: readonly ConfirmRow[], className: string): HTMLElement => h('dl', { className }, ...rows.flatMap((row) => [h('dt', null, row.label), h('dd', null, row.value)]))
  const strip = h('section', { className: 'cs-facts' },
    h('div', { className: 'cs-stripe', ariaHidden: 'true' }),
    h('div', { className: 'cs-facts-main' },
      h('div', { className: 'cs-headline-row' }, h('h1', { className: headlineQuoted(view) ? 'cs-headline cs-quoted' : 'cs-headline', id: 'cs-headline' }, view.facts.headline), risk),
      view.readBy === undefined ? null : readByLine(view.readBy),
      view.unprotected === true ? unprotectedNote() : null,
      chipPills(view.facts.chips),
      shellRows.length === 0 && payloadRows.length === 0 && said.length === 0 && view.agentWords === undefined && view.explained === undefined ? null : h('div', { className: 'cs-facts-scroll' },
        shellRows.length === 0 ? null : rowList(shellRows, 'cs-rows'),
        view.explained === undefined ? null : explainBlock(view.explained, !detailsShown(view)),
        payloadRows.length === 0 && folded.length === 0 && said.length === 0 ? null : h('div', { className: payloadRows.length === 0 && said.length === 0 ? 'cs-payload cs-fold-only' : 'cs-payload' }, h('p', { className: 'cs-payload-caption' }, view.readBy?.quoted === true ? `Said by ${view.readBy.name}` : 'From the request'),
          payloadRows.length === 0 && folded.length === 0 ? null : h('dl', { className: 'cs-rows cs-payload-rows' }, ...payloadRows.flatMap((row) => [h('dt', null, row.label), h('dd', null, row.value)]), ...folded),
          saidChips(view.facts.chips)),
        view.agentWords === undefined ? null : h('div', { className: 'cs-payload cs-agent' }, h('p', { className: 'cs-payload-caption' }, AGENT_CAPTION), h('p', { className: 'cs-agent-words' }, view.agentWords === '' ? AGENT_NO_REASON : view.agentWords)))))
  strip.dataset['risk'] = view.risk
  return strip
}

/** Draws the line over an Account's panel: whose it is, whether its camera is on, and the origin the browser vouches for. */
function paintBand (band: HTMLElement, name: string, origin: string, cameraOn: boolean): void {
  const parts = shownByParts(name, origin, cameraOn)
  band.title = shownByText(name, origin, cameraOn)
  replaceChildren(band, h('span', { className: 'cs-shownby-name' }, parts.name), parts.camera === undefined ? null : h('span', { className: 'cs-shownby-camera' }, parts.camera), h('span', { className: 'cs-shownby-origin' }, parts.origin))
}

const WAITING_FOR_PANEL = 'Details from your account appear here when they are ready.'
const SETUP_NOTE = 'Nothing is signed here.'
const SETUP_GONE = 'This page could not be shown. Close this and try again.'
const SETUP_NO_ROOM = 'Make the window taller to show this page.'

/**
 * The box an Account's panel is laid over. It only holds a line of words behind the panel; main places the panel from the box's reported place,
 * narrowed to the room between the fixed bands. `strips` is where a question about a USB device goes, above the box, which shrinks while it is there.
 */
function panelBody (view: ConfirmView, slot: HTMLElement, strips: HTMLElement): HTMLElement {
  slot.dataset['origin'] = panelNamed(view.body)?.origin ?? ''
  return h('section', { className: 'cs-body cs-body-panel', ariaLabel: 'Details from your account' }, strips, slot)
}

function body (view: ConfirmView): HTMLElement {
  const detail = (label: string, value: string): HTMLElement[] => [h('dt', null, label), h('dd', null, value)]
  const who = view.asker.kind === 'site' ? view.asker.origin : view.asker.label
  return h('section', { className: 'cs-body cs-body-details', ariaLabel: 'Details' },
    h('h2', { className: 'cs-body-title' }, 'Details'),
    h('dl', { className: 'cs-details' }, ...detail('Asked by', who), ...(view.onBehalfOf === undefined ? [] : detail('For', view.onBehalfOf)), ...detail('Through', view.code),
      ...(view.explained?.note === undefined ? [] : detail(saysLabel(view.explained.by), view.explained.note))))
}

export const confirmSheetPage: OverlayPage = {
  mount (content, overlay: Overlay) {
    const root = h('div', { className: 'cs', tabIndex: -1 })
    root.setAttribute('role', 'alertdialog')
    root.setAttribute('aria-modal', 'true')
    content.append(root)
    // The answer is given and the account is working: Escape is the person's Cancel when the sheet offers one, and never takes the sheet, and the wash with it, off the screen.
    root.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      const does = escapeOn(showing)
      if (does === 'close') return
      event.preventDefault()
      if (does === 'cancel' && showing !== undefined) cancelWork(showing.id)
    })
    // With a panel in the body the next view after this one is the panel, which Chromium would hand a Tab at the last button: Tab wraps among
    // the sheet's own buttons instead, and the panel is reached by a click.
    root.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab' || showing?.panel === undefined) return
      event.preventDefault()
      const controls = [...root.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])')]
      if (controls.length === 0) return
      const at = controls.indexOf(document.activeElement as HTMLElement)
      const next = event.shiftKey ? (at <= 0 ? controls.length - 1 : at - 1) : (at < 0 || at === controls.length - 1 ? 0 : at + 1)
      controls[next]?.focus()
    })
    let armTimer: ReturnType<typeof setTimeout> | undefined
    let againTimer: ReturnType<typeof setTimeout> | undefined
    let drawing = 0
    let showing: ConfirmView | undefined
    let slot: HTMLElement | undefined
    let stripHost: HTMLElement | undefined
    let band: HTMLElement | undefined
    /** Main has answered the shown panel's camera request and the panel has not ended. Only main's word sets it. */
    let cameraOn = false
    let stripEl: HTMLElement | undefined
    let stripTimer: ReturnType<typeof setTimeout> | undefined
    let slotObserver: ResizeObserver | undefined
    const payState: PaymentPageState = { expanded: new Set(), detailsOpen: false }

    /** The buttons look not ready for the guard's length from now; main holds the real guard and counts from its own clock. */
    function arm (): void {
      clearTimeout(armTimer)
      root.classList.add('arming')
      armTimer = setTimeout(() => { root.classList.remove('arming') }, showing?.guardMs ?? 0)
      armStrip()
    }

    /** The strip's buttons look not ready for the same length of time; main holds the real guard. */
    function armStrip (): void {
      clearTimeout(stripTimer)
      if (stripEl === undefined) return
      const armed = stripEl
      armed.classList.add('arming')
      stripTimer = setTimeout(() => { armed.classList.remove('arming') }, showing?.guardMs ?? 0)
    }

    function clearStrip (): void {
      clearTimeout(stripTimer)
      stripEl = undefined
      if (stripHost !== undefined) replaceChildren(stripHost)
    }

    /** The question main sends when the panel's integration asks to connect to a USB device: the devices, and Connect and Cancel. */
    function drawStrip (strip: StripView): void {
      if (stripHost === undefined || showing === undefined || strip.id !== showing.id) return
      let picked = strip.items.length === 1 ? strip.items[0]?.id : undefined
      const connect = h('button', { type: 'button', className: 'btn primary cs-strip-connect', disabled: picked === undefined, onclick: () => { answerStrip('connect') } }, 'Connect')
      const cancel = h('button', { type: 'button', className: 'btn cs-strip-cancel', onclick: () => { answerStrip('cancel') } }, 'Cancel')
      const rows = strip.items.length === 1
        ? null
        : h('ul', { className: 'cs-strip-rows' }, ...strip.items.map((item) => h('li', null, h('label', { className: 'cs-strip-row' },
            h('input', { type: 'radio', name: 'cs-strip', value: item.id, onchange: () => { picked = item.id; connect.disabled = false } }),
            h('span', { className: 'cs-strip-title' }, item.title), h('span', { className: 'cs-strip-sub' }, item.sub)))))
      function answerStrip (button: 'connect' | 'cancel'): void {
        if (stripEl?.classList.contains('arming') === true || showing === undefined) return
        if (button === 'connect' && picked === undefined) return
        void overlay.request(button === 'connect' ? { type: 'strip-pick', id: showing.id, button, choice: picked } : { type: 'strip-pick', id: showing.id, button })
      }
      const element = h('div', { className: 'cs-strip arming', role: 'group' },
        h('p', { className: 'cs-strip-line' }, stripLine(strip)),
        rows,
        h('div', { className: 'btn-row' }, cancel, connect))
      element.setAttribute('aria-label', 'Connect a USB device')
      stripEl = element
      replaceChildren(stripHost, element)
      const mine = showing.id
      const drawn = (): void => { if (showing?.id === mine && stripEl === element) armStrip() }
      void overlay.request({ type: 'strip-drawn', id: mine }).then(drawn, drawn)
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

    function press (id: string, button: 'confirm' | 'reject', route?: string): void {
      if (root.classList.contains('arming')) return
      void overlay.request(route === undefined ? { type: 'press', id, button } : { type: 'press', id, button, route })
    }

    /** Cancel while the Account works: main ends the work, answers the page as Reject does and closes the sheet, once its own guard has run. */
    function cancelWork (id: string): void {
      if (root.classList.contains('arming')) return
      void overlay.request({ type: 'cancel', id })
    }

    /** What a payment sheet's buttons do: a row or the rule is named to main, which draws the sheet again; opening a row or Details is the page's own. */
    const paymentActions: PaymentActions = {
      select: (route) => { if (showing !== undefined) void overlay.request({ type: 'select', id: showing.id, route }) },
      waive: () => { if (showing !== undefined) void overlay.request({ type: 'waive', id: showing.id }) },
      redraw: () => { if (showing !== undefined) paint(showing) },
      reject: () => { if (showing !== undefined) press(showing.id, 'reject') },
      pay: (route) => { if (showing !== undefined) press(showing.id, 'confirm', route) }
    }

    function footer (view: ConfirmView, phase: ConfirmPhase, failure: string | undefined): HTMLElement {
      if (view.setup === true) {
        const close = h('button', { type: 'button', className: 'btn primary cs-close', onclick: () => { void overlay.request({ type: 'close', id: view.id }) } }, 'Close')
        return h('div', { className: 'cs-foot' }, h('p', { className: 'cs-note' }, SETUP_NOTE), h('div', { className: 'btn-row' }, close))
      }
      if (phase === 'waiting') {
        const wait = h('div', { className: 'cs-wait', role: 'status' }, h('span', { className: 'cs-spinner', ariaHidden: 'true' }), h('span', null, waitingWords(view)))
        if (view.cancellable !== true) return h('div', { className: 'cs-foot cs-waiting' }, wait)
        const cancel = h('button', { type: 'button', className: 'btn cs-cancel', onclick: () => { cancelWork(view.id) } }, CANCEL_LABEL)
        return h('div', { className: 'cs-foot cs-waiting' }, wait, h('div', { className: 'btn-row' }, cancel))
      }
      if (phase === 'failed') {
        const close = h('button', { type: 'button', className: 'btn primary cs-close', onclick: () => { void overlay.request({ type: 'close', id: view.id }) } }, 'Close')
        return h('div', { className: 'cs-foot cs-failed', role: 'alert' }, h('p', { className: 'cs-failure' }, failureWords(failure, view.failureKind)), h('div', { className: 'btn-row' }, close))
      }
      if (view.body.kind === 'payment') return paymentFoot(view, view.body, payState, paymentActions, PAYMENT_NOTE)
      const reject = h('button', { type: 'button', className: 'btn cs-reject', onclick: () => { press(view.id, 'reject') } }, REJECT_LABEL)
      const confirm = h('button', { type: 'button', className: `btn primary cs-confirm${view.risk === 'severe' || view.risk === 'high' ? ' risky' : ''}`, onclick: () => { press(view.id, 'confirm') } }, confirmButtonText(view))
      return h('div', { className: 'cs-foot' }, h('p', { className: 'cs-note' }, answerNote(view)), h('div', { className: 'btn-row' }, reject, confirm))
    }

    /** Tells main where the box for the Account's panel is, in this page's pixels; main narrows it to the room between the bands it computed. */
    function reportFrame (): void {
      if (showing === undefined || slot === undefined) return
      const box = slot.getBoundingClientRect()
      void overlay.request({ type: 'frame', id: showing.id, rect: { x: box.left, y: box.top, width: box.width, height: box.height } })
    }
    /** The facts keep a box for their rows however tall the head and their own lines are; the sheet, or the band over an Account's panel, scrolls as a whole instead (`holdFactsFloor`). */
    function holdFacts (): void {
      const strip = root.querySelector<HTMLElement>('.cs-facts')
      if (strip !== null) holdFactsFloor(strip)
    }
    window.addEventListener('resize', () => { reportFrame(); holdFacts() })

    /** Bounds the sheet to the room the window leaves it, and marks it tight when that is too little to pin its headline and buttons over scrolling rows. */
    function bound (room: number): void {
      root.style.setProperty('--cs-room', `${String(room)}px`)
      if (room < TIGHT_ROOM_PX && root.dataset['panel'] === undefined) root.dataset['tight'] = ''
      else delete root.dataset['tight']
    }

    /** Draws the sheet for the person; the report that it is on screen and the focus are `draw`'s. */
    function paint (view: ConfirmView): void {
      const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset['key'] : undefined
      showing = view
      clearTimeout(againTimer)
      slotObserver?.disconnect()
      slotObserver = undefined
      slot = undefined
      stripHost = undefined
      band = undefined
      clearStrip()
      root.className = 'cs'
      root.dataset['phase'] = view.phase
      delete root.dataset['panel']
      delete root.dataset['tight']
      root.removeAttribute('style')
      if (view.room !== undefined) bound(view.room)
      root.setAttribute('aria-labelledby', 'cs-headline')
      const named = panelNamed(view.body)
      const panel = named === undefined ? undefined : view.panel
      const setup = view.setup === true
      /** What stands over the body: the title of a setup, or the asker and the facts of a signature. */
      const top = (): HTMLElement[] => setup ? [setupHead(view)] : [signatureHead(view), factsStrip(view)]
      if (view.body.kind === 'payment') {
        replaceChildren(root, ...top(), paymentBody(view, view.body, payState, paymentActions), footer(view, view.phase, view.failure))
      } else if (view.body.kind === 'series' && !setup && panel === undefined) {
        replaceChildren(root, ...top(), seriesBody(view.body, view.readBy), footer(view, view.phase, view.failure))
      } else if (setup && panel === undefined) {
        // The panel has no room or went away: the title and Close stay, and the words say so.
        replaceChildren(root, ...top(), h('section', { className: 'cs-body', ariaLabel: 'Setup' }, h('p', { className: 'cs-setup-gone' }, view.noRoom === true ? SETUP_NO_ROOM : SETUP_GONE)), footer(view, view.phase, view.failure))
      } else if (panel === undefined || named === undefined) {
        replaceChildren(root, ...top(), body(view), footer(view, view.phase, view.failure))
      } else {
        // The rows are main's numbers, so the box the panel is laid over sits where main will place it, whatever the facts say.
        root.dataset['panel'] = ''
        root.style.setProperty('--cs-top', `${String(panel.top)}px`)
        root.style.setProperty('--cs-label', `${String(panel.label)}px`)
        root.style.setProperty('--cs-foot', `${String(panel.foot)}px`)
        root.style.setProperty('--cs-height', `${String(panel.height)}px`)
        band = h('p', { className: 'cs-shownby' })
        paintBand(band, panel.name, named.origin, cameraOn)
        slot = h('div', { className: 'cs-body-slot' }, h('p', { className: 'cs-body-wait' }, WAITING_FOR_PANEL))
        stripHost = h('div', { className: 'cs-strip-host' })
        // The steps of a series are drawn in the band over the panel, which scrolls as long facts do.
        replaceChildren(root,
          h('div', { className: 'cs-top' }, ...top(), ...(view.body.kind === 'series' ? [seriesBody(view.body, view.readBy)] : [])),
          band,
          panelBody(view, slot, stripHost),
          footer(view, view.phase, view.failure))
        slotObserver = new ResizeObserver(reportFrame)
        slotObserver.observe(slot)
      }
      holdFacts()
      const again = focused === undefined ? null : root.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)
      if (again === null) root.focus()
      else again.focus()
    }

    /** A sheet main sent: what the page remembers of the last one goes unless it is the same payment drawn again. */
    function draw (view: ConfirmView): void {
      if (showing?.id !== view.id && !samePayment(showing, view)) {
        payState.expanded.clear()
        payState.detailsOpen = false
      }
      paint(view)
      reportDrawn(view.id)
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
      if (type === 'room') {
        // The window changed size: the sheet is bounded to the room it leaves, and only its rows scroll. (The sheet with a panel has a height of its own, which the variable does not touch.)
        const { id, room } = event as { id?: unknown, room?: unknown }
        if (id === showing.id && isRoom(room)) {
          showing = { ...showing, room }
          bound(room)
          holdFacts()
        }
      }
      const resized = asPanelBands(event)
      if (resized !== undefined && resized.id === showing.id && showing.panel !== undefined) {
        // The window or the panel gave the sheet another top band and height, which are main's numbers: the rows keep their room and the panel's box takes the rest. What is drawn again later keeps them.
        showing = { ...showing, panel: { ...showing.panel, top: resized.top, height: resized.height } }
        root.style.setProperty('--cs-top', `${String(resized.top)}px`)
        root.style.setProperty('--cs-height', `${String(resized.height)}px`)
        // A box that moved without changing its size does not report itself.
        reportFrame()
      }
      const camera = asCamera(event)
      const shownPanel = panelNamed(showing.body)
      if (camera !== undefined && camera.id === showing.id && showing.panel !== undefined && shownPanel !== undefined) {
        cameraOn = camera.on
        if (band !== undefined) paintBand(band, showing.panel.name, shownPanel.origin, cameraOn)
      }
      if (type === 'no-panel') {
        const { id, noRoom } = event as { id?: unknown, noRoom?: unknown }
        if (id === showing.id && showing.panel !== undefined) {
          cameraOn = false
          const { panel: _gone, ...rest } = showing
          draw({ ...rest, body: withoutPanel(showing.body), ...(noRoom === true ? { noRoom: true as const } : {}) })
        }
      }
      const strip = asStrip(event)
      if (strip !== undefined) drawStrip(strip)
      if (type === 'strip-end') {
        const { id } = event as { id?: unknown }
        if (id === showing.id) clearStrip()
      }
      if (type === 'view') {
        const { view } = event as { view?: unknown }
        if (isConfirmView(view) && view.id === showing.id) draw(view)
      }
      if (type === 'phase') {
        const { id, phase, failure, failureKind, note, cancellable } = event as { id?: unknown, phase?: unknown, failure?: unknown, failureKind?: unknown, note?: unknown, cancellable?: unknown }
        // Another tab's sheet may be the one on screen: main keeps the phase and draws it when its own is shown again.
        if (id === showing.id && (phase === 'waiting' || phase === 'failed') && (failure === undefined || typeof failure === 'string') && isFailureKind(failureKind) && (note === undefined || typeof note === 'string') && (cancellable === undefined || cancellable === true)) draw({ ...showing, phase, failure, failureKind, note, cancellable })
      }
    })

    return {
      shown (payload) {
        if (!isConfirmView(payload)) { overlay.close(); return }
        // A show opens the panel afresh, and a panel opens with its camera off.
        cameraOn = false
        draw(payload)
      }
    }
  }
}
