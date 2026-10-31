// The types down the left, each with how many integrations it holds, the current place marked, and a dot beside an
// item that needs the person.
import { h } from '../../shared/dom.js'
import { pathFor } from '../router.js'
import type { Place } from '../router.js'
import type { PageContext, SidebarItem } from '../types.js'

/** The Extensions type has places under its list; the sidebar marks it for all of them. */
const same = (a: Place, b: Place): boolean => a.view === 'type' && b.view === 'type' ? a.type === b.type : pathFor(a) === pathFor(b)

function link (item: SidebarItem, current: Place, ctx: PageContext): HTMLElement {
  const href = pathFor(item.place)
  const count = item.count?.(ctx.snapshot) ?? null
  const attention = item.attention?.(ctx.snapshot) === true
  const a = h('a', {
    className: 'side-item',
    href,
    onclick: (event: MouseEvent) => { event.preventDefault(); ctx.navigate(href) }
  },
  h('span', { className: 'side-label', textContent: item.label }),
  attention ? h('span', { className: 'dot warn', title: 'Something needs your attention' }) : null,
  count === null ? null : h('span', { className: 'side-count', textContent: String(count) }))
  if (attention) a.setAttribute('aria-label', `${item.label}, something needs your attention`)
  if (same(item.place, current)) a.setAttribute('aria-current', 'page')
  a.dataset['focus'] = `side:${item.id}`
  return a
}

/** `current` is the place the page shows, with the first type resolved, so exactly one item is marked. */
export function sidebar (items: ReadonlyArray<SidebarItem | 'separator'>, current: Place, ctx: PageContext): HTMLElement {
  const nav = h('nav', { className: 'side' }, ...items.map((item) => item === 'separator' ? h('hr', { className: 'side-sep' }) : link(item, current, ctx)))
  nav.setAttribute('aria-label', 'Integrations')
  return nav
}
