// The Accounts list: a row for each Account, with the kind of keys it holds, where it comes from, how it is doing and, for the
// Accounts the wallet holds, a button to manage them there; an installed Account with a page of its own has one to set it up. A private
// window that was not told to run the built-in Account has no row of it, so the list says so in its place and how to change that.
import { h } from '../../shared/dom.js'
import { serviceIcon } from '../../shared/service-icon.js'
import { rowKey } from '../model.js'
import type { IntegrationRow, PageContext, TypeView } from '../types.js'
import { MANAGE_WORDS, BUILT_IN_ACCOUNT, NOT_AVAILABLE_HOW, NOT_AVAILABLE_WORDS, accountUnavailable, rowWords, walletPlace } from '../wallet-words.js'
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

/** The built-in Account's place in a private window that holds no row of it. */
export function unavailableAccount (ctx: PageContext): HTMLElement | null {
  if (!accountUnavailable(ctx.snapshot.rows, ctx.isPrivate)) return null
  const row = h('li', { className: 'irow unavailable' },
    serviceIcon(BUILT_IN_ACCOUNT.icon, BUILT_IN_ACCOUNT.name, 'row-tile', 'div'),
    h('div', { className: 'row-main' },
      h('span', { className: 'row-name', textContent: BUILT_IN_ACCOUNT.name }),
      h('span', { className: 'row-origin built-in', textContent: `${BUILT_IN_ACCOUNT.words} · Built in` })),
    h('span', { className: 'row-health' }, h('span', { className: 'dot idle' }), h('span', { textContent: NOT_AVAILABLE_WORDS })))
  return h('section', { className: 'group' },
    h('ul', { className: 'rows cards', role: 'list', ariaLabel: 'Accounts' }, row),
    h('p', { className: 'muted unavailable-how', textContent: NOT_AVAILABLE_HOW }))
}

const list = typeList({
  words: rowWords,
  control: (row, _group, ctx, place) => [manageButton(row, ctx, place), setupButton(row, ctx, place), switchCell(row, ctx, place)],
  controlWidth: 176,
  lead: unavailableAccount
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
