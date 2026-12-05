// The Accounts list: a row for each Account, with the kind of keys it holds, where it comes from, how it is doing and, for the
// saved-logins Account, a button to manage it in the wallet; an installed Account with a page of its own has one to set it up.
import { h } from '../../shared/dom.js'
import { rowKey } from '../model.js'
import type { IntegrationRow, PageContext, TypeView } from '../types.js'
import { MANAGE_WORDS, rowWords, walletPlace } from '../wallet-words.js'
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

const list = typeList({
  words: rowWords,
  control: (row, _group, ctx, place) => [manageButton(row, ctx, place), setupButton(row, ctx, place), switchCell(row, ctx, place)],
  controlWidth: 176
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
