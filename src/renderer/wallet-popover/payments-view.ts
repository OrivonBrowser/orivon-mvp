// The "Payments in progress" page of the wallet popover: each payment with its legs, what it waits for now and what happens if it
// stops. It draws what main sent and decides nothing; a button names a payment by the id main gave it and main checks the id and the action.
import type { PaymentItemView, PaymentLegIcon, PopoverView } from '../../main/wallet/wallet-popover-view.js'
import { pressDismiss } from './dismiss-gate.js'

export interface PaymentsHandlers {
  readonly back: () => void
  readonly askAgain: (payment: string) => void
  readonly dismiss: (payment: string) => void
  readonly letGo: (payment: string) => void
  readonly setAside: (payment: string) => void
  readonly armDismiss: (payment: string) => void
}

type PaymentsPage = Extract<PopoverView, { state: 'payments' }>

const ICONS: Readonly<Record<PaymentLegIcon, { readonly mark: string, readonly label: string }>> = {
  waiting: { mark: '○', label: 'Waiting' },
  asking: { mark: '✎', label: 'Asking for your signature' },
  'asking-parked': { mark: '✎', label: 'Waiting for your signature' },
  sending: { mark: '→', label: 'Sent' },
  confirming: { mark: '⌛', label: 'Confirming' },
  done: { mark: '✓', label: 'Done' },
  failed: { mark: '✕', label: 'Stopped' },
  refund: { mark: '↺', label: 'Refund due' },
  refunded: { mark: '↺', label: 'Refunded' }
}

function element<K extends keyof HTMLElementTagNameMap> (tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className !== '') node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function button (className: string, text: string, key: string, onPress: () => void): HTMLButtonElement {
  const node = element('button', className, text)
  node.type = 'button'
  node.dataset['key'] = key
  node.addEventListener('click', onPress)
  return node
}

function itemNode (item: PaymentItemView, handlers: PaymentsHandlers): HTMLElement {
  const root = element('li', 'payment')
  root.dataset['status'] = item.status
  root.append(element('div', 'payment-title', item.title))
  const legs = element('ol', 'payment-legs')
  for (const leg of item.legs) {
    const row = element('li', 'payment-leg')
    const icon = ICONS[leg.icon]
    const mark = element('span', 'leg-icon', icon.mark)
    mark.dataset['icon'] = leg.icon
    mark.setAttribute('role', 'img')
    mark.setAttribute('aria-label', icon.label)
    row.append(mark, element('span', 'leg-text', leg.text))
    legs.append(row)
  }
  root.append(legs, element('p', 'payment-now', item.now), element('p', 'payment-stops', item.ifItStops))
  if (item.actions.length > 0) {
    const actions = element('div', 'payment-actions')
    if (item.actions.includes('ask-again')) actions.append(button('action', 'Ask again', `ask-again-${item.id}`, () => { handlers.askAgain(item.id) }))
    if (item.actions.includes('let-go')) actions.append(button('action', 'Let go', `let-go-${item.id}`, () => { handlers.letGo(item.id) }))
    if (item.actions.includes('dismiss')) {
      // Main keeps the first press: it says when an item is armed, and honours the second press only some time after it and not too long after.
      const asked = item.dismissArmed === true
      const risk = element('p', 'payment-risk', asked ? item.dismissRisk ?? '' : '')
      risk.hidden = !asked
      const dismiss = button('action', asked ? 'Press again to dismiss' : 'Dismiss', `dismiss-${item.id}`, () => {
        if (pressDismiss(item) === 'dismiss') handlers.dismiss(item.id)
        else handlers.armDismiss(item.id)
      })
      root.append(risk)
      actions.append(dismiss)
    }
    if (item.actions.includes('set-aside')) actions.append(button('action', item.armed === true ? 'Press again to set it aside' : 'Set it aside (press twice)', `set-aside-${item.id}`, () => { handlers.setAside(item.id) }))
    root.append(actions)
  }
  return root
}

export function paymentsNodes (view: PaymentsPage, handlers: PaymentsHandlers): HTMLElement[] {
  const head = element('header', 'head')
  head.append(button('link back', 'Back', 'payments-back', handlers.back), element('h1', '', 'Payments in progress'))
  if (view.payments.items.length === 0) return [head, element('p', 'empty', 'Nothing is in progress.')]
  const list = element('ul', 'payments')
  for (const item of view.payments.items) list.append(itemNode(item, handlers))
  return [head, list]
}
