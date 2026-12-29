// The Crypto list: under each coin's code the one integration that answers its rules reads Default, and each other reads Idle
// beside Make default. Going back to the built-in one is the list's usual link under the group.
import { h } from '../../shared/dom.js'
import { offersMakeDefault } from '../model.js'
import { IDLE_WORDS, cryptoEnd } from '../wallet-words.js'
import { defaultBadge, defaultButton } from './row.js'
import { typeList } from './type-list.js'

export const cryptoView = typeList({
  controlWidth: 140,
  control: (row, _group, ctx, place) => {
    const end = cryptoEnd(row)
    if (end === 'default') return [defaultBadge()]
    return [end === 'idle' ? h('span', { className: 'row-idle muted', textContent: IDLE_WORDS }) : null, offersMakeDefault(row, ctx.isPrivate) ? defaultButton(row, ctx, place) : null]
  }
})
