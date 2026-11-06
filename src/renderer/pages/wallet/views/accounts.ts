// The accounts of this browser: a card for each, a way to make one, a way to bring one in. In a private window the wallet is
// either closed, with the words that say how to open it, or read-only.
import { h, replaceChildren } from '../../shared/dom.js'
import type { PageContext, WalletView } from '../types.js'
import { PRIVATE_HOW, PRIVATE_READ_ONLY, PRIVATE_WORDS, unreadableAccountsWords } from '../words.js'
import { accountCard, cancelRename } from './card.js'
import { cancelCreate, createPanel, startCreate } from './create.js'
import { hideReveal } from './reveal.js'

function closed (): HTMLElement {
  return h('div', { className: 'private-note' },
    h('h2', { textContent: 'Accounts' }),
    h('p', { className: 'private-words', textContent: PRIVATE_WORDS }),
    h('p', { className: 'muted', textContent: PRIVATE_HOW }))
}

function header (ctx: PageContext): HTMLElement {
  const create = h('button', { className: 'btn primary', type: 'button', textContent: 'Create account', onclick: () => { void startCreate(ctx) } })
  create.dataset['focus'] = 'create-open'
  const bring = h('a', { className: 'btn', href: '/import', textContent: 'Import recovery phrase', onclick: (event: MouseEvent) => { event.preventDefault(); ctx.navigate('/import') } })
  bring.dataset['focus'] = 'import-open'
  return h('div', { className: 'view-head' }, h('h2', { textContent: 'Accounts' }), ctx.isPrivate ? null : h('div', { className: 'view-actions' }, create, bring))
}

export const accountsView: WalletView = {
  render (content, _place, ctx) {
    if (!ctx.available) {
      replaceChildren(content, closed())
      return
    }
    const rows = ctx.accounts
    const none = rows.every((account) => account.kind !== 'phrase')
    replaceChildren(content,
      header(ctx),
      ctx.isPrivate ? h('p', { className: 'muted', textContent: PRIVATE_READ_ONLY }) : null,
      ctx.unreadable > 0 ? h('p', { className: 'banner info', textContent: unreadableAccountsWords(ctx.unreadable) }) : null,
      createPanel(ctx),
      none ? h('p', { className: 'empty', textContent: ctx.isPrivate ? 'This account list is empty.' : 'No accounts yet. Create one, or import a recovery phrase.' }) : null,
      rows.length === 0 ? null : h('ul', { className: 'accounts' }, ...rows.map((account) => accountCard(account, ctx))))
  },
  leave (ctx) {
    cancelCreate(ctx)
    cancelRename()
    hideReveal(ctx)
  }
}
