// One account, selected by its address. The address only selects: it shows the card, and nothing in it shows a phrase,
// makes an account or removes one.
import { h, replaceChildren } from '../../shared/dom.js'
import type { WalletView } from '../types.js'
import { PRIVATE_HOW, PRIVATE_WORDS } from '../words.js'
import { accountCard, cancelRename } from './card.js'
import { hideReveal } from './reveal.js'

export const accountDetailView: WalletView = {
  render (content, place, ctx) {
    if (place.view !== 'account') return
    if (!ctx.available) {
      replaceChildren(content, h('p', { className: 'private-words', textContent: PRIVATE_WORDS }), h('p', { className: 'muted', textContent: PRIVATE_HOW }))
      return
    }
    const account = ctx.accounts.find((each) => each.id === place.id)
    const back = h('a', { className: 'back', href: '/accounts', textContent: '← Accounts', onclick: (event: MouseEvent) => { event.preventDefault(); ctx.navigate('/accounts') } })
    back.dataset['focus'] = 'back'
    replaceChildren(content, back, account === undefined
      ? h('p', { className: 'empty', textContent: 'That account is not here.' })
      : h('ul', { className: 'accounts' }, accountCard(account, ctx, true)))
  },
  leave (ctx) {
    cancelRename()
    hideReveal(ctx)
  }
}
