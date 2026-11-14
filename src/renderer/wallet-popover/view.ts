// Draws the wallet popover from the view main sends, and decides nothing: every button names a row or a place and main checks
// it. Every text goes in through textContent, never markup, because an account's name, a node's name and a site's name are
// written by somebody else.
import type { ActivityView, AccountView, BalanceView, PopoverChain, PopoverView, RowView, WalletTarget } from '../../main/wallet/wallet-popover-view.js'
import { paymentsNodes } from './payments-view.js'
import { seriesNodes } from './series-view.js'

export interface PopoverHandlers {
  readonly copy: (account: string, chain: PopoverChain) => void
  readonly switchAccount: (account: string) => void
  readonly setNetwork: (network: string) => void
  readonly openWallet: (to: WalletTarget) => void
  readonly openSettings: () => void
  readonly openPayments: () => void
  readonly openSeries: () => void
  readonly stopSeries: (series: string) => void
  readonly backToWallet: () => void
  readonly askAgain: (payment: string) => void
  readonly dismiss: (payment: string) => void
  readonly letGo: (payment: string) => void
  readonly setAside: (payment: string) => void
  readonly armDismiss: (payment: string) => void
}

type Ready = Extract<PopoverView, { state: 'ready' }>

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

function balanceNode (balance: BalanceView, handlers: PopoverHandlers): HTMLElement {
  const root = element('div', 'balance')
  root.dataset['state'] = balance.state
  switch (balance.state) {
    case 'ready': {
      root.append(element('span', 'amount', `${balance.amount} ${balance.unit}`))
      if (balance.fiat !== undefined) root.append(element('span', 'fiat', balance.fiat))
      const badge = element('span', 'badge', balance.badge.kind === 'verified' ? 'verified' : balance.badge.label)
      badge.dataset['kind'] = balance.badge.kind
      root.append(badge)
      break
    }
    case 'loading':
      root.append(element('span', 'pending', balance.words))
      break
    case 'node-off':
      root.append(button('link', 'Ethereum node off', 'node-off', () => { handlers.openSettings() }))
      break
    case 'unavailable':
      root.append(element('span', 'pending', 'Could not read the balance'))
      break
  }
  return root
}

function rowNode (account: string, row: RowView, handlers: PopoverHandlers): HTMLElement {
  const root = element('li', 'row')
  root.dataset['chain'] = row.chain
  const top = element('div', 'row-top')
  const address = element('code', 'address', row.short)
  address.title = row.address
  top.append(element('span', 'chain', row.name), address, button('copy', 'Copy', `copy-${row.chain}`, () => { handlers.copy(account, row.chain) }))
  top.lastElementChild?.setAttribute('aria-label', `Copy the ${row.name} address`)
  root.append(top)
  if (row.balance !== undefined) root.append(balanceNode(row.balance, handlers))
  return root
}

function activityNode (entry: ActivityView): HTMLElement {
  const root = element('li', 'event')
  const outcome = element('span', 'outcome', entry.outcome)
  outcome.dataset['outcome'] = entry.outcome
  const line = element('div', 'event-line')
  line.append(element('span', 'event-text', entry.text), outcome)
  root.append(line, element('div', 'event-meta', `${entry.site} · ${entry.ago}`))
  return root
}

function accountHeader (view: Ready, handlers: PopoverHandlers): HTMLElement {
  const head = element('header', 'head')
  const title = element('div', 'title')
  if (view.accounts.length > 1) {
    const switcher = button('switcher', view.account.label, 'switcher', () => {
      const list = head.querySelector<HTMLElement>('.accounts')
      if (list === null) return
      list.hidden = !list.hidden
      switcher.setAttribute('aria-expanded', String(!list.hidden))
    })
    switcher.setAttribute('aria-haspopup', 'true')
    switcher.setAttribute('aria-expanded', 'false')
    title.append(switcher)
  } else {
    title.append(element('h1', '', view.account.label))
  }
  const links = element('div', 'head-links')
  links.append(button('send', 'Send', 'send', () => { handlers.openWallet('send') }), button('link', 'Open wallet', 'open-wallet', () => { handlers.openWallet('wallet') }))
  head.append(title, links)
  if (view.accounts.length > 1) {
    const list = element('ul', 'accounts')
    list.hidden = true
    list.setAttribute('aria-label', 'Accounts')
    for (const other of view.accounts) list.append(accountChoice(other, other.ref === view.account.ref, handlers))
    head.append(list)
  }
  return head
}

function accountChoice (account: AccountView, current: boolean, handlers: PopoverHandlers): HTMLElement {
  const item = element('li', '')
  const choice = button('account-choice', account.label, `account-${account.ref}`, () => { handlers.switchAccount(account.ref) })
  choice.setAttribute('aria-current', String(current))
  item.append(choice)
  return item
}

function networkNode (view: Ready, handlers: PopoverHandlers): HTMLElement | undefined {
  if (view.networks === undefined) return undefined
  const group = element('div', 'networks')
  group.setAttribute('role', 'radiogroup')
  group.setAttribute('aria-label', 'Network')
  group.append(element('span', 'networks-label', 'Network:'))
  for (const option of view.networks) {
    const choice = button('network', option.label.replace(/^Ethereum /, ''), `network-${option.id}`, () => { handlers.setNetwork(option.id) })
    choice.setAttribute('role', 'radio')
    choice.setAttribute('aria-checked', String(option.id === view.network))
    choice.title = option.label
    group.append(choice)
  }
  return group
}

function readyNodes (view: Ready, handlers: PopoverHandlers): HTMLElement[] {
  const nodes: HTMLElement[] = [accountHeader(view, handlers)]
  const networks = networkNode(view, handlers)
  if (networks !== undefined) nodes.push(networks)
  if (view.backup) {
    const banner = element('div', 'backup')
    banner.setAttribute('role', 'status')
    banner.append(element('span', '', 'Back up your account'), button('back-up', 'Back up', 'back-up', () => { handlers.openWallet('backup') }))
    nodes.push(banner)
  }
  const rows = element('ul', 'rows')
  for (const row of view.rows) rows.append(rowNode(view.account.ref, row, handlers))
  nodes.push(rows)
  if (view.series !== undefined) nodes.push(button('payments-line series-line', view.series.active > 0 ? `Sending transactions in a row (${String(view.series.active)}) \u203A` : `Transactions in a row (${String(view.series.count)}) \u203A`, 'series', handlers.openSeries))
  if (view.payments !== undefined) nodes.push(button('payments-line', `Payments in progress (${String(view.payments.count)}) \u203A`, 'payments', handlers.openPayments))
  const activity = element('section', 'activity')
  activity.append(element('h2', '', 'Recent activity'))
  if (view.activity.length === 0) {
    activity.append(element('p', 'empty', 'Nothing signed yet.'))
  } else {
    const list = element('ul', 'events')
    for (const entry of view.activity) list.append(activityNode(entry))
    activity.append(list)
  }
  nodes.push(activity)
  return nodes
}

function message (words: string, action?: { readonly label: string, readonly key: string, readonly press: () => void }): HTMLElement[] {
  const nodes: HTMLElement[] = [element('p', 'notice', words)]
  if (action !== undefined) nodes.push(button('action', action.label, action.key, action.press))
  return nodes
}

/** The nodes of one view. The page replaces its content with them and puts the keyboard back on the button it was on. */
export function viewNodes (view: PopoverView, handlers: PopoverHandlers): HTMLElement[] {
  switch (view.state) {
    case 'private':
      return [element('p', 'notice', view.notice), ...(view.hint === undefined ? [] : [element('p', 'hint', view.hint)])]
    case 'setting-up':
      return message('Setting up your account...')
    case 'needs-setup':
      return view.keyring
        ? message('Your wallet needs an OS keyring. Orivon could not find one, so it did not create an account.', { label: 'Import a recovery phrase', key: 'import', press: () => { handlers.openWallet('import') } })
        : message(`Your wallet is not ready: ${view.reason}.`, { label: 'Open wallet', key: 'open-wallet', press: () => { handlers.openWallet('wallet') } })
    case 'no-account':
      return message('You do not have an account yet.', { label: 'Open wallet', key: 'open-wallet', press: () => { handlers.openWallet('wallet') } })
    case 'ready':
      return readyNodes(view, handlers)
    case 'payments':
      return paymentsNodes(view, { back: handlers.backToWallet, askAgain: handlers.askAgain, dismiss: handlers.dismiss, letGo: handlers.letGo, setAside: handlers.setAside, armDismiss: handlers.armDismiss })
    case 'series':
      return seriesNodes(view, { back: handlers.backToWallet, stop: handlers.stopSeries })
  }
}
