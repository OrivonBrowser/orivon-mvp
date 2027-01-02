// Draws the two places a person arranges: the Home grid and the dock. Each redraws from a list and keeps the boxes that stay, so a thing that has a
// new place glides to it. What belongs there is decided elsewhere (arrangement.ts, drop-target.ts).
import type { Item, Placed } from './arrangement.js'
import type { DockShape } from './drop-target.js'
import type { Cell, Grid, Places } from './grid.js'
import { dockRoom, DOCK_STEP } from './plan.js'
import { element, glyph, itemTile, type AppsByKey } from './tiles.js'

export interface HomeView {
  readonly element: HTMLElement
  draw: (items: readonly Placed[], places: Places, apps: AppsByKey) => void
  /** Shows where a held thing would land and which one it would join; null for neither. */
  aim: (to: Cell | null, join: string | null) => void
}

export function startHomeView (root: HTMLElement, grid: () => Grid): HomeView {
  const boxes = new Map<string, { box: HTMLElement, drawn: string }>()
  const mark = element('span', 'home-aim')
  mark.hidden = true
  root.append(mark)

  const moveTo = (box: HTMLElement, cell: Cell): void => {
    const { half, cellWidth, cellHeight } = grid()
    box.style.transform = `translate(${String((cell.x + half) * cellWidth)}px, ${String(cell.y * cellHeight)}px)`
  }

  return {
    element: root,
    draw: (items, places, apps) => {
      const { cellWidth, cellHeight } = grid()
      root.style.setProperty('--cell-width', `${String(cellWidth)}px`)
      root.style.setProperty('--cell-height', `${String(cellHeight)}px`)
      const order: HTMLElement[] = []
      const kept = new Set<string>()
      for (const item of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
        const cell = places.get(item.key)
        const face = JSON.stringify([item.app, item.name, item.apps])
        const was = boxes.get(item.key)
        const tile = was?.drawn === face ? null : itemTile(item, apps)
        if (cell === undefined || (tile === null && was?.drawn !== face)) continue
        const box = was?.box ?? element('div', 'home-cell')
        if (tile !== null) box.replaceChildren(tile)
        // A box that is new is simply there: only one that was somewhere else glides.
        if (was === undefined) {
          box.classList.add('new')
          requestAnimationFrame(() => { box.classList.remove('new') })
        }
        moveTo(box, cell)
        boxes.set(item.key, { box, drawn: face })
        kept.add(item.key)
        order.push(box)
      }
      for (const [key, { box }] of boxes) if (!kept.has(key)) { box.remove(); boxes.delete(key) }
      // In reading order for the keyboard. A box already in its place among the others is not touched: moving it in the document would end its glide.
      for (const [index, box] of order.entries()) if (root.children[index] !== box) root.insertBefore(box, root.children[index] ?? null)
    },
    aim: (to, join) => {
      mark.hidden = to === null
      if (to !== null) moveTo(mark, to)
      for (const [key, { box }] of boxes) box.classList.toggle('joining', key === join)
    }
  }
}

export interface DockView {
  readonly element: HTMLElement
  readonly button: HTMLButtonElement
  /** `gap` is the place a held thing would take; `join` the one it would join; `full` says there is no room for it. */
  draw: (items: readonly Item[], apps: AppsByKey, held?: { readonly gap: number | null, readonly join: string | null, readonly full: boolean }) => void
  shape: () => DockShape
}

const GLIDE_MS = 170

export function startDock (root: HTMLElement, openAll: () => void): DockView {
  const places = element('div', 'dock-apps')
  const button = element('button', 'app-tile dock-all', element('span', 'app-icon dock-all-icon', glyph('grid')), element('span', 'app-name', 'All apps'))
  button.type = 'button'
  button.setAttribute('aria-expanded', 'false')
  button.setAttribute('aria-controls', 'all-apps')
  button.addEventListener('click', openAll)
  root.replaceChildren(places, element('span', 'dock-line'), button)

  const rest = (): number => root.offsetWidth - places.offsetWidth
  const leftOf = (tile: Element): number => tile.getBoundingClientRect().left
  let drawn = ''

  return {
    element: root,
    button,
    shape: () => {
      const at = root.getBoundingClientRect()
      return { middle: at.left + at.width / 2, step: DOCK_STEP, rest: rest(), lead: places.offsetLeft, room: dockRoom(innerWidth, rest()) }
    },
    draw: (items, apps, held) => {
      root.classList.toggle('full', held?.full === true)
      const shown = items.slice(0, dockRoom(innerWidth, rest()))
      const face = JSON.stringify([shown, held?.gap, held?.join])
      if (face === drawn) return
      drawn = face
      const before = new Map([...places.querySelectorAll<HTMLElement>('[data-key]')].map((tile) => [tile.dataset['key'], leftOf(tile)]))
      const tiles: HTMLElement[] = shown.flatMap((item) => itemTile(item, apps) ?? [])
      for (const tile of tiles) tile.classList.toggle('joining', tile.dataset['key'] === held?.join)
      if (held !== undefined && held.gap !== null) tiles.splice(held.gap, 0, element('span', 'dock-gap'))
      places.replaceChildren(...(tiles.length > 0 ? tiles : [element('span', 'dock-empty', 'Drag apps here')]))
      if (held === undefined || matchMedia('(prefers-reduced-motion: reduce)').matches) return
      for (const tile of tiles) {
        const from = before.get(tile.dataset['key'])
        const by = from === undefined ? 0 : from - leftOf(tile)
        if (by !== 0) tile.animate([{ transform: `translateX(${String(by)}px)` }, { transform: 'none' }], { duration: GLIDE_MS, easing: 'cubic-bezier(.2, .8, .2, 1)' })
      }
    }
  }
}
