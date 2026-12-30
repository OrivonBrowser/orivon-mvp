// The switch of an integration's rows, or for rows of an exclusive group the one that is in use and the button that makes
// another so. A change is asked of every row the integration has; the page waits for the registry to say what it became.
import { h } from '../../../shared/dom.js'
import type { IntegrationGroup, IntegrationRow, PageContext } from '../../types.js'
import { followsWords, offersMakeDefault } from '../../model.js'
import { command } from '../command.js'

const groupOf = (row: IntegrationRow, ctx: PageContext): IntegrationGroup | undefined =>
  ctx.snapshot.groups.find((group) => group.type === row.type && group.key === row.key)

function switchFor (rows: readonly IntegrationRow[], ctx: PageContext): HTMLElement {
  const on = rows.some((row) => row.state !== 'off')
  const input = h('input', {
    type: 'checkbox',
    checked: on,
    onchange: () => {
      const state = input.checked ? 'on' : 'off'
      // A name resolver may serve well over a hundred endings, so its rows go in one request, saved once.
      if (rows.length > 1 && rows.every((row) => row.type === 'name-resolution')) command(ctx, 'setState', { id: rows[0]?.id, keys: rows.map((row) => row.key), state })
      else for (const row of rows) command(ctx, 'setState', { id: row.id, key: row.key, state })
    }
  })
  input.setAttribute('aria-label', `${rows[0]?.name ?? 'It'} is ${on ? 'on' : 'off'}`)
  input.dataset['focus'] = `${rows[0]?.id ?? ''}:state`
  return h('label', { className: 'switch entry-state' }, input, h('span', { className: 'track' }))
}

function defaultFor (row: IntegrationRow, many: boolean, ctx: PageContext): HTMLElement | null {
  if (row.state === 'on') return h('span', { className: 'badge ok default-badge', textContent: many ? `Default for ${row.key}` : 'Default' })
  if (!offersMakeDefault(row, ctx.isPrivate)) return null
  const button = h('button', {
    className: 'btn small',
    type: 'button',
    textContent: many ? `Make default for ${row.key}` : 'Make default',
    onclick: () => { command(ctx, 'makeDefault', { id: row.id, key: row.key }) }
  })
  button.dataset['focus'] = `${row.id}\n${row.key}:default`
  return button
}

/** The control of the rows, or null when Orivon turned the integration off and the person has none to turn. Rows a package keeps in step with another row have none: the words say which row decides. */
export function stateControl (allRows: readonly IntegrationRow[], ctx: PageContext): HTMLElement | null {
  const rows = allRows.filter((row) => row.followsRow === undefined)
  const first = rows[0]
  if (first === undefined) return allRows[0]?.followsRow === undefined ? null : h('span', { className: 'muted entry-follows', textContent: followsWords(allRows[0].followsRow) })
  const exclusive = groupOf(first, ctx)?.kind === 'exclusive'
  if (!exclusive) return switchFor(rows, ctx)
  return h('div', { className: 'entry-defaults' }, ...rows.map((row) => defaultFor(row, rows.length > 1, ctx)))
}
