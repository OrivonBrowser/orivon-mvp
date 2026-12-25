// The routes of a payment sheet, drawn. Main writes every word (the rows, the rule line, the notice, the label of the accepting button) from
// routes it holds, and the page names a row only by the id main sent. What a provider wrote about a step is drawn in the dashed box of the
// request's words, never in the shell's own style.
import { h } from '../../pages/shared/dom.js'
import type { ConfirmView } from '../../../main/shell/confirm-sheet/confirm-spec.js'
import type { PaymentBody, PaymentLegView, PaymentRouteView } from '../../../main/shell/confirm-sheet/payment-body.js'
import { confirmButtonText } from './view.js'

/** What the page remembers across draws of the same payment: the rows whose steps are open, and Details. */
export interface PaymentPageState {
  readonly expanded: Set<string>
  detailsOpen: boolean
}

export interface PaymentActions {
  readonly select: (route: string) => void
  readonly waive: () => void
  /** The page's own change of view (a row opened or closed, Details): nothing is asked of main. */
  readonly redraw: () => void
  readonly reject: () => void
  readonly pay: (route: string) => void
}

const row = (label: string, value: string): HTMLElement[] => [h('dt', null, label), h('dd', null, value)]

function legBlock (leg: PaymentLegView, at: number): HTMLElement {
  const rows = [...(leg.amounts === undefined ? [] : row('Amounts', leg.amounts)), ...row('Holds your funds', leg.custody), ...(leg.lock === undefined ? [] : row('Time limit', leg.lock)), ...row('Who can stop it', leg.stoppers), ...row('If it stops', leg.ifItStops)]
  return h('li', { className: 'cs-leg' },
    h('p', { className: 'cs-leg-head' }, h('span', { className: 'cs-leg-num' }, `Step ${String(at + 1)}`), h('span', null, leg.what), h('span', { className: 'cs-leg-score' }, leg.score)),
    h('dl', { className: 'cs-rows' }, ...rows),
    leg.providerSays === undefined ? null : h('div', { className: 'cs-payload' }, h('p', { className: 'cs-payload-caption' }, 'The provider says'), h('p', { className: 'cs-payload-rows' }, leg.providerSays)))
}

function routeItem (route: PaymentRouteView, body: PaymentBody, view: ConfirmView, state: PaymentPageState, actions: PaymentActions): HTMLElement {
  const open = state.expanded.has(route.id)
  const selected = body.selected === route.id
  const asking = view.phase === 'ask'
  const radio = h('input', { type: 'radio', name: 'cs-route', value: route.id, checked: selected, disabled: !asking || route.broken !== undefined, onchange: () => { actions.select(route.id) } })
  radio.dataset['key'] = `route-${route.id}`
  const toggle = h('button', {
    type: 'button',
    className: 'btn cs-legs-toggle',
    ariaExpanded: String(open),
    onclick: () => { if (open) state.expanded.delete(route.id); else state.expanded.add(route.id); actions.redraw() }
  }, open ? 'Hide steps' : route.legs.length === 1 ? '1 step' : `${String(route.legs.length)} steps`)
  toggle.dataset['key'] = `legs-${route.id}`
  const line = h('label', { className: 'cs-route-line' },
    radio,
    h('span', { className: 'cs-route-num' }, String(route.number)),
    route.account === undefined ? null : h('span', { className: 'cs-route-account' }, route.account),
    h('span', { className: 'cs-route-path' }, `${route.path} -> ${route.to}`),
    h('span', { className: 'cs-route-meta' }, h('span', null, route.score), h('span', null, route.fee), h('span', null, route.time)))
  const item = h('li', { className: 'cs-route' },
    h('div', { className: 'cs-route-top' }, line, toggle),
    route.broken === undefined ? null : h('p', { className: 'cs-route-broken' }, route.broken),
    open ? h('ol', { className: 'cs-legs', ariaLabel: `Steps of route ${String(route.number)}` }, ...route.legs.map(legBlock)) : null)
  item.dataset['steps'] = String(route.legs.length)
  if (selected) item.dataset['selected'] = ''
  if (route.broken !== undefined) item.dataset['broken'] = ''
  return item
}

function detailsBlock (view: ConfirmView, body: PaymentBody): HTMLElement {
  const who = view.asker.kind === 'site' ? view.asker.origin : view.asker.label
  const pays = body.routes.flatMap((route) => row(`Route ${String(route.number)} pays to`, route.toFull))
  return h('dl', { className: 'cs-details' }, ...row('Asked by', who), ...row('Through', view.code), ...pays)
}

/** The notice that says why none can be paid and the offer to set the rule aside once, over the rows of the payment, and Details when open. */
export function paymentBody (view: ConfirmView, body: PaymentBody, state: PaymentPageState, actions: PaymentActions): HTMLElement {
  const waive = body.canWaive && view.phase === 'ask'
    ? h('button', { type: 'button', className: 'btn cs-waive', onclick: () => { actions.waive() } }, 'Pay without the rule this once')
    : null
  if (waive !== null) waive.dataset['key'] = 'waive'
  return h('section', { className: 'cs-body cs-pay', ariaLabel: 'Ways to pay' },
    body.waived ? h('p', { className: 'cs-waived' }, body.setAside === undefined ? 'Your rule is set aside for this payment only.' : `Set aside for this payment only: ${body.setAside}.`) : null,
    body.notice === undefined ? null : h('p', { className: 'cs-notice', role: 'status' }, body.notice),
    body.earlier.length === 0 ? null : h('ul', { className: 'cs-earlier', ariaLabel: 'Earlier payments' }, ...body.earlier.map((words) => h('li', null, words))),
    waive,
    body.routes.length === 0 ? null : h('ol', { className: 'cs-routes' }, ...body.routes.map((route) => routeItem(route, body, view, state, actions))),
    state.detailsOpen ? detailsBlock(view, body) : null)
}

/** Details on the left; Cancel and the accepting button on the right. The accepting button names the row it pays, and is not offered when none can be. */
export function paymentFoot (view: ConfirmView, body: PaymentBody, state: PaymentPageState, actions: PaymentActions, note: string): HTMLElement {
  const details = h('button', { type: 'button', className: 'btn cs-details-toggle', ariaExpanded: String(state.detailsOpen), onclick: () => { state.detailsOpen = !state.detailsOpen; actions.redraw() } }, 'Details')
  details.dataset['key'] = 'details'
  const cancel = h('button', { type: 'button', className: 'btn cs-reject', onclick: () => { actions.reject() } }, 'Cancel')
  const selected = body.selected
  const pay = h('button', {
    type: 'button',
    className: `btn primary cs-confirm${view.risk === 'severe' || view.risk === 'high' ? ' risky' : ''}`,
    disabled: selected === undefined,
    onclick: () => { if (selected !== undefined) actions.pay(selected) }
  }, selected === undefined ? view.confirmLabel : confirmButtonText(view))
  return h('div', { className: 'cs-foot cs-pay-foot' }, details, h('p', { className: 'cs-note' }, note), h('div', { className: 'btn-row' }, cancel, pay))
}
