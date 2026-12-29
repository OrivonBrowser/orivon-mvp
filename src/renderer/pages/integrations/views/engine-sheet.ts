// The sheet between the person and a move above the engine row of a group whose names the internet's DNS answers (`.com`, every other name): an
// integration placed there answers those names instead of DNS, so the move waits for a yes. Kept here, not in a view, so a redraw that lands while the sheet
// is open draws it still open; the registry refuses the same move without the yes (`move` in `src/integrations/registry-edit.ts`).
import { h } from '../../shared/dom.js'
import { engineMoveWords, movedWords, movesAboveEngine } from '../model.js'
import type { IntegrationGroup, IntegrationRow, PageContext, Reply } from '../types.js'
import { command } from './command.js'

interface Asked {
  readonly id: string
  readonly key: string
  readonly name: string
  readonly group: Pick<IntegrationGroup, 'type' | 'key'>
  readonly toIndex: number
  readonly total: number
}

let asked: Asked | null = null

/** Closes the sheet without moving anything. */
export function endEngineAsk (): void {
  asked = null
}

/**
 * Moves `row` to `toIndex` among `rows`, the rows of `group`, or opens the sheet when the move puts it above the engine row of a group the internet's DNS answers.
 * `done` runs with the registry's reply once the move was made.
 */
export function moveRow (ctx: PageContext, group: IntegrationGroup, rows: readonly IntegrationRow[], row: IntegrationRow, toIndex: number, done?: (reply: Reply) => void): void {
  if (!movesAboveEngine(group, rows, row.id, toIndex)) {
    command(ctx, 'move', { id: row.id, key: row.key, toIndex }, done)
    return
  }
  asked = { id: row.id, key: row.key, name: row.name, group, toIndex, total: rows.length }
  ctx.announce(engineMoveWords(row.name, group.key))
  ctx.repaint()
}

const FOCUS = 'engine-sheet'

/** The sheet of `group`, when a move into it waits for the person's answer; null otherwise. */
export function engineSheet (group: IntegrationGroup, ctx: PageContext): HTMLElement | null {
  if (asked === null || asked.group.type !== group.type || asked.group.key !== group.key) return null
  const { id, key, name, toIndex, total } = asked
  const cancel = h('button', { className: 'btn', type: 'button', textContent: 'Cancel', onclick: () => { asked = null; ctx.repaint() } })
  const confirm = h('button', {
    className: 'btn primary',
    type: 'button',
    textContent: 'Move above the built-in engine',
    onclick: () => {
      asked = null
      command(ctx, 'move', { id, key, toIndex, confirmed: true }, (reply) => { if (reply.ok) ctx.announce(movedWords(name, toIndex, total)) })
    }
  })
  confirm.dataset['focus'] = `${FOCUS}:confirm`
  cancel.dataset['focus'] = `${FOCUS}:cancel`
  const title = `Move ${name} above the built-in engine?`
  const sheet = h('section', { className: 'sheet engine-sheet', role: 'group' },
    h('h3', { className: 'sheet-title', textContent: title }),
    h('div', { className: 'sheet-body' },
      h('p', { className: 'engine-sheet-words', role: 'alert', textContent: engineMoveWords(name, group.key) }),
      h('p', { className: 'muted sheet-note', textContent: 'A name it does not answer still goes to the built-in engine.' })),
    h('div', { className: 'btn-row' }, confirm, cancel))
  sheet.setAttribute('aria-label', title)
  sheet.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    asked = null
    ctx.repaint()
  })
  queueMicrotask(() => { cancel.focus({ preventScroll: true }) })
  return sheet
}
