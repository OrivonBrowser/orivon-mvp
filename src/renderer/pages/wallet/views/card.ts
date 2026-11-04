// One account as the page draws it: its name, what kind it is, when it was made, whether the person has its recovery
// phrase written down, and what can be done with it. A card of Saved passwords has no phrase to show, back up, rename or
// remove, and says where its logins are kept instead. In a private window a card has no buttons.
import { h } from '../../shared/dom.js'
import { pathFor } from '../router.js'
import type { AccountRow, PageContext } from '../types.js'
import { createdOn, refusalWords } from '../words.js'
import { hideReveal, isRevealOpen, revealPanel, startReveal } from './reveal.js'

let renaming: { id: string, label: string } | null = null

/** Drops a rename that was open. */
export function cancelRename (): void {
  renaming = null
}

async function rename (account: AccountRow, ctx: PageContext): Promise<void> {
  if (renaming?.id !== account.id) return
  const reply = await ctx.request<unknown>('rename', { id: account.id, label: renaming.label })
  const failure = refusalWords(reply)
  if (failure !== null) {
    ctx.say(failure === '' ? null : failure)
    return
  }
  renaming = null
  ctx.say(null)
  ctx.announce('Account renamed')
  ctx.repaint()
}

async function remove (account: AccountRow, ctx: PageContext): Promise<void> {
  const wasOpen = isRevealOpen()
  hideReveal(ctx)
  if (wasOpen) ctx.repaint()
  const reply = await ctx.request<unknown>('remove', { id: account.id })
  const failure = refusalWords(reply)
  if (failure !== null) {
    ctx.say(failure === '' ? null : failure)
    return
  }
  ctx.say(null)
  ctx.announce(`${account.name} was removed`)
  if (location.pathname.startsWith(`${pathFor({ view: 'account', id: account.id })}`)) ctx.navigate('/accounts')
}

const button = (label: string, onclick: () => void, className = 'btn'): HTMLButtonElement => h('button', { className, type: 'button', textContent: label, onclick })

function nameLine (account: AccountRow, ctx: PageContext, selected: boolean): HTMLElement {
  if (renaming?.id === account.id) {
    const input = h('input', { className: 'text', type: 'text', value: renaming.label, maxLength: 100, autocomplete: 'off' })
    input.setAttribute('aria-label', 'Account name')
    input.dataset['focus'] = `rename:${account.id}`
    input.addEventListener('input', () => { if (renaming !== null) renaming.label = input.value })
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); void rename(account, ctx) }
      if (event.key === 'Escape') { renaming = null; ctx.repaint() }
    })
    return h('div', { className: 'acard-rename' }, input,
      button('Save', () => { void rename(account, ctx) }, 'btn primary'),
      button('Cancel', () => { renaming = null; ctx.repaint() }))
  }
  if (selected) return h('h2', { className: 'acard-name', textContent: account.name })
  const href = pathFor({ view: 'account', id: account.id })
  const link = h('a', { className: 'acard-name', href, textContent: account.name, onclick: (event: MouseEvent) => { event.preventDefault(); ctx.navigate(href) } })
  link.dataset['focus'] = `card:${account.id}`
  return link
}

function chips (account: AccountRow): HTMLElement[] {
  const made: HTMLElement[] = []
  if (account.kind === 'phrase' && !account.backedUp) made.push(h('span', { className: 'chip-warn', textContent: 'Not backed up' }))
  if (account.locked) made.push(h('span', { className: 'chip-warn', textContent: 'Locked: the keyring would not open it' }))
  if (account.kind === 'phrase' && !account.persisted) made.push(h('span', { className: 'chip-note', textContent: 'Lasts until you close Orivon' }))
  return made
}

function actionsOf (account: AccountRow, ctx: PageContext): HTMLElement {
  if (account.kind === 'vault') {
    const open = button('Open Saved passwords', () => { ctx.openPage('settings', '/passwords') })
    open.dataset['focus'] = `vault:${account.id}`
    return h('div', { className: 'acard-actions' }, open)
  }
  if (ctx.isPrivate) return h('div', { className: 'acard-actions' })
  const first = account.backedUp
    ? button('Show recovery phrase', () => { void startReveal(account, 'show', ctx) })
    : button('Back up', () => { void startReveal(account, 'backup', ctx) }, 'btn primary')
  first.dataset['focus'] = `show:${account.id}`
  const rename = button('Rename', () => { renaming = { id: account.id, label: account.name }; ctx.repaint() })
  rename.dataset['focus'] = `rename-open:${account.id}`
  const removal = button('Remove...', () => { void remove(account, ctx) }, 'btn danger')
  removal.dataset['focus'] = `remove:${account.id}`
  return h('div', { className: 'acard-actions' }, first, rename, removal)
}

export function accountCard (account: AccountRow, ctx: PageContext, selected = false): HTMLElement {
  const made = createdOn(account.createdAt)
  const card = h('li', { className: `acard${selected ? ' selected' : ''}` },
    h('div', { className: 'acard-head' },
      nameLine(account, ctx, selected),
      h('p', { className: 'acard-type' }, made === '' ? account.type : `${account.type} · created `, made === '' ? null : h('span', { className: 'acard-created', textContent: made })),
      chips(account).length === 0 ? null : h('div', { className: 'acard-chips' }, ...chips(account))),
    account.kind === 'vault' ? h('p', { className: 'muted', textContent: 'Your saved logins are kept here. They are shown and removed one by one in Settings.' }) : null,
    actionsOf(account, ctx),
    revealPanel(account, ctx))
  card.dataset['id'] = account.id
  return card
}
