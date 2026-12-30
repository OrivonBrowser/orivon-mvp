// The generic list of a type: the rows of each group under the heading of their key, in the person's order, each group with the
// PATH strip of what a request does there (`path-model.ts`). The type's own heading is the frame over every view (`views/type-frame.ts`).
// An ordered group's rows are moved by their grip or by Alt+Up / Alt+Down; a group that can go back to what the browser ships says so
// under its rows. A row stored under another key that serves the group's code is listed after the group's own rows, as the same row,
// and stays there drawn as off when its switch turns it off (`keepServed`). Another view for a type replaces this one (`TYPE_VIEWS`); one that
// keeps the rows and controls but lays the groups out its own way gives `typeList` a `GroupLayout` (the Nodes page: its codes and the chosen one).
import { h, replaceChildren } from '../../shared/dom.js'
import { installListDrag } from '../../shared/drag-list.js'
import { dropIndex, groupKeyOf, groupsOf, movedWords, nudgedIndex, placeKey, rowSignature, rowsOf, runsOf, servedRowsOf } from '../model.js'
import { pathOfGroup } from '../path-model.js'
import type { Place } from '../router.js'
import type { IntegrationGroup, IntegrationRow, PageContext, RowParts, Snapshot, TypeInfo, TypeView } from '../types.js'
import { command } from './command.js'
import { endEngineAsk, engineSheet, moveRow } from './engine-sheet.js'
import { pathStrip } from './path-strip.js'
import { integrationRow, remark, removeKey } from './row.js'
import { isArmed, press } from './two-press.js'

/** The drags installed by the last draw; a draw ends them before it replaces their rows. */
let drags: Array<() => void> = []

/**
 * The element each row of the last draw has, by the place it is drawn at, with what it was made from (`rowSignature`) and the mark it
 * wears. A row made by a type's own parts has no signature: it is never taken into the next draw, but its mark is still drawn on it.
 */
interface KeptRow { readonly signature: string | null, readonly mark: string, readonly element: HTMLElement }
let kept = new Map<string, KeptRow>()
/** What the draw in progress may keep: the last draw's rows when this draw is for a change main announced, none otherwise. */
let keepable = new Map<string, KeptRow>()
/** The groups (`groupKeyOf`) whose rows the last draw made, when a layout drew some and only listed the rest; null when it drew every group's. */
let drawnGroups: Set<string> | null = null

function endDrags (): void {
  for (const end of drags) end()
  drags = []
}

/**
 * The element of `row`: the one the last draw made when this draw is for a change main announced and nothing the row shows
 * but its mark changed, else a new one. A row with parts of its own is made again every time, for those read more than the row.
 */
function rowElement (row: IntegrationRow, group: IntegrationGroup, rows: readonly IntegrationRow[], ctx: PageContext, parts: RowParts, served = false): HTMLElement {
  const place = placeKey(row, group)
  const mark = JSON.stringify(row.mark) ?? ''
  if (parts.words !== undefined || parts.control !== undefined) {
    const own = integrationRow(row, group, rows, ctx, parts, served)
    kept.set(place, { signature: null, mark, element: own })
    return own
  }
  const signature = rowSignature(row, group, rows, served, ctx.isPrivate, isArmed(removeKey(row)))
  const before = keepable.get(place)
  const element = before?.signature === signature ? before.element : integrationRow(row, group, rows, ctx, parts, served)
  if (before?.signature === signature && before.mark !== mark) remark(element, row)
  kept.set(place, { signature, mark, element })
  return element
}

/**
 * Draws the marks `snapshot` gives on the row elements of the last draw, where they stand. False when a row it lists has no element
 * there, which the page answers by drawing the list again.
 */
function remarkKept (snapshot: Snapshot, info: TypeInfo): boolean {
  for (const group of groupsOf(snapshot, info.type)) {
    if (drawnGroups?.has(groupKeyOf(group)) === false) continue
    for (const row of [...rowsOf(snapshot, group), ...servedRowsOf(snapshot, group)]) {
      const place = placeKey(row, group)
      const held = kept.get(place)
      if (held === undefined) return false
      const mark = JSON.stringify(row.mark) ?? ''
      if (held.mark === mark) continue
      remark(held.element, row)
      kept.set(place, { ...held, mark })
    }
  }
  return true
}

const backKey = (group: IntegrationGroup): string => `back:${group.type}\n${group.key}`

function backButton (group: IntegrationGroup, ctx: PageContext): HTMLElement {
  const armed = isArmed(backKey(group))
  const asks = group.backWords === 'Ask each time'
  const button = h('button', {
    className: armed ? 'link-btn back-to armed' : 'link-btn back-to',
    type: 'button',
    textContent: armed ? (asks ? 'Press again to ask each time' : 'Press again to go back to the built-in') : group.backWords,
    onclick: () => { press(backKey(group), () => { command(ctx, 'backToBuiltIn', { kind: group.type, key: group.key }) }) }
  })
  button.dataset['focus'] = `${backKey(group)}:button`
  return button
}

function emptyKey (group: IntegrationGroup, ctx: PageContext): HTMLElement {
  const find = ctx.canFindOne
    ? h('button', {
      className: 'btn small',
      type: 'button',
      textContent: 'Find one',
      onclick: () => { command(ctx, 'findOne', { code: group.key }) }
    })
    : null
  find?.setAttribute('aria-label', `Find one for ${group.key}`)
  if (find !== null) find.dataset['focus'] = `find:${group.key}`
  return h('div', { className: 'empty-key' }, h('span', { textContent: 'Nobody provides this yet' }), find)
}

/** Makes an ordered group's rows draggable by their grip and movable from the keyboard. */
function makeMovable (list: HTMLElement, rows: readonly IntegrationRow[], group: IntegrationGroup, ctx: PageContext): void {
  const byKey = new Map(rows.map((row) => [`${row.id}\n${row.key}`, row]))
  // One move at a time: the registry answers and the page draws again, which replaces this list and its closure.
  let busy = false
  const rowAt = (element: HTMLElement): IntegrationRow | undefined => byKey.get(element.closest<HTMLElement>('.irow')?.dataset['rowKey'] ?? '')
  const moveTo = (row: IntegrationRow, toIndex: number): void => {
    if (busy) return
    busy = true
    moveRow(ctx, group, rows, row, toIndex, (reply) => {
      if (reply.ok) ctx.announce(movedWords(row.name, toIndex, rows.length))
    })
  }
  list.addEventListener('keydown', (event) => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    const target = event.target as HTMLElement
    if (target.closest('.drag-grip') === null) return
    const row = rowAt(target)
    if (row === undefined) return
    event.preventDefault()
    const up = event.key === 'ArrowUp'
    const to = nudgedIndex(rows, row.id, up ? -1 : 1)
    if (to !== null) moveTo(row, to)
    else ctx.announce(`${row.name} is already ${up ? 'first' : 'last'}`)
  })
  let release: (() => void) | null = null
  drags.push(installListDrag({
    pane: list,
    // The drop line is a child of the list too, so the rows are asked for by their class.
    rows: () => [...list.querySelectorAll<HTMLElement>(':scope > .irow:not(.served-row)')],
    idOf: (element) => element.dataset['rowKey'] ?? '',
    handle: '.drag-grip',
    enabled: () => true,
    grab: (id) => [id],
    badge: false,
    // From the press, not the first move: a draw between the two would drop the press with the old list.
    onGrab: () => { release ??= ctx.holdRedraws() },
    onLetGo: () => { release?.(); release = null },
    drop: ([id], target) => {
      const row = id === undefined ? undefined : byKey.get(id)
      if (row === undefined || target.kind !== 'between') return
      moveTo(row, dropIndex(rows, row.id, target.index))
    }
  }))
}

/** What a group is made of besides its heading: its rows (the key nobody provides, for none), the sheet a move above the engine waits on, and the way back to the built-in. */
export interface GroupParts {
  readonly rows: HTMLElement
  readonly foot: ReadonlyArray<HTMLElement | null>
}

/** The rows of `group` and what stands under them, with the controls of its kind: a grip to move a row of an ordered group, and the keyboard for it. */
function groupParts (group: IntegrationGroup, ctx: PageContext, parts: RowParts): GroupParts {
  const rows = rowsOf(ctx.snapshot, group)
  const served = servedRowsOf(ctx.snapshot, group)
  const list = h('ul', { className: 'rows cards', role: 'list' },
    ...rows.map((row) => rowElement(row, group, rows, ctx, parts)),
    ...served.map((row) => rowElement(row, group, rows, ctx, parts, true)))
  list.setAttribute('aria-label', group.heading ?? 'Integrations')
  if (parts.controlWidth !== undefined) list.style.setProperty('--control-width', `${parts.controlWidth}px`)
  if (group.kind === 'ordered' && rows.length > 1) makeMovable(list, rows, group, ctx)
  return {
    rows: rows.length === 0 && served.length === 0 ? emptyKey(group, ctx) : list,
    foot: [engineSheet(group, ctx), group.canGoBack ? h('div', { className: 'group-foot' }, backButton(group, ctx)) : null]
  }
}

/** `kind` is the heading of the kind of node the group opens, when it is the first of its kind: it stands over the group's own heading, as close to it as that is to its rows. */
const groupSection = (group: IntegrationGroup, ctx: PageContext, parts: RowParts, kind: string | null = null): HTMLElement => sectionOf(group, groupParts(group, ctx, parts), ctx, kind)

/** The section of `group` from its parts: its heading, its note, its PATH strip and its rows. For a layout that draws a group as the generic list does. */
export function sectionOf (group: IntegrationGroup, { rows, foot }: GroupParts, ctx: PageContext, kind: string | null = null): HTMLElement {
  const path = pathOfGroup(ctx.snapshot, group)
  return h('section', { className: 'group' },
    kind === null ? null : h('h3', { className: 'group-head', textContent: kind }),
    group.heading === null ? null : h('h3', { className: 'group-head', textContent: group.heading }),
    group.note === undefined ? null : h('p', { className: 'group-note', textContent: group.note }),
    path === null ? null : pathStrip(path),
    rows,
    ...foot)
}

/**
 * A way to lay the groups of a type out other than one under another. It draws the page's body, makes the parts of the groups it shows
 * with `partsOf` (their rows keep every control and the redraw rules of the generic list), and says which groups those were.
 */
export interface GroupLayout {
  readonly body: (groups: readonly IntegrationGroup[], ctx: PageContext, place: Place, partsOf: (group: IntegrationGroup) => GroupParts) => { readonly element: HTMLElement, readonly drawn: readonly IntegrationGroup[] }
}

/** The list of a type, its rows changed as `parts` say; the generic list changes none, and a `layout` places the groups itself. */
export function typeList (parts: RowParts = {}, layout?: GroupLayout): TypeView {
  return {
    render: (root: HTMLElement, info: TypeInfo, ctx: PageContext, place: Place) => {
      endDrags()
      keepable = ctx.keepRows ? kept : new Map()
      kept = new Map()
      const groups = groupsOf(ctx.snapshot, info.type)
      const lead = parts.lead?.(ctx) ?? null
      if (layout !== undefined && groups.length > 0) {
        const { element, drawn } = layout.body(groups, ctx, place, (group) => groupParts(group, ctx, parts))
        drawnGroups = new Set(drawn.map(groupKeyOf))
        replaceChildren(root, lead, element)
        return
      }
      drawnGroups = null
      replaceChildren(root,
        lead,
        groups.length === 0
          ? (lead === null ? h('div', { className: 'empty-state compact' }, h('strong', { textContent: 'Nothing here yet' })) : null)
          : h('div', { className: 'groups' }, ...runsOf(groups).flatMap((run) => run.groups.map((group, at) => groupSection(group, ctx, parts, at === 0 ? run.heading : null)))))
    },
    leave: () => {
      endDrags()
      endEngineAsk()
      kept = new Map()
      drawnGroups = null
    },
    remark: remarkKept
  }
}

export const typeListView: TypeView = typeList()

/** Puts `element` first in a type's list: the controls of a page that stand above its groups. */
export function putFirst (root: HTMLElement, element: HTMLElement): void {
  root.insertBefore(element, root.children[0] ?? null)
}
