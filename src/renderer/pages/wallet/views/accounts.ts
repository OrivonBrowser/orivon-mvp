// The accounts the wallet page itself holds: the Saved passwords card, and the notices about the files of keys saved for installed Accounts. Recovery-phrase Accounts are
// integrations: each is set up, backed up and removed in its own page, which the line under the title points to.
import { h, replaceChildren } from '../../shared/dom.js'
import type { PageContext, WalletView } from '../types.js'
import { ACCOUNTS_ELSEWHERE, SET_KEYS_ASIDE_LABEL, blockedKeysWords, keyAsideWords, refusalWords, sparedKeysWords } from '../words.js'
import { accountCard } from './card.js'

async function startKeysAgain (ctx: PageContext): Promise<void> {
  const reply = await ctx.request<unknown>('startKeysAgain')
  const failure = refusalWords(reply)
  if (failure !== null) {
    ctx.say(failure === '' ? null : failure)
    return
  }
  ctx.say(null)
  ctx.announce('The saved Account keys were set aside')
}

/** The same for the file of keys saved for installed Accounts: in a private window it only says so, since a window of that kind sets nothing aside. */
function blockedKeysPanel (blocked: NonNullable<PageContext['keysBlocked']>, ctx: PageContext): HTMLElement {
  const way = blocked.cause === 'form' && !ctx.isPrivate
    ? h('div', { className: 'view-actions' }, h('button', { className: 'btn', type: 'button', textContent: `${SET_KEYS_ASIDE_LABEL}...`, onclick: () => { void startKeysAgain(ctx) } }))
    : null
  return h('div', { className: 'banner error', role: 'alert' }, h('p', { textContent: blockedKeysWords(blocked, ctx.isPrivate) }), way)
}

export const accountsView: WalletView = {
  render (content, _place, ctx) {
    replaceChildren(content,
      h('div', { className: 'view-head' }, h('h2', { textContent: 'Accounts' })),
      h('p', { className: 'muted', textContent: ACCOUNTS_ELSEWHERE }),
      ctx.keysBlocked === undefined ? null : blockedKeysPanel(ctx.keysBlocked, ctx),
      ctx.keyAsides.length > 0 ? h('p', { className: 'banner info', textContent: keyAsideWords(ctx.keyAsides) }) : null,
      ctx.sparedKeys > 0 ? h('p', { className: 'banner info', textContent: sparedKeysWords(ctx.sparedKeys) }) : null,
      ctx.accounts.length === 0 ? null : h('ul', { className: 'accounts' }, ...ctx.accounts.map((account) => accountCard(account, ctx))))
  }
}
