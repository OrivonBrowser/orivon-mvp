// One account as the page draws it: its name, what kind it is and where it is kept. The wallet page holds no recovery phrase: a card is the Saved passwords card, which
// says where its logins are kept and opens them in Settings. Accounts that hold recovery phrases are set up, backed up and removed in their own page, from Integrations.
import { h } from '../../shared/dom.js'
import { pathFor } from '../router.js'
import type { AccountRow, PageContext } from '../types.js'
import { createdOn } from '../words.js'

const button = (label: string, onclick: () => void, className = 'btn'): HTMLButtonElement => h('button', { className, type: 'button', textContent: label, onclick })

function nameLine (account: AccountRow, ctx: PageContext, selected: boolean): HTMLElement {
  if (selected) return h('h2', { className: 'acard-name', textContent: account.name })
  const href = pathFor({ view: 'account', id: account.id })
  const link = h('a', { className: 'acard-name', href, textContent: account.name, onclick: (event: MouseEvent) => { event.preventDefault(); ctx.navigate(href) } })
  link.dataset['focus'] = `card:${account.id}`
  return link
}

function actionsOf (account: AccountRow, ctx: PageContext): HTMLElement {
  const open = button('Open Saved passwords', () => { ctx.openPage('settings', '/passwords') })
  open.dataset['focus'] = `vault:${account.id}`
  return h('div', { className: 'acard-actions' }, open)
}

export function accountCard (account: AccountRow, ctx: PageContext, selected = false): HTMLElement {
  const made = createdOn(account.createdAt)
  const card = h('li', { className: `acard${selected ? ' selected' : ''}` },
    h('div', { className: 'acard-head' },
      nameLine(account, ctx, selected),
      h('p', { className: 'acard-type' }, made === '' ? account.type : `${account.type} · created `, made === '' ? null : h('span', { className: 'acard-created', textContent: made }))),
    h('p', { className: 'muted', textContent: 'Your saved logins are kept here. They are shown and removed one by one in Settings.' }),
    actionsOf(account, ctx))
  card.dataset['id'] = account.id
  return card
}
