// The two things a person can do to an installed integration from its page: use what the browser ships in its place, and
// remove it. Each takes a second press. A built-in has neither: it is turned off, never removed.
import { h } from '../../../shared/dom.js'
import { pathFor } from '../../router.js'
import type { EntrySection } from '../../types.js'
import { command } from '../command.js'
import { removeKey } from '../row.js'
import { isArmed, press } from '../two-press.js'

const backKey = (id: string): string => `use-built-in:${id}`

export const actionsSection: EntrySection = {
  id: 'actions',
  title: 'Actions',
  order: 90,
  render: (rows, ctx, entry) => {
    if (!entry.removable) return null
    const first = rows[0]
    const groups = ctx.snapshot.groups.filter((group) => group.canGoBack && rows.some((row) => row.type === group.type && row.key === group.key))
    const asks = groups[0]?.backWords === 'Ask each time'
    const backArmed = isArmed(backKey(entry.id))
    const back = groups.length === 0
      ? null
      : h('button', {
        className: backArmed ? 'btn small armed' : 'btn small',
        type: 'button',
        textContent: backArmed ? (asks ? 'Press again to ask each time' : 'Press again to use the built-in') : (asks ? 'Ask each time instead' : 'Use the built-in instead'),
        onclick: () => {
          press(backKey(entry.id), () => { for (const group of groups) command(ctx, 'backToBuiltIn', { kind: group.type, key: group.key }) })
        }
      })
    if (back !== null) back.dataset['focus'] = `${entry.id}:use-built-in`
    const removeArmed = isArmed(removeKey({ id: entry.id }))
    const remove = ctx.isPrivate
      ? null
      : h('button', {
        className: removeArmed ? 'btn danger small armed' : 'btn danger small',
        type: 'button',
        textContent: removeArmed ? 'Press again to remove' : 'Remove',
        onclick: () => {
          press(removeKey({ id: entry.id }), () => {
            command(ctx, 'remove', { id: entry.id }, (reply) => {
              if (reply.ok && first !== undefined) ctx.navigate(pathFor({ view: 'type', type: first.type }))
            })
          })
        }
      })
    if (remove !== null) remove.dataset['focus'] = `${entry.id}:remove`
    if (back === null && remove === null) return null
    const warning = remove === null || entry.removeWarning === undefined ? null : h('p', { className: 'entry-line entry-remove-warning', textContent: entry.removeWarning })
    return h('section', { className: 'entry-section entry-actions', id: 'section-actions' }, warning, back, remove)
  }
}
