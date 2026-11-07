// The accounts of this browser: a card for each, a way to make one, a way to bring one in. In a private window the wallet is
// either closed, with the words that say how to open it, or read-only.
import { h, replaceChildren } from '../../shared/dom.js'
import type { PageContext, WalletView } from '../types.js'
import { PRIVATE_HOW, PRIVATE_READ_ONLY, PRIVATE_WORDS, SET_ASIDE_LABEL, SET_KEYS_ASIDE_LABEL, asideWords, blockedAccountsWords, blockedKeysWords, keyAsideWords, refusalWords, sparedKeysWords, unreadableAccountsWords } from '../words.js'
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
  return h('div', { className: 'view-head' }, h('h2', { textContent: 'Accounts' }), ctx.isPrivate || ctx.blocked !== undefined ? null : h('div', { className: 'view-actions' }, create, bring))
}

async function startAgain (ctx: PageContext, request: 'startAgain' | 'startKeysAgain'): Promise<void> {
  const reply = await ctx.request<unknown>(request)
  const failure = refusalWords(reply)
  if (failure !== null) {
    ctx.say(failure === '' ? null : failure)
    return
  }
  ctx.say(null)
  ctx.announce(request === 'startAgain' ? 'The saved accounts were set aside' : 'The saved Account keys were set aside')
}

/** The panel that says the file of accounts is left as it is, and, when it is a file of another form, the one way out. */
function blockedPanel (blocked: NonNullable<PageContext['blocked']>, ctx: PageContext): HTMLElement {
  const way = blocked.cause === 'form' && !ctx.isPrivate
    ? h('div', { className: 'view-actions' }, h('button', { className: 'btn', type: 'button', textContent: `${SET_ASIDE_LABEL}...`, onclick: () => { void startAgain(ctx, 'startAgain') } }))
    : null
  return h('div', { className: 'banner error', role: 'alert' }, h('p', { textContent: blockedAccountsWords(blocked) }), way)
}

/** The same for the file of keys saved for installed Accounts: in a private window it only says so, since a window of that kind sets nothing aside. */
function blockedKeysPanel (blocked: NonNullable<PageContext['keysBlocked']>, ctx: PageContext): HTMLElement {
  const way = blocked.cause === 'form' && !ctx.isPrivate
    ? h('div', { className: 'view-actions' }, h('button', { className: 'btn', type: 'button', textContent: `${SET_KEYS_ASIDE_LABEL}...`, onclick: () => { void startAgain(ctx, 'startKeysAgain') } }))
    : null
  return h('div', { className: 'banner error', role: 'alert' }, h('p', { textContent: blockedKeysWords(blocked, ctx.isPrivate) }), way)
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
      ctx.blocked === undefined ? null : blockedPanel(ctx.blocked, ctx),
      ctx.asides.length > 0 ? h('p', { className: 'banner info', textContent: asideWords(ctx.asides) }) : null,
      ctx.keysBlocked === undefined ? null : blockedKeysPanel(ctx.keysBlocked, ctx),
      ctx.keyAsides.length > 0 ? h('p', { className: 'banner info', textContent: keyAsideWords(ctx.keyAsides) }) : null,
      ctx.unreadable > 0 ? h('p', { className: 'banner info', textContent: unreadableAccountsWords(ctx.unreadable) }) : null,
      ctx.sparedKeys > 0 ? h('p', { className: 'banner info', textContent: sparedKeysWords(ctx.sparedKeys) }) : null,
      createPanel(ctx),
      none && ctx.blocked === undefined ? h('p', { className: 'empty', textContent: ctx.isPrivate ? 'This account list is empty.' : 'No accounts yet. Create one, or import a recovery phrase.' }) : null,
      rows.length === 0 ? null : h('ul', { className: 'accounts' }, ...rows.map((account) => accountCard(account, ctx))))
  },
  leave (ctx) {
    cancelCreate(ctx)
    cancelRename()
    hideReveal(ctx)
  }
}
