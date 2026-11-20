// The Standards list: one table with a row for each code, over it the PATH strip of the code it reads, "How it decides", and a card for
// each group of codes. A field filters the table, a press on a column's head sorts it, and a group card filters it to that group. The
// switch of a row is the one every list has (`setState`); a group's "Turn all on" sends it for each code of the group that is off. What
// the person asked of the table is kept while the page is on show (`StandardsQuery`), so a draw for a change main announced keeps it.
import { h, replaceChildren } from '../../shared/dom.js'
import { redrawKeepingFocus } from '../../shared/keep-focus.js'
import { arrowDownIcon, arrowUpIcon, icon, searchGlassIcon } from '../../shared/icons.js'
import { serviceIcon } from '../../shared/service-icon.js'
import { path } from '../../shared/svg-primitives.js'
import { offersControls, refusalWords, showsRemove } from '../model.js'
import { infoPathOf } from '../package-model.js'
import { standardPath } from '../path-model.js'
import { pathFor } from '../router.js'
import { DEFAULT_QUERY, SORT_COLUMNS, ariaSortOf, decisionOf, groupSummaries, heldWords, isFiltered, pathTarget, shownFacts, sortedBy, sortedWords, standardFacts } from '../standards-model.js'
import type { GroupSummary, StandardFact, StandardGroup, StandardsQuery } from '../standards-model.js'
import type { PageContext, Reply, TypeView } from '../types.js'
import { command } from './command.js'
import { pathStrip } from './path-strip.js'
import { removeCell } from './row.js'

const WORDS = {
  how: 'How it decides',
  groups: 'Groups of standards',
  filter: 'Filter standards',
  clear: 'Clear filters',
  turnAll: 'Turn all on',
  table: 'Standards, one row per code',
  none: 'No standard matches the filter.',
  nothing: 'Nothing here yet',
  foot: 'Turning a standard off stops sites asking for it. Nothing else changes: the integrations that answer it stay installed.',
  switchHead: 'Switch'
}

/** The glyph of a column that is not the one sorted: two chevrons, up and down. */
const bothIcon = (): SVGSVGElement => icon((el) => { el.append(path('M8 9l4-4 4 4', '2'), path('M8 15l4 4 4-4', '2')) })

const focusKey = (part: string): string => `std:${part}`

function sortHead (column: { readonly key: (typeof SORT_COLUMNS)[number]['key'], readonly label: string }, query: StandardsQuery, sort: () => void): HTMLElement {
  const order = ariaSortOf(query, column.key)
  const button = h('button', { className: 'std-sh', type: 'button', onclick: sort }, column.label, order === 'ascending' ? arrowUpIcon() : order === 'descending' ? arrowDownIcon() : bothIcon())
  button.dataset['focus'] = focusKey(`sort:${column.key}`)
  const head = h('div', { className: `std-td std-hd std-c-${column.key}` }, button)
  head.setAttribute('role', 'columnheader')
  head.setAttribute('aria-sort', order)
  return head
}

function groupCard (summary: GroupSummary, selected: boolean, show: () => void, turnAll: () => void): HTMLElement {
  const name = h('button', { className: 'std-gb', type: 'button', onclick: show }, h('b', { textContent: summary.name }), h('small', { textContent: summary.words }))
  name.setAttribute('aria-pressed', String(selected))
  name.setAttribute('aria-label', `Show only ${summary.name}, ${summary.words}`)
  name.dataset['focus'] = focusKey(`group:${summary.name}`)
  const fill = h('i')
  fill.style.setProperty('width', `${String(summary.percent)}%`)
  const bar = h('span', { className: 'std-gbar' }, fill)
  bar.setAttribute('aria-hidden', 'true')
  const nothingToDo = summary.turnable.length === 0
  // The button that is about to turn disabled gives the keyboard to the group's name first: a disabled control cannot hold it, and the redraw gives it back to the one it was on.
  const all = h('button', { className: 'std-ga', type: 'button', disabled: nothingToDo, textContent: WORDS.turnAll, onclick: () => { if (!nothingToDo) { name.focus({ preventScroll: true }); turnAll() } } })
  all.setAttribute('aria-label', `${WORDS.turnAll} in ${summary.name}`)
  all.dataset['focus'] = focusKey(`all:${summary.name}`)
  return h('div', { className: selected ? 'std-gc sel' : 'std-gc' }, name, bar, all)
}

/** The switch of a row, the one every list has: it sends `setState` for the row, and the page reads the registry again. */
function codeSwitch (fact: StandardFact, ctx: PageContext): HTMLElement {
  const input = h('input', {
    type: 'checkbox',
    checked: fact.on,
    onchange: () => {
      const on = input.checked
      command(ctx, 'setState', { id: fact.row.id, key: fact.row.key, state: on ? 'on' : 'off' }, (reply) => { if (reply.ok) ctx.announce(`${fact.code} is now ${on ? 'on' : 'off'}`) })
    }
  })
  input.setAttribute('aria-label', `${fact.code} is ${fact.on ? 'on' : 'off'}`)
  input.dataset['focus'] = focusKey(`${fact.row.id}:switch`)
  return h('label', { className: 'switch' }, input, h('span', { className: 'track' }))
}

/** What a row has in its last column: the switch, or, for a standard Orivon turned off, the Remove an installed one keeps. */
function controlOf (fact: StandardFact, ctx: PageContext): HTMLElement | null {
  if (offersControls(fact.row)) return codeSwitch(fact, ctx)
  return showsRemove(fact.row, ctx.isPrivate) ? removeCell(fact.row, ctx, focusKey(fact.row.id)) : null
}

function cell (className: string, ...children: Array<HTMLElement | string | null>): HTMLElement {
  const element = h('div', { className: `std-td ${className}` }, ...children)
  element.setAttribute('role', 'cell')
  return element
}

function rowView (fact: StandardFact, previous: StandardFact | undefined, ctx: PageContext): HTMLElement {
  const { row } = fact
  const href = pathFor({ view: 'entry', id: row.id })
  const code = h('a', {
    className: 'std-cd mono',
    href,
    textContent: fact.code,
    onclick: (event: MouseEvent) => { event.preventDefault(); ctx.navigate(href) }
  })
  code.dataset['focus'] = focusKey(`${row.id}:name`)
  const pack = fact.package === null ? null : h('a', {
    className: 'std-pk',
    href: infoPathOf(fact.package.name),
    textContent: fact.package.title,
    onclick: (event: MouseEvent) => { event.preventDefault(); ctx.navigate(infoPathOf((fact.package as NonNullable<StandardFact['package']>).name)) }
  })
  if (pack !== null) pack.dataset['focus'] = focusKey(`${row.id}:package`)
  const status = h('span', { className: fact.on ? 'std-hl' : 'std-hl dim', title: row.turnedOff === undefined ? '' : `Turned off by Orivon: ${row.turnedOff}` }, h('i'), fact.status)
  const classes = ['std-tr', 'std-row', ...fact.on ? [] : ['off'], ...previous?.group === fact.group ? ['cont'] : []]
  const element = h('div', { className: classes.join(' ') },
    cell('std-c-group std-dim', fact.group),
    cell('std-c-code', serviceIcon(row.icon, fact.code, 'std-mk', 'span', row.iconUrl), code),
    cell('std-c-meaning', fact.meaning),
    cell('std-c-package', pack),
    cell('std-c-origin std-dim', fact.origin),
    cell('std-c-status', status),
    cell('std-c-switch', controlOf(fact, ctx)),
    fact.held === null ? null : cell('std-c-held', heldWords(fact.held)))
  element.setAttribute('role', 'row')
  return element
}

/** Sends `setState` on for each code of the group that is off, one after another, then reads the registry once. */
async function turnAllOn (summary: GroupSummary, ctx: PageContext): Promise<void> {
  let refused: Reply | undefined
  for (const fact of summary.turnable) {
    const reply = await ctx.request<Reply | undefined>('setState', { id: fact.row.id, key: fact.row.key, state: 'on' }) ?? { ok: false as const, reason: 'invalid-request' }
    if (!reply.ok) { refused = reply; break }
  }
  ctx.say(refused === undefined || refused.ok ? null : refusalWords(refused.reason, refused.detail))
  ctx.refresh()
  if (refused === undefined) ctx.announce(`Every standard in ${summary.name} is on`)
}

export function standardsView (): TypeView {
  let query: StandardsQuery = DEFAULT_QUERY

  return {
    render: (root, _info, ctx) => {
      const facts = standardFacts(ctx.snapshot, ctx.packages.cards)
      if (facts.length === 0) {
        replaceChildren(root, h('div', { className: 'empty-state compact' }, h('strong', { textContent: WORDS.nothing })))
        void ctx.packages.refresh().then((changed) => { if (changed) ctx.repaint() })
        return
      }
      const summaries = groupSummaries(facts)
      const decision = decisionOf(facts)

      const strip = h('div', { className: 'std-path' })
      const groups = h('div', { className: 'std-gp', role: 'group' })
      groups.setAttribute('aria-label', WORDS.groups)
      const count = h('span', { className: 'std-n', role: 'status' })
      count.setAttribute('aria-live', 'polite')
      const clear = h('span', { className: 'std-clear' })
      const hint = h('p', { className: 'std-hint' })
      const head = h('div', { className: 'std-tr std-th' })
      head.setAttribute('role', 'row')
      const body = h('div', { className: 'std-rows' })
      body.setAttribute('role', 'rowgroup')

      const field = h('input', { className: 'std-input', type: 'search', placeholder: WORDS.filter, autocomplete: 'off', spellcheck: false, value: query.text })
      field.setAttribute('aria-label', WORDS.filter)
      field.dataset['focus'] = focusKey('filter')

      function paint (): void {
        const shown = shownFacts(facts, query)
        const target = pathTarget(facts, shown, query)
        replaceChildren(strip, target === undefined ? null : pathStrip(standardPath(target.code, target.on)))
        replaceChildren(groups, ...summaries.map((summary) => groupCard(summary, query.group === summary.name, () => {
          const next: StandardGroup | null = query.group === summary.name ? null : summary.name
          query = { ...query, group: next }
          ctx.announce(next === null ? 'Showing every group' : `Showing ${next}`)
          update()
        }, () => { void turnAllOn(summary, ctx) })))
        replaceChildren(count, h('span', null, 'Showing ', h('b', { textContent: String(shown.length) }), ` of ${String(facts.length)}`))
        replaceChildren(clear, isFiltered(query) ? clearButton() : null)
        hint.textContent = `${sortedWords(query)}. A group name filters the table.`
        replaceChildren(head, ...SORT_COLUMNS.map((column) => sortHead(column, query, () => {
          query = sortedBy(query, column.key)
          ctx.announce(sortedWords(query))
          update()
        })), switchHead())
        replaceChildren(body, ...shown.length === 0 ? [emptyRow()] : shown.map((fact, at) => rowView(fact, shown[at - 1], ctx)))
      }

      /** A press that changes the table draws its parts again, and the keyboard stays on the control it was on. */
      function update (): void { redrawKeepingFocus(root, paint) }

      function clearButton (): HTMLElement {
        const button = h('button', { className: 'std-fc', type: 'button', textContent: WORDS.clear, onclick: () => {
          query = { ...query, text: '', group: null }
          field.value = ''
          ctx.announce('Filters cleared')
          paint()
          field.focus()
        } })
        button.dataset['focus'] = focusKey('clear')
        return button
      }

      field.addEventListener('input', () => { query = { ...query, text: field.value }; paint() })

      const level = h('i')
      level.style.setProperty('width', `${String(decision.percent)}%`)
      const meter = h('span', { className: 'std-meter' }, level)
      meter.setAttribute('aria-hidden', 'true')
      const how = h('div', { className: 'std-how', role: 'group' },
        h('span', { className: 'std-hk cond', textContent: WORDS.how }),
        h('span', { className: 'std-big', textContent: decision.words }),
        meter,
        h('span', { className: 'std-hn', textContent: decision.off }))
      how.setAttribute('aria-label', WORDS.how)

      const table = h('div', { className: 'std-table' }, head, body)
      table.setAttribute('role', 'table')
      table.setAttribute('aria-label', WORDS.table)
      const scroller = h('div', { className: 'std-tw', tabIndex: 0 }, table)
      scroller.setAttribute('role', 'region')
      scroller.setAttribute('aria-label', WORDS.table)

      replaceChildren(root, h('section', { className: 'std' },
        strip,
        how,
        groups,
        h('div', { className: 'std-tool' }, h('label', { className: 'std-fbox' }, searchGlassIcon(), field), count, clear, hint),
        scroller,
        h('p', { className: 'std-foot', textContent: WORDS.foot })))
      paint()
      // The packages are read while the list is on show: the Package column fills in when they arrive.
      void ctx.packages.refresh().then((changed) => { if (changed) ctx.repaint() })
    },
    leave: () => { query = DEFAULT_QUERY },
    // A standard wears no mark, so a verdict that lands has nothing to draw on this list.
    remark: () => true
  }
}

function switchHead (): HTMLElement {
  const head = h('div', { className: 'std-td std-hd std-c-switch', textContent: WORDS.switchHead })
  head.setAttribute('role', 'columnheader')
  return head
}

function emptyRow (): HTMLElement {
  const text = h('div', { textContent: WORDS.none })
  text.setAttribute('role', 'cell')
  const row = h('div', { className: 'std-empty' }, text)
  row.setAttribute('role', 'row')
  return row
}
