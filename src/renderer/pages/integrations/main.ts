// The Integrations page: a sidebar of types and the view the address names (router.ts). Every address is a place in the
// page (`orivon://integrations/type/network-node`), so the address bar says where the person is and a link goes
// straight to it. The registry is fetched once and drawn into the sidebar and the view together; a change main
// announces fetches it again, except while a row is being dragged, when the redraw waits for the drop.
import { h, replaceChildren } from '../shared/dom.js'
import { redrawKeepingFocus } from '../shared/keep-focus.js'
import { infoFor, PAGE_VIEWS, SIDEBAR, viewFor } from './registry.js'
import { RedrawGate } from './redraw-gate.js'
import { pathFor, placeFor } from './router.js'
import type { Place } from './router.js'
import { PageState } from './state.js'
import type { PageContext, TypeInfo } from './types.js'
import { addFromSite } from './views/add-from-site.js'
import { sidebar } from './views/sidebar.js'
import { onArmChange } from './views/two-press.js'

const SUBTITLE = 'What your browser uses for each job. Sites ask for these; you choose who answers.'
const PRIVATE_WORDS = 'Integrations are added, removed and allowed in a normal window.'

const app = document.getElementById('app') as HTMLElement
const state = new PageState()
const gate = new RedrawGate()
const adding = addFromSite()

const sideSlot = h('div', { className: 'side-slot' })
const notice = h('div', { className: 'banner error', role: 'alert', hidden: true })
const banner = h('div', { className: 'banner info', role: 'status', textContent: PRIVATE_WORDS, hidden: true })
/** Over every view but Health, which says the same in its first card: the words are main's, with the file and the way out. */
const blocked = h('div', { className: 'banner error blocked', role: 'alert', hidden: true })
const content = h('div', { className: 'view' })
const live = h('p', { className: 'visually-hidden', role: 'status' })
live.setAttribute('aria-live', 'polite')

let place: Place = placeFor(location.pathname, location.search).place
/** What the content shows now, so the view that is left hears of it. */
let shown: { readonly leave?: () => void, readonly id: string } | null = null

/** The place to draw: the first type for an address that names none, or a type this page hides. */
function drawnPlace (): Place {
  if (place.view !== 'type') return place
  const info = infoFor(place.type)
  return { view: 'type', type: (info ?? (infoFor(null) as TypeInfo)).type, ...(place.extension === undefined ? {} : { extension: place.extension }) }
}

function context (): PageContext {
  return {
    snapshot: state.snapshot,
    isPrivate: state.isPrivate,
    canAddFromSite: state.canAddFromSite,
    canFindOne: state.canFindOne,
    canFindSource: state.canFindSource,
    canReportProblem: state.canReportProblem,
    request: async <T>(type: string, body?: object) => await state.request<T>(type, body),
    navigate,
    openPage: (page, path) => { void state.openPage(page, path) },
    refresh: () => { void reload() },
    repaint: () => { gate.request(() => { redrawKeepingFocus(app, draw) }) },
    holdRedraws: () => gate.hold(),
    announce: (words) => { live.textContent = words },
    say: (words) => {
      notice.hidden = words === null
      notice.textContent = words ?? ''
    }
  }
}

function draw (): void {
  const ctx = context()
  const current = drawnPlace()
  replaceChildren(sideSlot, sidebar(SIDEBAR, current, ctx))
  banner.hidden = !state.isPrivate
  blocked.hidden = state.snapshot.blocked === undefined || current.view === 'health'
  blocked.textContent = state.snapshot.blocked ?? ''
  adding.update(ctx)
  const id = pathFor(current)
  if (shown !== null && shown.id !== id) shown.leave?.()
  if (current.view === 'type') {
    const info = infoFor(current.type) as TypeInfo
    const view = viewFor(info.type)
    shown = { id, ...(view.leave === undefined ? {} : { leave: view.leave }) }
    view.render(content, info, ctx, current)
  } else {
    const view = PAGE_VIEWS[current.view]
    shown = { id, ...(view.leave === undefined ? {} : { leave: view.leave }) }
    view.render(content, current, ctx)
  }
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
      gate.request(() => { redrawKeepingFocus(app, draw) })
    } while (again)
  } finally {
    reloading = false
  }
}

function navigate (path: string): void {
  const url = new URL(path, location.href)
  history.pushState(null, '', `${url.pathname}${url.search}${url.hash}`)
  place = placeFor(url.pathname, url.search).place
  notice.hidden = true
  draw()
  window.scrollTo(0, 0)
}

async function start (): Promise<void> {
  replaceChildren(app,
    h('main', { className: 'page' },
      h('header', { className: 'head' },
        h('div', { className: 'head-title' }, h('h1', { textContent: 'Integrations' }), h('p', { className: 'subtitle', textContent: SUBTITLE })),
        adding.element),
      h('div', { className: 'layout' },
        sideSlot,
        h('div', { className: 'pane' }, notice, blocked, banner, content)),
      live))
  await state.load()
  const resolved = placeFor(location.pathname, location.search)
  place = resolved.place
  if (resolved.canonical !== null) history.replaceState(null, '', resolved.canonical)
  onArmChange(() => { gate.request(() => { redrawKeepingFocus(app, draw) }) })
  draw()
  window.addEventListener('popstate', () => {
    place = placeFor(location.pathname, location.search).place
    draw()
  })
  state.onChange(() => { void reload() })
}

void start()
