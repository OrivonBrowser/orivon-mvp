// The "Transactions in a row" page of the wallet popover: each series of transactions a site asked to send, how it stands or how it ended and what it cost, and a Stop for one
// still being sent. It draws what main sent and decides nothing: the words are the browser's, the site is named by its address, and the Stop names a series by the id main gave it.
import type { PopoverView, SeriesItemView, SeriesStatus } from '../../main/wallet/wallet-popover-view.js'

export interface SeriesHandlers {
  readonly back: () => void
  readonly stop: (series: string) => void
}

type SeriesPage = Extract<PopoverView, { state: 'series' }>

const MARKS: Readonly<Record<SeriesStatus, { readonly mark: string, readonly label: string }>> = {
  sending: { mark: '\u2192', label: 'Sending' },
  stopping: { mark: '\u231B', label: 'Stopping' },
  done: { mark: '\u2713', label: 'Done' },
  failed: { mark: '\u2715', label: 'Stopped' },
  cancelled: { mark: '\u25A0', label: 'Stopped' }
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

function itemNode (item: SeriesItemView, handlers: SeriesHandlers): HTMLElement {
  const root = element('li', 'series-row')
  root.dataset['status'] = item.status
  const title = element('div', 'series-title')
  const icon = MARKS[item.status]
  const mark = element('span', 'series-mark', icon.mark)
  mark.dataset['status'] = item.status
  mark.setAttribute('role', 'img')
  mark.setAttribute('aria-label', icon.label)
  title.append(mark, element('span', 'series-site', item.site))
  root.append(title, element('p', 'series-now', item.now))
  if (item.then !== '') root.append(element('p', 'series-then', item.then))
  if (item.actions.includes('stop')) {
    const actions = element('div', 'series-actions')
    actions.append(button('action', 'Stop', `stop-series-${item.id}`, () => { handlers.stop(item.id) }))
    root.append(actions)
  }
  return root
}

export function seriesNodes (view: SeriesPage, handlers: SeriesHandlers): HTMLElement[] {
  const head = element('header', 'head')
  head.append(button('link back', 'Back', 'series-back', handlers.back), element('h1', '', 'Transactions in a row'))
  const { items, hidden } = view.series
  if (items.length === 0) return [head, element('p', 'empty', 'No site is sending transactions.')]
  const list = element('ul', 'series')
  for (const item of items) list.append(itemNode(item, handlers))
  return hidden === 0 ? [head, list] : [head, list, element('p', 'series-hidden', `${String(hidden)} older ${hidden === 1 ? 'series is' : 'series are'} not shown.`)]
}
