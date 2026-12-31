import type { Bookmark } from '../../main/browsing/bookmarks.js'
import { circle, closeIcon, faviconElement, path, svg } from '../icons.js'
import { FEATURED, iconUrl } from './featured.js'
import { pictureUrlOf, readBackground, readBrightness, type PageBackground } from './background-model.js'
import { noticeWords, readNotice } from './dashboard-notice.js'
import { featuredRow, NO_PREFS, readPrefs, type FeaturedPrefs, type FeaturedTile } from './featured-model.js'
import { startSearchSwitch, type SearchSwitchShell } from './search-switch.js'
import { startWidgets, type WidgetsShell } from './widgets.js'
import { readUpdate, updateLabel, updateWords, type PageUpdate } from './update-model.js'

// The dashboard's whole job: a search box that says what it searches with, the featured apps, real bookmark tiles and the widgets the person added -- see
// index.html's own header for the scope note.

interface OrivonNewTab extends WidgetsShell, SearchSwitchShell {
  getBookmarks: () => Promise<Bookmark[]>
  navigate: (input: string) => void
  getFeatured: () => Promise<unknown>
  hideFeatured: (id: string) => Promise<unknown>
  unpinFeatured: (id: string) => Promise<unknown>
  showHiddenFeatured: () => Promise<unknown>
  getBackground: () => Promise<unknown>
  getDashboardNotice: () => Promise<unknown>
  tryDashboardAgain: () => void
  changeDashboard: () => void
  onBackgroundChanged: (listener: () => void) => void
  getBrightness: () => Promise<unknown>
  onBrightnessChanged: (listener: () => void) => void
  getUpdate: () => Promise<unknown>
  onUpdateChanged: (listener: () => void) => void
  askUpdate: () => void
}

declare global {
  interface Window {
    orivonNewTab?: OrivonNewTab
  }
}

// Deliberately NOT a hard throw (unlike the chrome view's own `must()`
// pattern in ../main.ts). The chrome view NEVER loads without its
// preload; this page legitimately can -- src/main/tabs.ts only chooses
// the privileged preload for a genuinely fresh tab (`url === undefined`),
// so this exact page loaded any other way (e.g. a stray reference to its
// own dev-mode URL) gets the ordinary, unprivileged preload instead. That
// is a safe, expected case, not a bug -- degrade gracefully rather than
// crash the page over it.
const shell = window.orivonNewTab
// Without the bridge there is nothing to ask: the page keeps its own picture.
if (shell === undefined) document.documentElement.dataset['background'] = 'orivon'

const searchForm = document.querySelector<HTMLFormElement>('#search-form')
const searchInput = document.querySelector<HTMLInputElement>('#search-input')
const searchSwitch = document.querySelector<HTMLButtonElement>('#search-switch')
const searchModeMark = document.querySelector<HTMLButtonElement>('#search-mode-mark')
const bookmarksSection = document.querySelector<HTMLElement>('#bookmarks-section')
const bookmarksGrid = document.querySelector<HTMLDivElement>('#bookmarks-grid')
const featuredGrid = document.querySelector<HTMLDivElement>('#featured-grid')
const showHiddenButton = document.querySelector<HTMLButtonElement>('#featured-show-hidden')
const widgetsSection = document.querySelector<HTMLElement>('#widgets-section')
const widgetsGrid = document.querySelector<HTMLElement>('#widgets-grid')
const widgetsEmpty = document.querySelector<HTMLElement>('#widgets-empty')
const reportBugButton = document.querySelector<HTMLButtonElement>('#report-bug')
const updatePillButton = document.querySelector<HTMLButtonElement>('#update-pill')

/** The page the "Report a bug" button opens: main shows it in a tab of its own, or brings the one already open to the front. */
const REPORT_URL = 'orivon://report/'

/** Set on the root element, and announced as an event on the document, once every row has been drawn. Main reads both by these literal names. */
const SETTLED_ATTRIBUTE = 'settled'
const SETTLED_EVENT = 'orivon-newtab-settled'

if (shell !== undefined) {
  searchInput?.focus()
  // A page that loads while a sheet or the address bar already has the keyboard never gets a blur to hear: it starts away.
  if (!document.hasFocus()) document.documentElement.dataset['away'] = '1'
  // While the address bar has the keyboard, this page's field is not the one being typed in, so it stops looking focused.
  window.addEventListener('blur', () => { document.documentElement.dataset['away'] = '1' })
  window.addEventListener('focus', () => { delete document.documentElement.dataset['away'] })

  searchForm?.addEventListener('submit', (e) => {
    e.preventDefault()
    const value = searchInput?.value.trim() ?? ''
    if (value.length > 0) shell.navigate(value)
  })

  // Shown only with the bridge: without it the button would have nothing to ask.
  if (reportBugButton !== null) {
    reportBugButton.prepend(bugIcon())
    reportBugButton.hidden = false
    reportBugButton.addEventListener('click', () => { shell.navigate(REPORT_URL) })
  }

  showDashboardNotice(shell)

  // Not among the rows below: it appears when main has a release to offer, whenever that is, and holds nothing back.
  if (updatePillButton !== null) startUpdate(shell, updatePillButton)

  // Every row that main fills in; the page says it is settled once each has answered, or failed to.
  const drawing: Array<Promise<unknown>> = []
  drawing.push(startBackground(shell))
  if (searchForm !== null && searchSwitch !== null && searchModeMark !== null) {
    drawing.push(startSearchSwitch(shell, { form: searchForm, button: searchSwitch, pill: searchModeMark }))
  }
  if (featuredGrid !== null && showHiddenButton !== null) drawing.push(startFeatured(shell, featuredGrid, showHiddenButton))

  if (widgetsSection !== null && widgetsGrid !== null && widgetsEmpty !== null) {
    drawing.push(startWidgets(shell, { section: widgetsSection, grid: widgetsGrid, empty: widgetsEmpty }, () => { searchInput?.focus() }))
  }

  if (bookmarksSection !== null && bookmarksGrid !== null) {
    drawing.push(renderBookmarks(shell, bookmarksSection, bookmarksGrid))
  }

  // The welcome screen waits for this before it takes the picture it blurs behind its telemetry popup (src/main/shell/intro-view.ts).
  void Promise.allSettled(drawing).then(() => {
    document.documentElement.dataset[SETTLED_ATTRIBUTE] = '1'
    document.dispatchEvent(new CustomEvent(SETTLED_EVENT))
  })
}

/** Says why the page the person chose is not the one a new tab shows, when main has a reason, with the two things they can do about it. */
function showDashboardNotice (shell: OrivonNewTab): void {
  const banner = document.querySelector<HTMLElement>('#dashboard-notice')
  const text = document.querySelector<HTMLElement>('#dashboard-notice-text')
  const again = document.querySelector<HTMLButtonElement>('#dashboard-notice-again')
  const change = document.querySelector<HTMLButtonElement>('#dashboard-notice-change')
  if (banner === null || text === null || again === null || change === null) return
  again.addEventListener('click', () => { shell.tryDashboardAgain() })
  change.addEventListener('click', () => { shell.changeDashboard() })
  void shell.getDashboardNotice().then(readNotice, () => null).then((notice) => {
    if (notice === null) return
    text.textContent = noticeWords(notice)
    banner.hidden = false
  })
}

/** How long the page waits for a picture to decode: a file the engine cannot draw never holds the welcome screen's backdrop. */
const DECODE_BOUND_MS = 2000

async function decoded (src: string): Promise<void> {
  const image = new Image()
  image.src = src
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([image.decode().catch(() => undefined), new Promise<void>((resolve) => { timer = setTimeout(resolve, DECODE_BOUND_MS) })])
  clearTimeout(timer)
}

/**
 * The page's own picture is chosen on the root element (style.css), and follows the Settings choice while the page is open,
 * as does how bright it is drawn. It resolves once the picture is on the page and has decoded (at once for none), which is what
 * "settled" waits for: the welcome screen captures this page behind its popup. A new picture is decoded before it replaces the old one,
 * so no frame shows the base colour between, and the brightness is in place before the first picture is shown.
 */
function startBackground (shell: OrivonNewTab): Promise<void> {
  const root = document.documentElement
  let pictureUrl: string | undefined
  let latest = 0
  const draw = async (): Promise<void> => {
    const turn = ++latest
    let background: PageBackground = { kind: 'orivon' }
    try {
      background = readBackground(await shell.getBackground())
    } catch {}
    if (background.kind === 'custom') {
      const url = URL.createObjectURL(new Blob([background.bytes], { type: background.mime }))
      await decoded(url)
      // Another answer came while this one decoded: it is the one to show.
      if (turn !== latest) { URL.revokeObjectURL(url); return }
      const before = pictureUrl
      pictureUrl = url
      root.style.setProperty('--new-tab-picture', `url("${url}")`)
      root.dataset['background'] = 'custom'
      if (before !== undefined) URL.revokeObjectURL(before)
      return
    }
    if (turn !== latest) return
    const before = pictureUrl
    pictureUrl = undefined
    root.style.removeProperty('--new-tab-picture')
    root.dataset['background'] = background.kind
    if (before !== undefined) URL.revokeObjectURL(before)
    // The Orivon picture is a file of the page's own bundle: the style sheet names it on the layer that draws the picture, and its address is read back from there.
    const bundled = background.kind === 'orivon' ? pictureUrlOf(getComputedStyle(root, '::before').backgroundImage) : null
    if (bundled !== null) await decoded(bundled)
  }
  let latestBrightness = 0
  const dim = async (): Promise<void> => {
    const turn = ++latestBrightness
    let percent = readBrightness(undefined)
    try {
      percent = readBrightness(await shell.getBrightness())
    } catch {}
    if (turn === latestBrightness) root.style.setProperty('--new-tab-brightness', String(percent / 100))
  }
  shell.onBackgroundChanged(() => { void draw() })
  shell.onBrightnessChanged(() => { void dim() })
  return dim().then(draw)
}

/**
 * The update button at the page's top left: shown while main has a newer release on offer, hidden otherwise, and kept in step
 * while the page is open (a release found, the running version catching up, the setting going off). A press asks main to put
 * the question (the two downloads) under the address bar again; the page names no release.
 */
function startUpdate (shell: OrivonNewTab, button: HTMLButtonElement): void {
  button.prepend(updateIcon())
  // The words are the text node after the icon.
  const text = button.lastChild
  let latest = 0
  const draw = async (): Promise<void> => {
    const turn = ++latest
    let update: PageUpdate | null = null
    try {
      update = readUpdate(await shell.getUpdate())
    } catch {}
    // Another answer came while this one was awaited: it is the one to show.
    if (turn !== latest) return
    button.hidden = update === null
    if (update === null) return
    const label = updateLabel(update)
    const words = updateWords(update)
    if (text !== null) text.textContent = words
    button.title = label
    // The visible words come first in the name, so a person who says them to a voice control is understood.
    button.setAttribute('aria-label', `${words}. ${label}`)
  }
  button.addEventListener('click', () => { shell.askUpdate() })
  shell.onUpdateChanged(() => { void draw() })
  void draw()
}

/** The row is drawn once main has said what this profile pinned and hid, so it never shows in the wrong order first. */
async function startFeatured (shell: OrivonNewTab, grid: HTMLDivElement, showHidden: HTMLButtonElement): Promise<void> {
  const draw = (prefs: FeaturedPrefs, focus?: { id: string } | { index: number }): void => {
    const { tiles, hiddenCount } = featuredRow(FEATURED, prefs)
    grid.replaceChildren(...tiles.map((tile) => featuredTile(tile, {
      open: () => { shell.navigate(tile.url) },
      hide: () => { void shell.hideFeatured(tile.id).then((answer) => { draw(readPrefs(answer), { index: tiles.findIndex((t) => t.id === tile.id) }) }) },
      unpin: () => { void shell.unpinFeatured(tile.id).then((answer) => { draw(readPrefs(answer), { id: tile.id }) }) }
    })))
    showHidden.hidden = hiddenCount === 0
    showHidden.textContent = `Show hidden (${hiddenCount})`
    showHidden.onclick = () => {
      void shell.showHiddenFeatured().then((answer) => { draw(readPrefs(answer)); searchInput?.focus() })
    }
    // A tile that was just hidden or moved leaves the keyboard on a control that is gone: it goes to the tile now at that place.
    const buttons = [...grid.querySelectorAll<HTMLButtonElement>('.tile')]
    if (focus === undefined) return
    const next = 'id' in focus ? buttons.find((button) => button.dataset['id'] === focus.id) : buttons[Math.min(focus.index, buttons.length - 1)]
    next?.focus()
  }
  draw(await shell.getFeatured().then(readPrefs, () => NO_PREFS))
}

async function renderBookmarks (
  shell: OrivonNewTab,
  section: HTMLElement,
  grid: HTMLDivElement
): Promise<void> {
  const bookmarks = await shell.getBookmarks()
  if (bookmarks.length === 0) return

  for (const bookmark of bookmarks) {
    grid.append(tileFor(bookmark.title.length > 0 ? bookmark.title : bookmark.url, bookmark.url, faviconElement(bookmark.favicon), () => { shell.navigate(bookmark.url) }))
  }

  section.hidden = false
}

/** One tile, the same for a bookmark and a featured app: it opens `url` and shows `icon`. */
function tileFor (title: string, url: string, icon: Element, open: () => void): HTMLButtonElement {
  const tile = document.createElement('button')
  tile.className = 'tile'
  tile.type = 'button'
  tile.title = url

  icon.classList.add('tile-icon')

  const label = document.createElement('span')
  label.className = 'tile-label'
  label.textContent = title

  tile.append(icon, label)
  tile.addEventListener('click', open)
  return tile
}

/** A featured app's tile with its two small controls, which show on hover and on keyboard focus: Unpin (only on a pinned tile) and Hide. */
function featuredTile (tile: FeaturedTile, actions: { open: () => void, hide: () => void, unpin: () => void }): HTMLDivElement {
  const source = iconUrl(tile.icon)
  const icon = source === null ? letterIcon(tile.name) : faviconElement(source)
  const button = tileFor(tile.name, tile.url, icon, actions.open)
  button.dataset['id'] = tile.id

  const controls = document.createElement('div')
  controls.className = 'tile-actions'
  if (tile.pinned) controls.append(actionButton(`Unpin ${tile.name}`, pinIcon(), actions.unpin))
  controls.append(actionButton(`Hide ${tile.name}`, closeIcon(), actions.hide))

  const wrap = document.createElement('div')
  wrap.className = 'tile-wrap'
  wrap.append(button, controls)
  return wrap
}

function actionButton (name: string, icon: Element, run: () => void): HTMLButtonElement {
  const button = document.createElement('button')
  button.className = 'tile-action'
  button.type = 'button'
  button.title = name
  button.setAttribute('aria-label', name)
  button.append(icon)
  button.addEventListener('click', run)
  return button
}

/** A neutral mark for an app with no icon of its own: the first letter of its name. */
function letterIcon (name: string): HTMLSpanElement {
  const mark = document.createElement('span')
  mark.className = 'tile-letter'
  mark.textContent = name.charAt(0).toUpperCase()
  mark.setAttribute('aria-hidden', 'true')
  return mark
}

/** Lucide's `bug` (ISC licence, https://lucide.dev), as the other hand-drawn icons here are. */
function bugIcon (): SVGSVGElement {
  const icon = svg('0 0 24 24')
  icon.append(
    path('m8 2 1.88 1.88', '2'),
    path('M14.12 3.88 16 2', '2'),
    path('M9 7.13v-1a3.003 3.003 0 1 1 6 0v1', '2'),
    path('M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6', '2'),
    path('M12 20v-9', '2'),
    path('M6.53 9C4.6 8.8 3 7.1 3 5', '2'),
    path('M6 13H2', '2'),
    path('M3 21c0-2.1 1.7-3.9 3.8-4', '2'),
    path('M20.97 5c0 2.1-1.6 3.8-3.5 4', '2'),
    path('M22 13h-4', '2'),
    path('M17.2 17c2.1.1 3.8 1.9 3.8 4', '2')
  )
  return icon
}

/** Lucide's `circle-arrow-up` (ISC licence, https://lucide.dev), as the other hand-drawn icons here are. */
function updateIcon (): SVGSVGElement {
  const icon = svg('0 0 24 24')
  icon.append(circle(12, 12, 10), path('m16 12-4-4-4 4', '2'), path('M12 16V8', '2'))
  return icon
}

/** Lucide's `pin` (ISC licence, https://lucide.dev), as the other hand-drawn icons here are. */
function pinIcon (): SVGSVGElement {
  const icon = svg('0 0 24 24')
  icon.append(
    path('M12 17v5', '2'),
    path('M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z', '2')
  )
  return icon
}
