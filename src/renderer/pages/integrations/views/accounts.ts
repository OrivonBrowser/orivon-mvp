// The Accounts list: a row for each Account, with the kind of keys it holds, where it comes from, how it is doing and, for the
// saved-logins Account, a button to manage it in the wallet; an installed Account with a page of its own has one to set it up. A private
// window that leaves an Account out lists it ahead of the rest as not available there, and says how to change that.
import { h } from '../../shared/dom.js'
import { serviceIcon } from '../../shared/service-icon.js'
import { rowKey } from '../model.js'
import type { IntegrationRow, PageContext, TypeView } from '../types.js'
import { MANAGE_WORDS, NOT_AVAILABLE_HOW, NOT_AVAILABLE_WORDS, rowWords, walletPlace } from '../wallet-words.js'
import { askSetupsAgain, setupButton } from './account-setup.js'
import { switchCell } from './row.js'
import { typeList } from './type-list.js'

function manageButton (row: IntegrationRow, ctx: PageContext, focusPlace: string = rowKey(row)): HTMLElement | null {
  const place = walletPlace(row)
  if (place === undefined) return null
  const button = h('button', { className: 'btn small', type: 'button', textContent: MANAGE_WORDS, onclick: () => { ctx.openPage('wallet', place) } })
  button.setAttribute('aria-label', `${MANAGE_WORDS}: ${row.name}`)
  button.dataset['focus'] = `${focusPlace}:manage`
  return button
}

/** One Account the window leaves out: its mark, its name, what it keeps and where it comes from, and that it is not available here. */
function unavailableRow (row: IntegrationRow): HTMLElement {
  const origin = row.builtIn ? 'Built in' : (row.site ?? '')
  return h('li', { className: 'irow unavailable' },
    serviceIcon(row.icon, row.name, 'row-tile', 'div', row.iconUrl),
    h('div', { className: 'row-main' },
      h('span', { className: 'row-name', textContent: row.name }),
      h('span', { className: row.builtIn ? 'row-origin built-in' : 'row-origin', textContent: [rowWords(row) ?? '', origin].filter((part) => part !== '').join(' · ') })),
    h('span', { className: 'row-health' }, h('span', { className: 'dot idle' }), h('span', { textContent: NOT_AVAILABLE_WORDS })))
}

/** The Accounts a private window leaves out, in a list of their own with the words that say how to use them here; none when it leaves none out. */
export function unavailableAccounts (ctx: PageContext): HTMLElement | null {
  const left = (ctx.snapshot.leftOut ?? []).filter((row) => row.type === 'account')
  if (!ctx.isPrivate || left.length === 0) return null
  return h('section', { className: 'group' },
    h('ul', { className: 'rows cards', role: 'list', ariaLabel: 'Accounts' }, ...left.map(unavailableRow)),
    h('p', { className: 'muted unavailable-how', textContent: NOT_AVAILABLE_HOW }))
}

const list = typeList({
  words: rowWords,
  control: (row, _group, ctx, place) => [manageButton(row, ctx, place), setupButton(row, ctx, place), switchCell(row, ctx, place)],
  controlWidth: 176,
  lead: unavailableAccounts
})

/** The list, whose setup buttons ask main again when a change keeps the rows where they stand: the count they follow is not in the registry. */
export const accountsView: TypeView = {
  ...list,
  remark: (snapshot, info) => {
    if (list.remark?.(snapshot, info) !== true) return false
    askSetupsAgain()
    return true
  }
}
