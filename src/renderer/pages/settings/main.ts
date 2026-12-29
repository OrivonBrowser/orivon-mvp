// The Settings page: a list of sections down the side, one section's rows in
// the middle, and a search box that finds any row. Every address is a place in
// it (`orivon://settings/search`), so the address bar always says where the
// person is and a link goes straight to a section.
import { gearIcon, searchGlassIcon } from '../shared/icons.js'
import { h, replaceChildren } from '../shared/dom.js'
import { onArmEnded } from '../shared/armed.js'
import { holdWhilePressed } from '../shared/press-hold.js'
import { RedrawGate } from '../shared/redraw-gate.js'
import { BodyHost, pageTitle } from './body-host.js'
import type { Row, Section } from './model.js'
import { attentionDot, groupLabelFor, NAV_ICON } from './nav.js'
import { pathFor, placeFor, rowFromHash, sectionFor } from './router.js'
import { renderRow } from './rows.js'
import { helpOf, searchRows } from './search.js'
import { sectionsFor } from './sections/index.js'
import { mountSidebarResize } from './sidebar-resize.js'
import { SettingsState } from './state.js'

const state = new SettingsState()

const isShown = (row: Row): boolean => row.visible?.(state) ?? true

const nav = h('ul', { className: 'nav-list' })
const content = h('main', { className: 'content', tabIndex: -1 })
// The section the sidebar last scrolled to, so a redraw of the same section leaves the scroll alone.
let lastShownKey = ''
const search = h('input', { className: 'text search', type: 'search', placeholder: 'Search settings', autocomplete: 'off', spellcheck: false })
search.setAttribute('aria-label', 'Search settings')
const bodies = new BodyHost(content, {
  push: (path) => { history.pushState(null, '', path) },
  replace: (path) => { history.replaceState(null, '', path) }
}, () => { renderNav() }, (id, rest) => { state.showSection(id, rest) })

// Set once the state has loaded: some sections are built from what main reports.
let sections: readonly Section[] = []
let current: Section = { id: '', title: '', rows: [] }
let highlight: string | null = null
// The group heading to bring into view when the page next draws a section: the address asked for one (a moved section's old name).
let revealGroup: string | null = null

/** A section's rows, one `.card` per group when its rows carry one (a muted
 * heading above each card, reading the way the sidebar's own group labels
 * do), or one card for the whole section when none of its rows do. */
function renderRows (rows: readonly Row[]): HTMLElement[] {
  if (!rows.some((row) => row.group !== undefined)) return [h('div', { className: 'card' }, ...rows.map((row) => renderRow(row, state)))]
  const out: HTMLElement[] = []
  let group: string | undefined
  let inGroup: HTMLElement[] = []
  const flush = (): void => { if (inGroup.length > 0) out.push(h('div', { className: 'card' }, ...inGroup)) }
  for (const row of rows) {
    if (row.group !== group) {
      flush()
      inGroup = []
      group = row.group
      if (group !== undefined) out.push(h('h3', { className: 'group-label', textContent: group }))
    }
    inGroup.push(renderRow(row, state))
  }
  flush()
  return out
}

function renderSectionBody (section: Section): HTMLElement {
  return h('section', { className: 'section' },
    h('h2', { textContent: section.title }),
    section.intro === undefined ? null : h('p', { className: 'intro', textContent: section.intro }),
    ...renderRows(section.rows.filter(isShown)))
}

function renderSearchBody (query: string): HTMLElement {
  const hits = searchRows(sections, query, isShown, state)
  if (hits.length === 0) return h('p', { className: 'empty', textContent: `Nothing in Settings matches "${query}".` })
  return h('section', { className: 'section' },
    h('h2', { textContent: `${String(hits.length)} ${hits.length === 1 ? 'result' : 'results'}` }),
    h('div', { className: 'card' }, ...hits.map(({ section, row }) => h('button', {
      className: 'hit',
      type: 'button',
      onclick: () => { if (row.opens === undefined) go(section, row.id, row.rest); else void state.openPage(row.opens.page, row.opens.path) }
    },
    h('div', { className: 'hit-body' },
      h('span', { className: 'hit-label', textContent: row.label }),
      helpOf(row, state) === '' ? null : h('span', { className: 'hit-help', textContent: helpOf(row, state) })),
    h('span', { className: 'hit-section', textContent: section.title })))))
}

/** The sidebar list: a muted group heading before the first section of each
 * group, then the section itself, icon and label together in its `.nav-item`,
 * with the amber dot when something in the section needs the person, whichever section is open. */
function renderNav (): void {
  // The list is drawn again for every change of the page; the keyboard stays on the link it was on.
  const focused = document.activeElement instanceof HTMLElement && nav.contains(document.activeElement) ? document.activeElement.dataset['nav'] : undefined
  const searching = search.value.trim() !== ''
  const items: HTMLElement[] = []
  let previous: Section | undefined
  for (const section of sections) {
    const groupLabel = groupLabelFor(section, previous)
    if (groupLabel !== null) items.push(h('li', { className: 'nav-group', textContent: groupLabel }))
    const drawIcon = NAV_ICON[section.id]
    const attention = bodies.needsAttention(section)
    const link = h('a', {
      className: section.id === current.id && !searching ? 'nav-item current' : 'nav-item',
      href: pathFor(section),
      onclick: (event: MouseEvent) => { event.preventDefault(); go(section) }
    }, drawIcon === undefined ? null : drawIcon(), h('span', { className: 'nav-label', textContent: section.title }), attention ? attentionDot() : null)
    link.dataset['nav'] = section.id
    if (attention) link.setAttribute('aria-label', `${section.title}, something needs your attention`)
    items.push(h('li', null, link))
    previous = section
  }
  replaceChildren(nav, ...items)
  if (focused !== undefined) nav.querySelector<HTMLElement>(`[data-nav="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true })
  // A strip that scrolls sideways keeps the current section in view.
  if (current.id !== lastShownKey) {
    lastShownKey = current.id
    nav.querySelector('.nav-item.current')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }
}

function render (): void {
  const query = search.value.trim()
  // A choice, a switch or a slider that was just used keeps the keyboard, so the row is found again in the new page.
  const active = document.activeElement
  const focusedControl = active instanceof HTMLSelectElement
    ? 'select'
    : active instanceof HTMLInputElement && (active.type === 'checkbox' || active.type === 'range') ? `input[type=${active.type}]` : undefined
  const focusedChoice = focusedControl === undefined ? undefined : active?.closest('.row')?.id
  const wasSettled = active instanceof HTMLElement && active.dataset['settled'] === 'true'
  // A control that carries a key (the switches of the apps list, all in one row) is found again by it.
  const focusKey = active instanceof HTMLElement ? active.dataset['focusKey'] : undefined
  // A control that keeps its nodes across redraws (`data-keep-focus`) takes the keyboard back by reference.
  const kept = document.activeElement instanceof HTMLElement && document.activeElement.closest('[data-keep-focus]') !== null ? document.activeElement : null
  const title = pageTitle(current, query !== '')
  if (document.title !== title) document.title = title
  renderNav()
  // A section with a body keeps its own element: the redraw leaves it, and the keyboard in it, alone.
  if (query === '' && bodies.show(current)) {
    highlight = null
    return
  }
  replaceChildren(content, query === '' ? renderSectionBody(current) : renderSearchBody(query))
  const byKey = focusKey === undefined ? null : content.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focusKey)}"]`)
  // A keyed switch that is gone (an item switched off for good) leaves the keyboard nowhere, never on another card's switch.
  const refocused = focusKey !== undefined ? byKey : (focusedChoice !== undefined && focusedControl !== undefined ? document.getElementById(focusedChoice)?.querySelector<HTMLElement>(focusedControl) : null)
  if (refocused !== null && refocused !== undefined) {
    // The rebuilt control is as finished as the one it replaces; unsettled, it would hold every later redraw.
    if (wasSettled) refocused.dataset['settled'] = 'true'
    refocused.focus()
  }
  if (kept?.isConnected === true) kept.focus()
  if (highlight !== null) {
    const row = document.getElementById(`row-${highlight}`)
    row?.scrollIntoView({ block: 'center' })
    row?.classList.add('flash')
    highlight = null
  }
  if (revealGroup !== null) {
    const heading = [...content.querySelectorAll<HTMLElement>('.group-label')].find((each) => each.textContent === revealGroup)
    heading?.scrollIntoView({ block: 'start' })
    revealGroup = null
  }
}

/** Shows a section, optionally scrolled to and marking one of its rows, or at a place of its own when it has a body. */
function go (section: Section, rowId?: string, rest = ''): void {
  current = section
  search.value = ''
  const target = pathFor(section, rest)
  const here = section.body === undefined ? location.pathname : `${location.pathname}${location.search}${location.hash}`
  if (here !== target) history.pushState(null, '', target)
  bodies.arrive(section, rest)
  highlight = rowId ?? null
  render()
  if ((rowId === undefined && revealGroup === null) || section.body !== undefined) content.scrollTop = 0
}

/** An address ending `#<row id>` (Clear browsing data's shortcut) shows that row, marks it and gives it the keyboard. The hash is then dropped, so asking for the same row again is a new navigation. */
function showRowFromHash (): void {
  const id = rowFromHash(current, location.hash)
  if (id === null) return
  history.replaceState(null, '', location.pathname)
  const found = sections.flatMap((section) => section.rows.filter(isShown).map((row) => ({ section, row }))).find(({ row }) => row.id === id)
  if (found === undefined) return
  go(found.section, found.row.id)
  document.getElementById(`row-${id}`)?.querySelector<HTMLElement>('input, select, button')?.focus()
}

async function start (): Promise<void> {
  await state.load()
  sections = sectionsFor(state)
  for (const section of sections) section.watchAttention?.((needs) => { bodies.watch(section, needs) }, () => bodies.shows(section))
  state.onShowSection((id, rest) => {
    const asked = sectionFor(id, sections)
    if (asked === undefined) return
    revealGroup = asked.group
    go(asked.section, undefined, rest)
  })
  const first = placeFor(location.pathname, sections, location.search, location.hash)
  current = first.section
  revealGroup = first.group
  bodies.arrive(first.section, first.rest)
  search.addEventListener('input', render)
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && search.value !== '') {
      search.value = ''
      render()
    }
  })
  window.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement
    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && target.closest('input, select, textarea') === null) {
      event.preventDefault()
      search.focus()
    }
  })
  window.addEventListener('popstate', () => {
    const back = placeFor(location.pathname, sections, location.search, location.hash)
    current = back.section
    revealGroup = back.group
    bodies.arrive(back.section, back.rest)
    search.value = ''
    render()
  })

  // A change made elsewhere, or by a control here, redraws the page; but not
  // while the person is in the middle of something a redraw would throw
  // away: typing, a focused control (a <select> a redraw would otherwise
  // silently close), or a two-click confirm armed and waiting for its
  // second click (clear-data.ts's own "Click again to clear", and any
  // other `.armed` button the same way). The exception is a confirm whose
  // part keeps the wait and draws it again when it ends (the Web3sites
  // Delete): its button carries `data-arm-in-part` and holds nothing back.
  //
  // NEVER DROPPED: a checkbox or a <select> keeps focus after it is used
  // (unlike a text box, which a person usually leaves promptly), so a push
  // that arrived while one had focus could otherwise wait forever. Held as
  // `renderPending` instead, and re-tried on `focusout` and whenever an
  // armed confirm ends -- the same shape ../profiles/main.ts's own
  // `reloadPending`/`reloadUnlessBusy` already use for the identical hazard.
  function midInteraction (): boolean {
    const active = document.activeElement
    // A row being dragged would be rebuilt under the pointer; the end of the drag runs the redraw held back.
    if (document.body.classList.contains('dragging')) return true
    if (!(content.contains(active))) return false
    // A control that has taken its value and needs the page drawn again says so; a half-typed one does not.
    if ((active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement) && active.dataset['settled'] !== 'true') return true
    // A confirm whose wait is kept in its part is not a redraw to hold back: the part draws it again when the wait ends.
    return content.querySelector('.armed:not([data-arm-in-part])') !== null
  }
  let renderPending = false
  const gate = new RedrawGate()
  holdWhilePressed(gate)
  function renderUnlessBusy (): void {
    gate.request(() => {
      if (!renderPending || midInteraction()) return
      renderPending = false
      render()
    })
  }
  state.onChange(() => {
    renderPending = true
    renderUnlessBusy()
  })
  // A blur can fire just before the new element takes focus; deferred one
  // tick so `document.activeElement` already reflects where focus landed.
  document.addEventListener('focusout', () => { setTimeout(renderUnlessBusy) })
  onArmEnded(renderUnlessBusy)

  if (first.canonicalPath !== null) history.replaceState(null, '', first.canonicalPath)

  const sidebar = h('nav', { className: 'sidebar' },
    h('div', { className: 'sidebar-head' }, gearIcon(), h('h1', { textContent: 'Settings' })),
    h('label', { className: 'sfield' }, searchGlassIcon(), search),
    h('div', { className: 'nav-scroll' }, nav))
  const layout = h('div', { className: 'layout' }, sidebar, content)
  document.getElementById('app')?.append(layout)
  mountSidebarResize(layout, sidebar)
  render()
  showRowFromHash()
  window.addEventListener('hashchange', showRowFromHash)
}

void start()
