// One row of a group, a raised card: its grip and place when the group is ordered, the mark of the integration, who it is (its name
// as a link, with the Web3 mark the providers gave it) and who offered it, how it is doing, and the control the group's kind asks for
// (a switch, the Default badge or Make default), then a menu. Every control carries a `data-focus` key, so the keyboard comes back to
// it when the page redraws.
import { h } from '../../shared/dom.js'
import { gripIcon, moreIcon } from '../../shared/icons.js'
import { markChips } from '../../shared/integration-mark-view.js'
import { serviceIcon } from '../../shared/service-icon.js'
import { openRowMenu } from '../../shared/row-menu.js'
import type { MenuItem } from '../../shared/row-menu.js'
import { BLOCK_LIST_TITLE, ENGINE_TAG_WORDS, FORGET_FOUND_WORDS, TRY_AGAIN_WORDS, foundLabel, foundWords, followsWords, forgetFoundWords, healthWords, offersControls, offersMakeDefault, pendingEngineWords, pendingResolverWords, placeKey, rowKey, showsRemove, tryAgainWords, turnedOffWords } from '../model.js'
import { pathFor } from '../router.js'
import { notAnsweringLines, usesSegments, usesWords } from '../uses-words.js'
import { CAME_WITH_BROWSER_WORDS, REMOVE_KEYS_WORDS, VERIFIED_WORDS } from '../wallet-words.js'
import type { FoundCarrier, IntegrationGroup, IntegrationRow, PageContext, RowParts } from '../types.js'
import { command } from './command.js'
import { moveRow } from './engine-sheet.js'
import { arm, isArmed, press } from './two-press.js'

export const DOT_BY_STATUS = { working: 'ok', starting: 'idle', 'needs-setup': 'warn', 'needs-ok': 'warn', failing: 'danger', off: 'idle' } as const

/** What the row uses, the same line under every type's rows: the note and a type's own words stand beside it, never in its place. */
function usesCells (row: IntegrationRow): Array<HTMLElement | null> {
  const uses = row.uses ?? []
  if (uses.length === 0) return []
  const line = h('span', { className: 'row-uses', title: usesWords(uses) },
    ...usesSegments(uses).map((segment) => segment.warn === true ? h('span', { className: 'uses-warn', textContent: segment.text }) : segment.text))
  return [line, ...notAnsweringLines(uses).map((words) => h('span', { className: 'row-uses-warn', textContent: words, title: words }))]
}

/** The name of a row: a link to the row's page, or plain text for the engine row, which has no page. */
function nameLink (row: IntegrationRow, ctx: PageContext, place: string): HTMLElement {
  if (row.engine === true || row.pending !== undefined) return h('span', { className: 'row-name', textContent: row.name })
  const href = pathFor({ view: 'entry', id: row.id })
  const link = h('a', {
    className: 'row-name',
    href,
    textContent: row.name,
    onclick: (event: MouseEvent) => { event.preventDefault(); ctx.navigate(href) }
  })
  link.dataset['focus'] = `${place}:name`
  return link
}

function nameCell (row: IntegrationRow, ctx: PageContext, parts: RowParts, place: string): HTMLElement {
  const origin = row.engine === true ? ENGINE_TAG_WORDS : row.builtIn ? 'Built in' : (row.site ?? '')
  const words = parts.words?.(row)
  return h('div', { className: 'row-main' },
    h('div', { className: 'row-nameline' }, nameLink(row, ctx, place), markCell(row)),
    // A type that words its rows says its words ahead of the origin, on the one line.
    h('span', { className: row.engine === true ? 'row-origin built-in engine-tag' : row.builtIn ? 'row-origin built-in' : 'row-origin', textContent: words === undefined ? origin : [words, origin].filter((part) => part !== '').join(' · ') }),
    parts.words !== undefined || row.note === undefined ? null : h('span', { className: 'row-note muted', textContent: `· ${row.note}` }),
    row.found === undefined ? null : h('span', { className: 'row-found', textContent: foundWords(row.found.carrier, row.state) }),
    row.followsRow === undefined ? null : h('span', { className: 'row-found row-follows', textContent: followsWords(row.followsRow) }),
    row.pending === undefined ? null : h('span', { className: 'row-found row-pending', textContent: row.pending.kind === 'resolver' ? pendingResolverWords(row.pending, row.key) : pendingEngineWords(row.pending, row.key) }),
    ...usesCells(row),
    row.verified === true ? h('span', { className: 'row-verified', textContent: VERIFIED_WORDS }) : row.cameWithBrowser === true ? h('span', { className: 'row-carried', textContent: CAME_WITH_BROWSER_WORDS }) : null,
    blockListCell(row, ctx, place))
}

/** What the Web3 Score providers say of the integration, on the line of its name; a card of the Health view draws it after the name. */
export function markCell (row: IntegrationRow): HTMLElement | null {
  const chips = markChips(row.mark)
  return chips.length === 0 ? null : h('span', { className: 'row-marks' }, ...chips)
}

/** Draws `row`'s mark on the `li` made for it before, so the row keeps its element while a verdict lands. */
export function remark (item: HTMLElement, row: IntegrationRow): void {
  const next = markCell(row)
  const slot = item.querySelector<HTMLElement>('.row-marks')
  if (slot !== null) {
    if (next !== null) slot.before(next)
    slot.remove()
    return
  }
  if (next !== null) item.querySelector<HTMLElement>('.row-nameline')?.append(next)
}

/** The characters a status column holds in two lines; a longer reason takes a line of its own under the name (`.row-health.long`). */
const COLUMN_WORDS = 60

function healthCell (row: IntegrationRow): HTMLElement {
  const words = row.turnedOff === undefined ? healthWords(row.health) : turnedOffWords(row.turnedOff)
  const dot = row.turnedOff === undefined ? DOT_BY_STATUS[row.health.status] : 'idle'
  const cell = h('span', { className: words.length > COLUMN_WORDS ? 'row-health long' : 'row-health' }, h('span', { className: `dot ${dot}` }), h('span', { textContent: words }))
  if (row.turnedOff !== undefined) cell.title = words
  if (row.state === 'ask') cell.append(h('span', { className: 'muted', textContent: ' · Asks first' }))
  return cell
}

/** `locked` says why the switch cannot be turned off now; the switch is then drawn on and disabled, with those words as its title. */
export function switchCell (row: IntegrationRow, ctx: PageContext, place: string = rowKey(row), locked?: string): HTMLElement {
  const input = h('input', {
    type: 'checkbox',
    checked: row.state !== 'off',
    disabled: locked !== undefined,
    onchange: () => { command(ctx, 'setState', { id: row.id, key: row.key, state: input.checked ? 'on' : 'off' }) }
  })
  if (locked !== undefined) input.title = locked
  input.setAttribute('aria-label', `${row.name} is ${row.state === 'off' ? 'off' : 'on'}`)
  input.dataset['focus'] = `${place}:switch`
  return h('label', { className: 'switch' }, input, h('span', { className: 'track' }))
}

/** The switch of a found domain: it sets the record's state, which the registry knows nothing of. */
function foundSwitch (row: IntegrationRow, ctx: PageContext, place: string): HTMLElement {
  const input = h('input', {
    type: 'checkbox',
    checked: row.state !== 'off',
    onchange: () => { command(ctx, 'setFoundState', { domain: row.key, state: input.checked ? 'on' : 'off' }) }
  })
  input.setAttribute('aria-label', `${foundLabel(row)} is ${row.state === 'off' ? 'off' : 'on'}`)
  input.dataset['focus'] = `${place}:switch`
  return h('label', { className: 'switch' }, input, h('span', { className: 'track' }))
}

/** Forget, in the place Remove takes on a row that has one: the domain is found again when a name under it next opens through its carrier, so there is nothing to confirm. */
function forgetCell (row: IntegrationRow, carrier: FoundCarrier, ctx: PageContext, place: string): HTMLElement {
  const button = h('button', {
    className: 'btn danger small',
    type: 'button',
    textContent: FORGET_FOUND_WORDS,
    title: forgetFoundWords(row, carrier),
    onclick: () => { command(ctx, 'forgetFound', { domain: row.key }) }
  })
  button.setAttribute('aria-label', forgetFoundWords(row, carrier))
  button.dataset['focus'] = `${place}:forget`
  return button
}

/** A Web3 Score provider's "Use its block list", under its name, with what the browser holds of the list. Only a row that is on, since a provider that is not asked gives no list. */
function blockListCell (row: IntegrationRow, ctx: PageContext, place: string): HTMLElement | null {
  const list = row.blockList
  if (list === undefined || row.state !== 'on') return null
  const input = h('input', {
    type: 'checkbox',
    checked: list.on,
    onchange: () => { command(ctx, 'setScoreFilter', { id: row.id, on: input.checked }) }
  })
  input.setAttribute('aria-label', `${BLOCK_LIST_TITLE}: ${row.name}, ${list.on ? 'on' : 'off'}`)
  input.dataset['focus'] = `${place}:filter`
  return h('label', { className: 'check row-filter' }, input,
    h('span', { textContent: BLOCK_LIST_TITLE }),
    list.note === undefined ? null : h('span', { className: 'muted', textContent: `· ${list.note}` }))
}

export const defaultBadge = (): HTMLElement => h('span', { className: 'badge ok default-badge', textContent: 'Default' })

/** The active row of an exclusive group reads Default; the others offer Make default. */
function activeCell (row: IntegrationRow, ctx: PageContext, place: string): HTMLElement | null {
  if (row.state === 'on') return defaultBadge()
  return offersMakeDefault(row, ctx.isPrivate) ? defaultButton(row, ctx, place) : null
}

export function defaultButton (row: IntegrationRow, ctx: PageContext, place: string = rowKey(row)): HTMLElement {
  const button = h('button', {
    className: 'btn small',
    type: 'button',
    textContent: 'Make default',
    onclick: () => { command(ctx, 'makeDefault', { id: row.id, key: row.key }) }
  })
  button.setAttribute('aria-label', `Make ${row.name} the default`)
  button.dataset['focus'] = `${place}:default`
  return button
}

/** What Remove says once armed: for an Account that keeps keys on this computer, that its recovery phrases go with it. */
export const armedWords = (row: Pick<IntegrationRow, 'keepsKeys'>): string => row.keepsKeys === true ? REMOVE_KEYS_WORDS : 'Press again to remove'

export const confirmLabel = (row: Pick<IntegrationRow, 'name' | 'keepsKeys'>): string => row.keepsKeys === true ? `Confirm removing ${row.name}: its recovery phrases are deleted with it` : `Confirm removing ${row.name}`

/** The way out of a row Orivon turned off, on the row itself: Remove, then the second press. */
export function removeCell (row: IntegrationRow, ctx: PageContext, place: string): HTMLElement {
  const armed = isArmed(removeKey(row))
  const button = h('button', {
    className: armed ? 'btn danger small armed' : 'btn danger small',
    type: 'button',
    textContent: armed ? armedWords(row) : 'Remove',
    onclick: () => { press(removeKey(row), () => { command(ctx, 'remove', { id: row.id }) }) }
  })
  button.setAttribute('aria-label', armed ? confirmLabel(row) : `Remove ${row.name}`)
  button.dataset['focus'] = `${place}:remove`
  return button
}

/** Why the engine row of the group of every other name cannot be switched off: no resolver above it is on, and nothing else would answer. */
function engineLock (row: IntegrationRow, group: IntegrationGroup, rows: readonly IntegrationRow[]): string | undefined {
  if (row.engine !== true || group.key !== '*' || row.state === 'off') return undefined
  const above = rows.slice(0, rows.findIndex((each) => each.id === row.id))
  return above.some((each) => each.state !== 'off') ? undefined : 'Orivon stays on while no resolver above it is on.'
}

/** Try again, on the row of a name resolver not added: it runs the install a start runs, with every check, and the page follows the record it leaves. */
function tryAgainCell (row: IntegrationRow, ctx: PageContext, place: string): HTMLElement {
  const button = h('button', {
    className: 'btn small',
    type: 'button',
    textContent: TRY_AGAIN_WORDS,
    title: tryAgainWords(row),
    onclick: () => { command(ctx, 'tryResolverAgain', { origin: row.id.slice('pending-resolver:'.length) }) }
  })
  button.setAttribute('aria-label', tryAgainWords(row))
  button.dataset['focus'] = `${place}:try-again`
  return button
}

function controls (row: IntegrationRow, group: IntegrationGroup, rows: readonly IntegrationRow[], ctx: PageContext, parts: RowParts, place: string): HTMLElement {
  if (row.found !== undefined) return h('div', { className: 'row-control' }, foundSwitch(row, ctx, place))
  // The engine row of a closed namespace has no switch: its place above or below the resolver is the choice. A resolver not added has Try again, except in a private window, which adds nothing.
  if (row.pending !== undefined) return h('div', { className: 'row-control' }, row.pending.kind === 'resolver' && row.pending.canTryAgain ? tryAgainCell(row, ctx, place) : null)
  // A row Orivon turned off has no switch, Default or Make default: it cannot be turned on again.
  if (!offersControls(row)) return h('div', { className: 'row-control' }, showsRemove(row, ctx.isPrivate) ? removeCell(row, ctx, place) : null)
  // A row a package keeps in step with another row has no switch: the words under its name say which row decides.
  if (row.followsRow !== undefined) return h('div', { className: 'row-control' })
  if (parts.control !== undefined) return h('div', { className: 'row-control' }, ...parts.control(row, group, ctx, place))
  if (group.kind === 'exclusive') return h('div', { className: 'row-control' }, activeCell(row, ctx, place))
  return h('div', { className: 'row-control' },
    group.keepsDefault ? (row.isDefault ? defaultBadge() : defaultButton(row, ctx, place)) : null,
    switchCell(row, ctx, place, engineLock(row, group, rows)))
}

function menuItems (row: IntegrationRow, group: IntegrationGroup, rows: readonly IntegrationRow[], ctx: PageContext): MenuItem[] {
  const at = rows.findIndex((each) => each.id === row.id)
  // The engine row stands for the browser's own networking: it has no page of its own.
  const items: MenuItem[] = row.engine === true || row.pending !== undefined ? [] : [{ label: 'Details', run: () => { ctx.navigate(pathFor({ view: 'entry', id: row.id })) } }]
  const moves: MenuItem[] = []
  const place = (toIndex: number): void => { moveRow(ctx, group, rows, row, toIndex) }
  if (group.kind === 'ordered' && at > 0) moves.push({ label: 'Move to top', run: () => { place(0) } })
  if (group.kind === 'ordered' && at >= 0 && at < rows.length - 1) moves.push({ label: 'Move to bottom', run: () => { place(rows.length - 1) } })
  if (moves.length > 0) items.push({ label: '', run: () => {}, separator: true }, ...moves)
  // A built-in is turned off, never removed; a private window removes nothing; a row Orivon turned off has Remove on the row.
  if (!row.builtIn && !ctx.isPrivate && offersControls(row)) items.push({ label: '', run: () => {}, separator: true }, { label: 'Remove', danger: true, run: () => { arm(removeKey(row)) } })
  return items
}

export const removeKey = (row: Pick<IntegrationRow, 'id'>): string => `remove:${row.id}`

function menuCell (row: IntegrationRow, group: IntegrationGroup, rows: readonly IntegrationRow[], ctx: PageContext, place: string): HTMLElement {
  if (isArmed(removeKey(row)) && !showsRemove(row, ctx.isPrivate)) {
    const confirm = h('button', {
      className: 'btn danger small armed',
      type: 'button',
      textContent: armedWords(row),
      onclick: () => { press(removeKey(row), () => { command(ctx, 'remove', { id: row.id }) }) }
    })
    confirm.setAttribute('aria-label', confirmLabel(row))
    confirm.dataset['focus'] = `${place}:menu`
    return confirm
  }
  const button = h('button', { className: 'btn icon', type: 'button', onclick: () => {
    const box = button.getBoundingClientRect()
    openRowMenu(menuItems(row, group, rows, ctx), { x: box.right, y: box.bottom + 4, alignRight: true }, () => {
      document.querySelector<HTMLElement>(`[data-focus="${CSS.escape(`${place}:menu`)}"]`)?.focus({ preventScroll: true })
    }, `${row.name} actions`)
  } }, moreIcon())
  button.setAttribute('aria-label', `More for ${row.name}`)
  button.setAttribute('aria-haspopup', 'menu')
  button.dataset['focus'] = `${place}:menu`
  return button
}

function gripCell (row: IntegrationRow, group: IntegrationGroup, rows: readonly IntegrationRow[], place: string, served: boolean): HTMLElement | null {
  // A found domain has nothing to place: its row keeps the column, so its tile stands where the other groups' do.
  if (row.found !== undefined) return h('div', { className: 'row-lead' })
  if (group.kind !== 'ordered') return null
  // A closed namespace's rows are placed together, by the engine row's place: a window that may not place them draws no grip, keeping the column.
  if (row.pending !== undefined && !rows.some((each) => each.pending?.kind === 'engine' && each.pending.canPlace)) return h('div', { className: 'row-lead' })
  // A row listed here because it serves the key has its place under its own key: the column stays, with nothing to grab.
  if (served) return h('div', { className: 'row-lead' })
  const grip = h('button', { className: 'drag-grip', type: 'button', title: 'Drag, or press Alt+Up / Alt+Down' }, gripIcon())
  grip.setAttribute('aria-label', `Move ${row.name}, now ${String(rows.findIndex((each) => each.id === row.id) + 1)} of ${String(rows.length)}`)
  grip.dataset['focus'] = `${place}:grip`
  return h('div', { className: 'row-lead' }, grip, h('span', { className: 'row-pos', textContent: String(row.order + 1) }))
}

/**
 * A row's `li`. `rows` are the rows of its group in order; `parts` is what the type's own view changes. `served` is a row of
 * another key that serves this group: the one stored row again, with every control acting on it and none that places it.
 */
export function integrationRow (row: IntegrationRow, group: IntegrationGroup, rows: readonly IntegrationRow[], ctx: PageContext, parts: RowParts = {}, served = false): HTMLElement {
  const place = placeKey(row, group)
  const base = row.turnedOff !== undefined ? 'irow off turned-off' : row.state === 'off' ? 'irow off' : 'irow'
  const item = h('li', { className: served ? `${base} served-row` : base },
    gripCell(row, group, rows, place, served),
    serviceIcon(row.icon, row.name, 'row-tile', 'div', row.iconUrl),
    nameCell(row, ctx, parts, place),
    healthCell(row),
    controls(row, group, rows, ctx, parts, place),
    row.found === undefined ? menuCell(row, group, rows, ctx, place) : ctx.isPrivate ? null : forgetCell(row, row.found.carrier, ctx, place))
  item.dataset['rowKey'] = place
  return item
}
