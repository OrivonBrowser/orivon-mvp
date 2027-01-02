// Every featured app, in the two places that show them all: the screens to the right of Home, and the list that opens over the page with what each
// app does. Neither has the search box: the whole window above the dock is for apps, and typing finds one.
import { findApps, groupsOf, type FeaturedEntry } from '../featured-model.js'
import { PANEL_ROW, planPanel, planScreens } from './plan.js'
import { appRow, appTile, element, glyph } from './tiles.js'

/** The widest a tile's column is, in a window of an ordinary desktop size and in a smaller one. */
const WIDE = 1640
const SIDE_ROOM = 80

/** The All apps screens for a room of this size; each is one window wide. */
export function allAppsScreens (entries: readonly FeaturedEntry[], hidden: readonly string[], room: { readonly width: number, readonly height: number }): HTMLElement[] {
  const wide = room.width >= WIDE
  const tile = wide ? 100 : 88
  const plan = planScreens(groupsOf(entries, hidden), { width: room.width - SIDE_ROOM, height: room.height }, tile, wide ? 44 : 28)
  return plan.screens.map((groups, index) => {
    const screen = element('section', 'screen apps-screen', ...groups.map((group) => {
      const title = element('h2', 'apps-title', group.name)
      return element('div', 'apps-group', title, element('div', 'apps-tiles', ...group.apps.map((app) => appTile(app))))
    }))
    screen.setAttribute('aria-label', plan.screens.length > 1 ? `All apps, screen ${String(index + 1)} of ${String(plan.screens.length)}` : 'All apps')
    screen.style.setProperty('--tile-width', `${String(tile)}px`)
    screen.style.setProperty('--tiles-across', String(plan.across))
    screen.style.setProperty('--groups-across', String(plan.columns))
    return screen
  })
}

export interface PanelDeps {
  readonly entries: readonly FeaturedEntry[]
  readonly hidden: () => readonly string[]
  readonly inDock: (app: string) => boolean
  readonly pin: (app: string) => void
  readonly showHidden: () => void
  /** The pixels from the panel's header to the dock. */
  readonly height: () => number
  /** Opens Orivon Explore, where every other Web3site is listed. */
  readonly explore: () => void
  /** Hears the panel open and close. */
  readonly changed: (open: boolean) => void
}

export interface Panel {
  readonly isOpen: () => boolean
  open: (typed?: string) => void
  close: () => boolean
  /** One step back: out of a search first, then closed. Answers whether there was one. */
  back: () => boolean
  redraw: () => void
}

/** The most rows a search shows: a person who needs more types another letter. */
const FOUND_MOST = 30

export function startPanel (root: HTMLElement, deps: PanelDeps): Panel {
  let open = false
  const title = element('h2', 'all-apps-title', 'All apps')
  const field = element('input', 'all-apps-find')
  field.type = 'text'
  field.placeholder = 'Find an app'
  field.spellcheck = false
  field.autocomplete = 'off'
  field.hidden = true
  field.setAttribute('aria-label', 'Find an app')
  const findButton = element('button', 'all-apps-button', glyph('search'))
  findButton.type = 'button'
  findButton.title = 'Find an app, or just type'
  findButton.setAttribute('aria-label', 'Find an app')
  const hiddenButton = element('button', 'all-apps-hidden')
  hiddenButton.type = 'button'
  const body = element('div', 'all-apps-body')
  const [left, right] = (['left', 'right'] as const).map((side) => {
    const button = element('button', `screens-arrow ${side}`, glyph(side))
    button.type = 'button'
    button.setAttribute('aria-label', side === 'left' ? 'Earlier apps' : 'More apps')
    button.addEventListener('click', () => { body.scrollBy({ left: (side === 'left' ? -0.7 : 0.7) * body.clientWidth, behavior: 'smooth' }) })
    return button
  }) as [HTMLButtonElement, HTMLButtonElement]
  root.replaceChildren(element('header', 'all-apps-head', title, hiddenButton, field, findButton), body, left, right)
  root.inert = true

  const arrows = (): void => {
    left.hidden = body.scrollLeft < 8
    right.hidden = body.scrollLeft > body.scrollWidth - body.clientWidth - 8
  }

  const row = (app: FeaturedEntry): HTMLElement => {
    const pinned = deps.inDock(app.id)
    const pin = element('button', 'app-pin', glyph('pin'))
    pin.type = 'button'
    pin.setAttribute('aria-pressed', String(pinned))
    pin.setAttribute('aria-label', pinned ? `Take ${app.name} out of the dock` : `Keep ${app.name} in the dock`)
    pin.title = pinned ? 'In the dock' : 'Keep in the dock'
    pin.addEventListener('click', () => { deps.pin(app.id) })
    return element('div', pinned ? 'app-line pinned' : 'app-line', appRow(app), pin)
  }

  function redraw (): void {
    if (!open) return
    const hidden = deps.hidden()
    hiddenButton.hidden = hidden.length === 0
    hiddenButton.textContent = `Show ${String(hidden.length)} hidden`
    const typed = field.value.trim()
    const at = body.scrollLeft
    if (typed === '') {
      const groups = groupsOf(deps.entries, hidden)
      const plan = planPanel(Math.max(1, ...groups.map((group) => group.apps.length)), deps.height())
      body.className = 'all-apps-body'
      body.style.setProperty('--panel-rows', String(plan.rows))
      body.style.setProperty('--panel-tiers', String(plan.tiers))
      body.style.setProperty('--panel-row', `${String(PANEL_ROW)}px`)
      body.replaceChildren(...groups.map((group) => {
        const section = element('section', 'all-apps-group', element('h3', 'all-apps-group-title', group.name), element('div', 'all-apps-rows', ...group.apps.map(row)))
        section.style.setProperty('--span', String(Math.ceil(group.apps.length / plan.rows)))
        return section
      }))
    } else {
      const found = findApps(deps.entries, hidden, typed).slice(0, FOUND_MOST)
      body.className = 'all-apps-body found'
      if (found.length > 0) body.replaceChildren(...found.map(row))
      else {
        const more = element('button', 'all-apps-explore', 'Look in Orivon Explore')
        more.type = 'button'
        more.addEventListener('click', deps.explore)
        body.replaceChildren(element('p', 'all-apps-none', `Nothing called "${typed}" here. `, more))
      }
    }
    body.scrollLeft = at
    arrows()
  }

  const find = (typed: string): void => {
    field.hidden = false
    findButton.hidden = true
    field.value = typed
    field.focus({ preventScroll: true })
    redraw()
  }
  const unfind = (): void => {
    const had = document.activeElement === field
    field.value = ''
    field.hidden = true
    findButton.hidden = false
    if (had) findButton.focus({ preventScroll: true })
    redraw()
  }

  const close = (): boolean => {
    if (!open) return false
    open = false
    root.inert = true
    root.classList.remove('open')
    field.value = ''
    field.hidden = true
    findButton.hidden = false
    deps.changed(false)
    return true
  }

  field.addEventListener('input', redraw)
  findButton.addEventListener('click', () => { find('') })
  hiddenButton.addEventListener('click', () => { deps.showHidden() })
  body.addEventListener('scroll', arrows, { passive: true })
  body.addEventListener('wheel', (event) => {
    if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
    event.preventDefault()
    body.scrollLeft += event.deltaY
  }, { passive: false })

  return {
    isOpen: () => open,
    close,
    redraw,
    back: () => {
      if (!open) return false
      if (field.hidden) return close()
      unfind()
      return true
    },
    open: (typed) => {
      if (!open) {
        open = true
        root.inert = false
        root.classList.add('open')
        body.scrollLeft = 0
        deps.changed(true)
        redraw()
      }
      if (typed !== undefined) find(typed)
      else findButton.focus({ preventScroll: true })
    }
  }
}
