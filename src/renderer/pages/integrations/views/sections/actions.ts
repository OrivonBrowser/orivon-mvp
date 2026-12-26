// The things a person can do to an integration from its page: use what the browser ships in its place, remove it, and delete the data
// a built-in keeps of its own. Each takes a second press. A built-in is turned off, never removed.
import { h } from '../../../shared/dom.js'
import { pathFor } from '../../router.js'
import { FOLDER_REMAINS_WORDS } from '../../model.js'
import type { EntrySection, PageContext, Reply } from '../../types.js'
import { command } from '../command.js'
import { armedWords, confirmLabel, removeKey } from '../row.js'
import { isArmed, press } from '../two-press.js'
import { frame } from './frame.js'

const TITLE = 'Actions'

/** Moves to the list after a removal. The move hides the page's notice, so what is left on the computer is said again there. */
export function afterRemoval (ctx: PageContext, reply: Reply, list: string): void {
  if (!reply.ok) return
  ctx.navigate(list)
  if (reply.folderRemains === true) ctx.say(FOLDER_REMAINS_WORDS)
}

const backKey = (id: string): string => `use-built-in:${id}`
const clearKey = (id: string): string => `clear-data:${id}`

/** Deletes what a row keeps of its own (an AI agent's conversations); the row stays. */
function clearButton (ctx: PageContext, id: string, name: string): HTMLElement {
  const armed = isArmed(clearKey(id))
  const button = h('button', {
    className: armed ? 'btn danger small armed' : 'btn danger small',
    type: 'button',
    textContent: armed ? 'Press again to delete its data' : 'Delete its data',
    onclick: () => { press(clearKey(id), () => { ctx.announce(`Deleting the data of ${name}`); command(ctx, 'clearData', { id }) }) }
  })
  button.dataset['focus'] = `${id}:clear-data`
  return button
}

export const actionsSection: EntrySection = {
  id: 'actions',
  title: TITLE,
  column: 'side',
  order: 90,
  render: (rows, ctx, entry) => {
    if (!entry.removable) return entry.canClearData === true && !ctx.isPrivate ? frame('actions', TITLE, h('div', { className: 'entry-actions' }, clearButton(ctx, entry.id, entry.name))) : null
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
    const keeps = rows.some((row) => row.keepsKeys === true) ? { name: entry.name, keepsKeys: true as const } : { name: entry.name }
    const remove = ctx.isPrivate
      ? null
      : h('button', {
        className: removeArmed ? 'btn danger small armed' : 'btn danger small',
        type: 'button',
        textContent: removeArmed ? armedWords(keeps) : 'Remove',
        onclick: () => {
          press(removeKey({ id: entry.id }), () => {
            command(ctx, 'remove', { id: entry.id }, (reply) => {
              if (first !== undefined) afterRemoval(ctx, reply, pathFor({ view: 'type', type: first.type }))
            })
          })
        }
      })
    if (remove !== null) {
      remove.dataset['focus'] = `${entry.id}:remove`
      remove.setAttribute('aria-label', removeArmed ? confirmLabel(keeps) : `Remove ${entry.name}`)
    }
    const clear = entry.canClearData === true && !ctx.isPrivate ? clearButton(ctx, entry.id, entry.name) : null
    if (back === null && remove === null && clear === null) return null
    const warning = remove === null || entry.removeWarning === undefined ? null : h('p', { className: 'entry-line entry-remove-warning', textContent: entry.removeWarning })
    return frame('actions', TITLE, h('div', { className: 'entry-actions' }, warning, back, clear, remove))
  }
}
