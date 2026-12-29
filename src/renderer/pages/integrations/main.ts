// The Integrations UI, drawn into the body of Settings' Integrations section: a heading with 'Add from a site...', and the view
// the address names (router.ts): the index of the section's places, or one of them with a link back to the index above it.
// Every address is a place in Settings (`orivon://settings/integrations/type/network-node`), so the address bar says where the
// person is and a link goes straight to it. The registry is fetched once and drawn into the view, and tells Settings whether its
// line for the section carries the amber dot; a change main announces fetches it again, except while a row is being dragged or a
// button is pressed, when the redraw waits for the release. A change that only gives rows new marks (a Web3 Score verdict landed) is drawn on the nodes the
// view already has, so the nodes under a press stay.
import { h, replaceChildren } from '../shared/dom.js'
import { chevronLeftIcon } from '../shared/icons.js'
import { redrawKeepingFocus } from '../shared/keep-focus.js'
import { holdWhilePressed } from '../shared/press-hold.js'
import { RedrawGate } from '../shared/redraw-gate.js'
import { backFor, hasOwnTitle, isListPlace } from './back-link.js'
import { loadingHeadOf, rowFor, typeFacts, typeHeadOf } from './index-model.js'
import { needsAttention, shownWithoutMarks } from './model.js'
import { infoFor, INDEX, PAGE_VIEWS, viewFor } from './registry.js'
import { pathFor, placeFor } from './router.js'
import type { Place } from './router.js'
import { addressOfRest, restOfAddress, SECTION_PATH } from './section-path.js'
import { PageState } from './state.js'
import type { Host, PageContext, Snapshot, TypeInfo } from './types.js'
import { addFromSite } from './views/add-from-site.js'
import { indexKey } from './views/index-view.js'
import { integrationSearch } from './views/integration-search.js'
import { shelfKey } from './views/package-shelf.js'
import { gridKey } from './views/packages.js'
import { typeFrame } from './views/type-frame.js'
import { disarm, onArmChange } from './views/two-press.js'

export const SUBTITLE = 'What your browser uses for each job. Sites ask for these; you choose who answers.'
/** The index is headed by the section's name as the person knows the feature; every other place keeps the plain name. */
const PLAY_TITLE = 'Play with Ownership'
/** The key under which a redraw gives the keyboard back to the link above a section's title. */
const BACK_KEY = 'index-back'
const PRIVATE_WORDS = 'Integrations are added, removed and allowed in a normal window.'

/** Draws the UI into `root` and returns what undoes it. */
export function mountIntegrations (root: HTMLElement, host: Host): () => void {
  const state = new PageState()
  const gate = new RedrawGate()
  const stopHolding = holdWhilePressed(gate)
  const adding = addFromSite()
  const search = integrationSearch(typeFacts(INDEX))
  const notice = h('div', { className: 'banner error', role: 'alert', hidden: true })
  const banner = h('div', { className: 'banner info', role: 'status', textContent: PRIVATE_WORDS, hidden: true })
  /** Over every view but Health, which says the same in its first card: the words are main's, with the file and the way out. */
  const blocked = h('div', { className: 'banner error blocked', role: 'alert', hidden: true })
  /** Over a type's list: its title, count and line, with 'Add from a site...' at the right. */
  const frame = typeFrame(adding.element)
  /** Over every view but the index: the way back to it. */
  const crumb = h('nav', { className: 'crumb', hidden: true })
  crumb.setAttribute('aria-label', 'Back')
  const content = h('div', { className: 'view' })
  const title = h('h2')
  const intro = h('p', { className: 'intro', textContent: SUBTITLE })
  const headText = h('div', { className: 'integrations-head-text' })
  const headSide = h('div', { className: 'integrations-head-side' })
  const head = h('header', { className: 'integrations-head' }, headText, headSide)
  /** Which heading is drawn: the index has its own, with the search box at the right and 'Add from a site...' under the line, and a place that draws its own title has none; only a change of view moves them. */
  let headNow: 'index' | 'none' | 'plain' | null = null
  /** The index or the list of every package, whichever was drawn last: where a package's Info page goes back to. */
  let lastList: Place | null = null
  const live = h('p', { className: 'visually-hidden', role: 'status' })
  live.setAttribute('aria-live', 'polite')

  const placeNow = (): Place => placeFor(...addressParts()).place
  let place: Place = placeNow()
  let ended = false
  /** What the content shows now, so the view that is left hears of it, and the view that can draw a new mark where it stands is asked to. */
  let shown: { readonly leave?: () => void, readonly marks?: (snapshot: Snapshot) => boolean, readonly id: string } | null = null
  /** What the snapshot the last draw was made from says apart from its marks (`shownWithoutMarks`). */
  let drawnKey = ''
  /** Whether the next draw makes every row again. Only a draw for a change main announced keeps the rows whose words did not change. */
  let rebuildRows = true

  function addressParts (): [string, string] {
    const url = new URL(addressOfRest(host.rest()), 'orivon://settings')
    return [url.pathname, url.search]
  }

  /** The place to draw: the index for an address that names a type this UI hides. */
  function drawnPlace (): Place {
    return place.view === 'type' && infoFor(place.type) === undefined ? { view: 'index' } : place
  }

  function backLink (current: Place): HTMLElement {
    const back = backFor(current, lastList)
    const link = h('a', {
      className: 'link-btn back-link',
      href: back.path,
      onclick: (event: MouseEvent) => { event.preventDefault(); navigate(back.path) }
    }, chevronLeftIcon(), back.words)
    link.setAttribute('aria-label', `Back to ${back.words}`)
    link.dataset['focus'] = BACK_KEY
    return link
  }

  /**
   * The keyboard stays with the person across a move between the index and a section: a row they opened is gone, so it goes to
   * the link back, and the link they used is gone, so it goes to the row of the section they left (for an integration's own page,
   * the row of its type; for the list of every package, "See all packages"; for a package's Info page, its card). A move that did
   * not take the keyboard from this page leaves it where it is.
   */
  function settleFocus (before: Place, hadFocus: boolean): void {
    if (!hadFocus || root.contains(document.activeElement)) return
    const now = drawnPlace()
    const focus = (key: string): void => { root.querySelector<HTMLElement>(`[data-focus="${CSS.escape(key)}"]`)?.focus() }
    if (before.view === 'index' && now.view !== 'index') focus(BACK_KEY)
    else if (before.view !== 'index' && now.view === 'index') {
      if (before.view === 'packages') focus(shelfKey('all'))
      else if (before.view === 'package') focus(shelfKey(`${before.name}:info`))
      else {
        const id = rowFor(INDEX, before, state.snapshot.rows)
        if (id !== null) focus(indexKey(id))
      }
    } else if (before.view === 'package' && now.view === 'packages') focus(gridKey(`${before.name}:info`))
    else if (before.view !== 'index' && now.view !== 'index' && (hasOwnTitle(before) || hasOwnTitle(now))) focus(BACK_KEY)
  }

  /** Where the person is, after the link back: "Integrations / Nodes". */
  function crumbTail (label: string): HTMLElement[] {
    const here = h('span', { className: 'crumb-here', textContent: label })
    here.setAttribute('aria-current', 'page')
    const sep = h('span', { className: 'crumb-sep', textContent: '/' })
    sep.setAttribute('aria-hidden', 'true')
    return [sep, here]
  }

  function context (keepRows: boolean): PageContext {
    return {
      snapshot: state.snapshot,
      isPrivate: state.isPrivate,
      canAddFromSite: state.canAddFromSite,
      canFindOne: state.canFindOne,
      canFindSource: state.canFindSource,
      canReportProblem: state.canReportProblem,
      request: async <T>(type: string, body?: object) => await state.request<T>(type, body),
      navigate,
      address: () => addressOfRest(host.rest()),
      openPage: (page, path) => { void state.openPage(page, path) },
      showSection: (section, rest) => { host.showSection(section, rest) },
      refresh: () => { rebuildRows = true; void reload() },
      repaint: () => { rebuildRows = true; gate.request(() => { redrawKeepingFocus(root, draw) }) },
      holdRedraws: () => gate.hold(),
      keepRows,
      packages: state.packages,
      announce: (words) => { live.textContent = words },
      say: (words) => {
        notice.hidden = words === null
        notice.textContent = words ?? ''
      }
    }
  }

  function setHead (current: Place): void {
    const mode = current.view === 'index' ? 'index' : hasOwnTitle(current) ? 'none' : 'plain'
    if (headNow === mode) return
    headNow = mode
    head.hidden = mode === 'none'
    const onIndex = mode === 'index'
    title.textContent = onIndex ? PLAY_TITLE : 'Integrations'
    title.className = onIndex ? 'pwo-title cond' : ''
    replaceChildren(headText, title, intro, onIndex ? adding.element : null)
    // Over a type's list 'Add from a site...' is in the frame (`views/type-frame.ts`), which takes it when it shows.
    replaceChildren(headSide, onIndex ? search.element : mode === 'plain' ? adding.element : null)
  }

  function draw (): void {
    if (ended) return
    const current = drawnPlace()
    setHead(current)
    if (isListPlace(current)) lastList = current
    const id = pathFor(current)
    // A place drawn from scratch lists the copies that serve it as they serve now: one switched off in the last view is gone from it.
    if (shown !== null && shown.id !== id) state.forgetServed()
    const ctx = context(!rebuildRows)
    rebuildRows = false
    host.attention(needsAttention(state.snapshot))
    const typeInfo = current.view === 'type' ? infoFor(current.type) : undefined
    const framed = current.view === 'loading' ? loadingHeadOf(INDEX, state.snapshot) : typeInfo === undefined ? null : typeHeadOf(INDEX, typeInfo, state.snapshot)
    frame.show(framed)
    replaceChildren(crumb, current.view === 'index' ? null : backLink(current), ...(framed === null ? [] : crumbTail(framed.label)), current.view === 'type' ? null : PAGE_VIEWS[current.view].crumb?.(current, ctx))
    crumb.hidden = current.view === 'index'
    banner.hidden = !state.isPrivate
    blocked.hidden = state.snapshot.blocked === undefined || current.view === 'health'
    blocked.textContent = state.snapshot.blocked ?? ''
    adding.update(ctx)
    search.update(ctx)
    if (shown !== null && shown.id !== id) shown.leave?.()
    if (current.view === 'type') {
      const info = infoFor(current.type) as TypeInfo
      const view = viewFor(info.type)
      const remark = view.remark
      shown = { id, ...(view.leave === undefined ? {} : { leave: view.leave }), ...(remark === undefined ? {} : { marks: (snapshot: Snapshot) => remark(snapshot, info) }) }
      view.render(content, info, ctx, current)
    } else {
      const view = PAGE_VIEWS[current.view]
      shown = { id, ...(view.leave === undefined ? {} : { leave: view.leave }), ...(view.remark === undefined ? {} : { marks: view.remark }) }
      view.render(content, current, ctx)
    }
    drawnKey = shownWithoutMarks(state.snapshot)
  }

  /**
   * The draw for a change main announced. A verdict landing changes the mark of a row and nothing else, and many land one after
   * another while the page opens; each is drawn where the view's nodes stand, so a press on one is never cut by a replaced node.
   */
  function drawAnnounced (): void {
    if (!rebuildRows && !ended && shown?.marks !== undefined && shownWithoutMarks(state.snapshot) === drawnKey && shown.marks(state.snapshot)) return
    redrawKeepingFocus(root, draw)
  }

  let reloading = false
  let again = false

  /** Reads the registry again and draws it. Changes that arrive meanwhile are folded into one more read. */
  async function reload (): Promise<void> {
    if (reloading) { again = true; return }
    reloading = true
    try {
      do {
        again = false
        await state.fetch()
        gate.request(drawAnnounced)
      } while (again && !ended)
    } finally {
      reloading = false
    }
  }

  function navigate (path: string, stay = false): void {
    const rest = restOfAddress(path)
    if (rest === null) return
    const before = drawnPlace()
    const hadFocus = root.contains(document.activeElement)
    host.go(rest)
    place = placeNow()
    notice.hidden = true
    rebuildRows = true
    if (stay) {
      redrawKeepingFocus(root, draw)
    } else {
      draw()
      host.scrollToTop()
    }
    settleFocus(before, hadFocus)
  }

  async function start (): Promise<void> {
    // A change announced before the first draw is read once the page stands.
    let standing = false
    let missed = false
    state.onChange(() => { if (standing) void reload(); else missed = true })
    await state.load()
    if (ended) { state.dispose(); return }
    const resolved = placeFor(...addressParts())
    place = resolved.place
    if (resolved.canonical !== null) host.replace(restOfAddress(resolved.canonical) ?? '')
    // The first draw of the index and of the list of every package has its cards: they are one read away.
    if (isListPlace(drawnPlace())) await state.packages.refresh()
    if (ended) { state.dispose(); return }
    onArmChange(() => { rebuildRows = true; gate.request(() => { redrawKeepingFocus(root, draw) }) })
    draw()
    standing = true
    if (missed) void reload()
  }

  // Back and forward, and a link elsewhere in Settings, move the address without the UI doing it.
  const stopHearing = host.onRest(() => {
    const before = drawnPlace()
    const hadFocus = root.contains(document.activeElement)
    place = placeNow()
    notice.hidden = true
    rebuildRows = true
    draw()
    settleFocus(before, hadFocus)
  })

  root.classList.add('integrations-body')
  replaceChildren(root,
    head,
    h('div', { className: 'pane' }, crumb, notice, blocked, banner, frame.element, content),
    live)
  setHead(drawnPlace())
  void start()

  return () => {
    ended = true
    stopHolding()
    stopHearing()
    onArmChange(() => {})
    disarm()
    shown?.leave?.()
    shown = null
    state.dispose()
    replaceChildren(root)
    root.classList.remove('integrations-body')
  }
}
