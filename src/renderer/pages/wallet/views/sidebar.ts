// The places down the left, the current one marked.
import { h } from '../../shared/dom.js'
import { pathFor } from '../router.js'
import type { Place } from '../router.js'
import type { PageContext, SidebarItem } from '../types.js'

function link (item: SidebarItem, current: Place, ctx: PageContext): HTMLElement {
  const href = pathFor(item.place)
  const a = h('a', {
    className: 'side-item',
    href,
    onclick: (event: MouseEvent) => { event.preventDefault(); ctx.navigate(href) }
  }, h('span', { className: 'side-label', textContent: item.label }))
  if (item.views.includes(current.view)) a.setAttribute('aria-current', 'page')
  a.dataset['focus'] = `side:${item.id}`
  return a
}

export function sidebar (items: readonly SidebarItem[], current: Place, ctx: PageContext): HTMLElement {
  const nav = h('nav', { className: 'side' }, ...items.map((item) => link(item, current, ctx)))
  nav.setAttribute('aria-label', 'Wallet')
  return nav
}
