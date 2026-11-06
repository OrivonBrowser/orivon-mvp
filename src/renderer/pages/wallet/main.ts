// The wallet page: a sidebar of places and the view the address names (router.ts). Every address is a place in the page
// (`orivon://wallet/accounts`), so the address bar says where the person is and a link goes straight to it. The accounts
// are read once and again whenever main says something under the page changed.
import { h, replaceChildren } from '../shared/dom.js'
import { redrawKeepingFocus } from '../shared/keep-focus.js'
import { SIDEBAR, WALLET_VIEWS } from './registry.js'
import { pathFor, placeFor } from './router.js'
import type { Place } from './router.js'
import { PageState } from './state.js'
import type { PageContext } from './types.js'
import { hideReveal } from './views/reveal.js'
import { sidebar } from './views/sidebar.js'

const SUBTITLE = 'The accounts that hold your keys. Sites ask for an address; the keys never leave your computer.'

const app = document.getElementById('app') as HTMLElement
const state = new PageState()

const sideSlot = h('div', { className: 'side-slot' })
const notice = h('div', { className: 'banner error', role: 'alert', hidden: true })
const content = h('div', { className: 'view' })
const live = h('p', { className: 'visually-hidden', role: 'status' })
live.setAttribute('aria-live', 'polite')

let place: Place = placeFor(location.pathname, location.search, location.hash).place
let shown: Place['view'] | null = null

/** The place to draw: the accounts for an account that is not there. */
function drawnPlace (): Place {
  if (place.view === 'account' && !state.accounts.some((account) => account.id === (place as { id: string }).id)) return { view: 'accounts' }
  return place
}

function context (): PageContext {
  return {
    isPrivate: state.isPrivate,
    available: state.available,
    keyring: state.keyring,
    accounts: state.accounts,
    unreadable: state.unreadable,
    blocked: state.blocked,
    asides: state.asides,
    sparedKeys: state.sparedKeys,
    keysBlocked: state.keysBlocked,
    keyAsides: state.keyAsides,
    version: state.version,
    request: async <T>(type: string, body?: object) => await state.request<T>(type, body),
    openPage: (page, path) => { void state.openPage(page, path) },
    navigate,
    repaint: () => { redrawKeepingFocus(app, draw) },
    say: (words) => {
      notice.hidden = words === null
      notice.textContent = words ?? ''
    },
    announce: (words) => { live.textContent = words }
  }
}

function draw (): void {
  const ctx = context()
  const current = drawnPlace()
  if (shown !== null && shown !== current.view) WALLET_VIEWS[shown].leave?.(ctx)
  shown = current.view
  replaceChildren(sideSlot, sidebar(SIDEBAR, current, ctx))
  WALLET_VIEWS[current.view].render(content, current, ctx)
}

function navigate (path: string): void {
  const url = new URL(path, location.href)
  const resolved = placeFor(url.pathname, url.search, url.hash)
  history.pushState(null, '', resolved.canonical ?? `${url.pathname}${url.search}${url.hash}`)
  place = resolved.place
  notice.hidden = true
  draw()
  window.scrollTo(0, 0)
}

async function reload (): Promise<void> {
  await state.fetch()
  // The import form keeps what is typed in it: nothing redraws it while it is open.
  if (drawnPlace().view !== 'import') redrawKeepingFocus(app, draw)
}

async function start (): Promise<void> {
  replaceChildren(app,
    h('main', { className: 'page' },
      h('header', { className: 'head' },
        h('div', { className: 'head-title' }, h('h1', { textContent: 'Wallet' }), h('p', { className: 'subtitle', textContent: SUBTITLE }))),
      h('div', { className: 'layout' },
        sideSlot,
        h('div', { className: 'pane' }, notice, content)),
      live))
  await state.load()
  const resolved = placeFor(location.pathname, location.search, location.hash)
  place = resolved.place
  if (resolved.canonical !== null) history.replaceState(null, '', resolved.canonical)
  draw()
  const asked = drawnPlace()
  if (asked.view === 'accounts' && place.view === 'account') history.replaceState(null, '', pathFor(asked))
  window.addEventListener('popstate', () => {
    place = placeFor(location.pathname, location.search, location.hash).place
    draw()
  })
  // The words are not left on a page that is going away.
  window.addEventListener('pagehide', () => { hideReveal(context()) })
  state.onChange(() => { void reload() })
}

void start()
