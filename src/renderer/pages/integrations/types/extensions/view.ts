// The Extensions type of the Integrations page: the type's name and one line, two tabs, and the view the address names below
// the type (registry.ts). It lists what main's `extensions` domain sends, since only that carries the chips, the details and the
// shortcuts; a built-in extension that was taken away is turned on by the Integrations registry's own switch.
import { h, replaceChildren } from '../../../shared/dom.js'
import type { Place } from '../../router.js'
import { command } from '../../views/command.js'
import type { PageContext as IntegrationsContext, TypeInfo, TypeView } from '../../types.js'
import { EXTENSION_VIEWS } from './registry.js'
import { pathFor } from './router.js'
import type { Place as ExtensionPlace, ViewName } from './router.js'
import { PageState } from './state.js'
import type { PageContext } from './types.js'

const TABS: ReadonlyArray<{ readonly view: ViewName, readonly label: string }> = [
  { view: 'list', label: 'My extensions' },
  { view: 'shortcuts', label: 'Keyboard shortcuts' }
]

interface Mounted {
  readonly view: ViewName
  readonly key: string
  readonly inner: HTMLElement
  readonly links: readonly HTMLAnchorElement[]
}

const LIST: ExtensionPlace = { view: 'list', id: null }

let state: PageState | undefined
let ready: Promise<void> | undefined
let mounted: Mounted | null = null
let stopListening: (() => void) | undefined
/** The context of the latest draw, for a change main announces between two draws. */
let latest: IntegrationsContext | undefined
/** Counts the draws, so one that waited for the page's state does not paint over a later one. */
let turn = 0

function stateOf (): PageState {
  state ??= new PageState()
  return state
}

function loaded (): Promise<void> {
  ready ??= stateOf().load().catch((error: unknown) => {
    ready = undefined
    throw error
  })
  return ready
}

function extensionContext (): PageContext {
  const page = stateOf()
  return {
    request: async <T>(type: string, body?: object) => await page.request<T>(type, body),
    navigate: (path) => { latest?.navigate(path) },
    refresh: () => { latest?.repaint() },
    developerMode: page.developerMode,
    isPrivate: page.isPrivate,
    turnOnBuiltIn: (id, key) => { if (latest !== undefined) command(latest, 'setState', { id, key, state: 'on' }) },
    turnedOff: (id, key) => latest?.snapshot.rows.find((row) => row.id === id && row.key === key)?.turnedOff
  }
}

function frame (root: HTMLElement, info: TypeInfo, navigate: (path: string) => void, place: ExtensionPlace): Mounted {
  const links = TABS.map((tab) => h('a', {
    className: 'tab-btn',
    href: pathFor(tab.view),
    textContent: tab.label,
    role: 'tab',
    onclick: (event: MouseEvent) => { event.preventDefault(); navigate(pathFor(tab.view)) }
  }))
  const tabs = h('nav', { className: 'tabs ext-tabs', role: 'tablist' }, ...links)
  tabs.setAttribute('aria-label', 'Extensions')
  const inner = h('div', { className: 'ext-view' })
  replaceChildren(root,
    h('h2', { className: 'type-title', textContent: info.label }),
    h('p', { className: 'type-blurb', textContent: info.blurb }),
    tabs,
    inner)
  return { view: place.view, key: pathFor(place.view, place.id ?? undefined), inner, links }
}

function markTabs (links: readonly HTMLAnchorElement[], place: ExtensionPlace): void {
  links.forEach((link, index) => {
    const selected = (TABS[index]?.view === 'shortcuts') === (place.view === 'shortcuts')
    link.setAttribute('aria-selected', String(selected))
    if (selected) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  })
}

function listen (): void {
  stopListening ??= stateOf().onChange(() => { latest?.repaint() })
}

function leave (): void {
  turn += 1
  stopListening?.()
  stopListening = undefined
  if (mounted !== null) EXTENSION_VIEWS[mounted.view].leave?.()
  mounted = null
}

export const extensionsView: TypeView = {
  render: (root: HTMLElement, info: TypeInfo, ctx: IntegrationsContext, place: Place) => {
    latest = ctx
    const asked: ExtensionPlace = place.view === 'type' && place.extension !== undefined ? place.extension : LIST
    const key = pathFor(asked.view, asked.id ?? undefined)
    // A new place starts empty; a redraw of the same one keeps what is on screen until its data arrives.
    if (mounted === null || mounted.key !== key) {
      if (mounted !== null) EXTENSION_VIEWS[mounted.view].leave?.()
      mounted = frame(root, info, ctx.navigate, asked)
    }
    const here = mounted
    markTabs(here.links, asked)
    listen()
    turn += 1
    const mine = turn
    void loaded().then(() => {
      if (mine === turn) EXTENSION_VIEWS[asked.view].render(here.inner, extensionContext())
    }, () => {
      if (mine === turn) replaceChildren(here.inner, h('div', { className: 'banner error', role: 'alert', textContent: 'Extensions could not be listed.' }))
    })
  },
  leave
}
