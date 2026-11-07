// The Integrations UI, drawn into the body of Settings' Integrations section: a heading with 'Add from a site...', and the view
// the address names (router.ts). The types it lists are places of the section, so Settings' sidebar draws them under the
// section's name (`Host.places`). Every address is a place in Settings (`orivon://settings/integrations/type/network-node`), so
// the address bar says where the person is and a link goes straight to it. The registry is fetched once and drawn into the view
// and the sidebar together; a change main announces fetches it again, except while a row is being dragged, when the redraw waits
// for the drop.
import { h, replaceChildren } from '../shared/dom.js'
import { redrawKeepingFocus } from '../shared/keep-focus.js'
import { placeLinks } from './places.js'
import { infoFor, PAGE_VIEWS, SIDEBAR, viewFor } from './registry.js'
import { RedrawGate } from './redraw-gate.js'
import { pathFor, placeFor } from './router.js'
import type { Place } from './router.js'
import { addressOfRest, restOfAddress } from './section-path.js'
import { PageState } from './state.js'
import type { Host, PageContext, TypeInfo } from './types.js'
import { addFromSite } from './views/add-from-site.js'
import { disarm, onArmChange } from './views/two-press.js'

export const SUBTITLE = 'What your browser uses for each job. Sites ask for these; you choose who answers.'
const PRIVATE_WORDS = 'Integrations are added, removed and allowed in a normal window.'

/** Draws the UI into `root` and returns what undoes it. */
export function mountIntegrations (root: HTMLElement, host: Host): () => void {
  const state = new PageState()
  const gate = new RedrawGate()
  const adding = addFromSite()
  const notice = h('div', { className: 'banner error', role: 'alert', hidden: true })
  const banner = h('div', { className: 'banner info', role: 'status', textContent: PRIVATE_WORDS, hidden: true })
  /** Over every view but Health, which says the same in its first card: the words are main's, with the file and the way out. */
  const blocked = h('div', { className: 'banner error blocked', role: 'alert', hidden: true })
  const content = h('div', { className: 'view' })
  const live = h('p', { className: 'visually-hidden', role: 'status' })
  live.setAttribute('aria-live', 'polite')

  const placeNow = (): Place => placeFor(...addressParts()).place
  let place: Place = placeNow()
  let ended = false
  /** What the content shows now, so the view that is left hears of it. */
  let shown: { readonly leave?: () => void, readonly id: string } | null = null
  /** Whether the next draw makes every row again. Only a draw for a change main announced keeps the rows whose words did not change. */
  let rebuildRows = true

  function addressParts (): [string, string] {
    const url = new URL(addressOfRest(host.rest()), 'orivon://settings')
    return [url.pathname, url.search]
  }

  /** The place to draw: the first type for an address that names none, or a type this UI hides. */
  function drawnPlace (): Place {
    if (place.view !== 'type') return place
    const info = infoFor(place.type)
    return { view: 'type', type: (info ?? (infoFor(null) as TypeInfo)).type, ...(place.extension === undefined ? {} : { extension: place.extension }) }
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
      announce: (words) => { live.textContent = words },
      say: (words) => {
        notice.hidden = words === null
        notice.textContent = words ?? ''
      }
    }
  }

  function draw (): void {
    if (ended) return
    const ctx = context(!rebuildRows)
    rebuildRows = false
    const current = drawnPlace()
    host.places(placeLinks(SIDEBAR, current, state.snapshot))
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
        gate.request(() => { redrawKeepingFocus(root, draw) })
      } while (again && !ended)
    } finally {
      reloading = false
    }
  }

  function navigate (path: string): void {
    const rest = restOfAddress(path)
    if (rest === null) return
    host.go(rest)
    place = placeNow()
    notice.hidden = true
    rebuildRows = true
    draw()
    host.scrollToTop()
  }

  async function start (): Promise<void> {
    await state.load()
    if (ended) { state.dispose(); return }
    const resolved = placeFor(...addressParts())
    place = resolved.place
    if (resolved.canonical !== null) host.replace(restOfAddress(resolved.canonical) ?? '')
    onArmChange(() => { rebuildRows = true; gate.request(() => { redrawKeepingFocus(root, draw) }) })
    draw()
    state.onChange(() => { void reload() })
  }

  // Back and forward, and a link elsewhere in Settings, move the address without the UI doing it.
  const stopHearing = host.onRest(() => {
    place = placeNow()
    notice.hidden = true
    rebuildRows = true
    draw()
  })

  root.classList.add('integrations-body')
  replaceChildren(root,
    h('header', { className: 'integrations-head' },
      h('div', { className: 'integrations-head-text' }, h('h2', { textContent: 'Integrations' }), h('p', { className: 'intro', textContent: SUBTITLE })),
      adding.element),
    h('div', { className: 'pane' }, notice, blocked, banner, content),
    live)
  void start()

  return () => {
    ended = true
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
