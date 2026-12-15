// The Protocols page's list of the schemes that share an identity: shown only where two or more served schemes name the same kind of content, in the person's order, moved by the
// grip, by a drag, or by Alt+Up / Alt+Down. The first in a group is the one taken at its word for that content. The generic list of the type (`type-list.ts`) draws the schemes themselves.
import { h } from '../../shared/dom.js'
import { installListDrag } from '../../shared/drag-list.js'
import { gripIcon } from '../../shared/icons.js'
import { movedWords } from '../model.js'
import type { SchemeOrderClaim, SchemeOrderGroup } from '../scheme-order-model.js'
import { SCHEME_ORDER_TITLE, SCHEME_ORDER_WORDS, claimKey, dropPlace, groupWords, nudgePlace, placeWords } from '../scheme-order-model.js'
import type { PageContext, TypeView } from '../types.js'
import { command } from './command.js'
import { typeList } from './type-list.js'

/** The drags of the last draw; a draw ends them before it replaces their lists. */
let drags: Array<() => void> = []

function endDrags (): void {
  for (const end of drags) end()
  drags = []
}

function claimRow (claim: SchemeOrderClaim, claims: readonly SchemeOrderClaim[], index: number): HTMLElement {
  const grip = h('button', { className: 'drag-grip', type: 'button', title: 'Drag, or press Alt+Up / Alt+Down' }, gripIcon())
  grip.setAttribute('aria-label', `Move ${claim.name}, now ${String(index + 1)} of ${String(claims.length)}`)
  grip.dataset['focus'] = `scheme-order:${claimKey(claim)}:grip`
  const item = h('li', { className: 'irow scheme-order-row' },
    h('div', { className: 'row-lead' }, grip, h('span', { className: 'row-pos', textContent: String(index + 1) })),
    h('div', { className: 'row-main' },
      h('div', { className: 'row-nameline' },
        h('span', { className: 'row-name', textContent: claim.name }),
        h('span', { className: 'row-note muted', textContent: `· ${claim.key}://` })),
      h('span', { className: 'row-note muted', textContent: placeWords(index) })))
  item.dataset['rowKey'] = claimKey(claim)
  return item
}

function groupList (group: SchemeOrderGroup, ctx: PageContext): HTMLElement {
  const { claims } = group
  const byKey = new Map(claims.map((claim) => [claimKey(claim), claim]))
  const list = h('ul', { className: 'rows cards', role: 'list' }, ...claims.map((claim, index) => claimRow(claim, claims, index)))
  list.setAttribute('aria-label', groupWords(group.identity))
  // One move at a time: main answers and the page draws again, which replaces this list.
  let busy = false
  const moveTo = (claim: SchemeOrderClaim, toIndex: number): void => {
    if (busy) return
    busy = true
    command(ctx, 'moveClaim', { id: claim.id, key: claim.key, toIndex }, (reply) => {
      busy = false
      if (reply.ok) ctx.announce(movedWords(claim.name, toIndex, claims.length))
    })
  }
  list.addEventListener('keydown', (event) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    const target = event.target as HTMLElement
    if (target.closest('.drag-grip') === null) return
    const key = target.closest<HTMLElement>('.irow')?.dataset['rowKey'] ?? ''
    const claim = byKey.get(key)
    if (claim === undefined) return
    event.preventDefault()
    const up = event.key === 'ArrowUp'
    const to = nudgePlace(claims, key, up ? -1 : 1)
    if (to !== null) moveTo(claim, to)
    else ctx.announce(`${claim.name} is already ${up ? 'first' : 'last'}`)
  })
  let release: (() => void) | null = null
  drags.push(installListDrag({
    pane: list,
    rows: () => [...list.querySelectorAll<HTMLElement>(':scope > .irow')],
    idOf: (element) => element.dataset['rowKey'] ?? '',
    handle: '.drag-grip',
    enabled: () => true,
    grab: (id) => [id],
    badge: false,
    // From the press, not the first move: a draw between the two would drop the press with the old list.
    onGrab: () => { release ??= ctx.holdRedraws() },
    onLetGo: () => { release?.(); release = null },
    drop: ([id], target) => {
      const claim = id === undefined ? undefined : byKey.get(id)
      if (claim === undefined || id === undefined || target.kind !== 'between') return
      moveTo(claim, dropPlace(claims, id, target.index))
    }
  }))
  return list
}

/** The section over the list of schemes: one list for each identity that two or more served schemes share; nothing when none is shared. */
function schemeOrder (ctx: PageContext): HTMLElement | null {
  endDrags()
  const groups = ctx.snapshot.schemeOrder
  if (groups === undefined || groups.length === 0) return null
  return h('section', { className: 'group scheme-order' },
    h('h3', { className: 'group-head', textContent: SCHEME_ORDER_TITLE }),
    h('p', { className: 'group-note', textContent: SCHEME_ORDER_WORDS }),
    ...groups.flatMap((group) => [h('h4', { className: 'group-head', textContent: groupWords(group.identity) }), groupList(group, ctx)]))
}

const base = typeList({ lead: schemeOrder })

export const protocolView: TypeView = {
  ...base,
  leave: () => {
    endDrags()
    base.leave?.()
  }
}
