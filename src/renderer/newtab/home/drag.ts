// Picking a thing up and carrying it, as on a phone: press and move, or press and wait for its menu. It knows the pointer and the keyboard, and
// nothing of where things go: that is asked at each move.
import { element } from './tiles.js'

export interface DragDeps<T> {
  /** What a tile stands for, or null for one that cannot be picked up. */
  readonly pick: (tile: HTMLElement) => T | null
  /** The picture that follows the pointer. */
  readonly picture: (held: T) => HTMLElement
  readonly lifted: (held: T) => void
  /** The pointer is at a point of the window, or has stayed there a while. */
  readonly over: (held: T, x: number, y: number) => void
  /** Let go: answers the tile it lands on, for the picture to glide to; null when it just goes. */
  readonly dropped: (held: T) => HTMLElement | null
  readonly cancelled: (held: T) => HTMLElement | null
  /** A press that stayed in its place: the thing's menu. */
  readonly waited: (tile: HTMLElement) => void
}

export interface Drag {
  readonly isHeld: () => boolean
  /** Puts a held thing back where it was. */
  cancel: () => boolean
  /** Changes the look of the picture: `small` over a thing it would join, `going` over Remove. */
  look: (small: boolean, going: boolean) => void
  /** Picks a tile up for the keyboard: the arrows move it by `step`, Enter lets it go, Escape puts it back. */
  carry: (tile: HTMLElement, step: () => { readonly x: number, readonly y: number }) => void
}

/** A press that moves less than this is still a press. */
const MOVED = 6
const MENU_AFTER_MS = 480
/** How often a held thing that does not move is asked about again: what it is over may change by waiting. */
const AGAIN_MS = 60
const LAND_MS = 170

export function startDrag<T> (page: HTMLElement, deps: DragDeps<T>): Drag {
  let pressed: { readonly tile: HTMLElement, readonly thing: T, readonly x: number, readonly y: number, readonly id: number, timer: ReturnType<typeof setTimeout>, waited: boolean } | null = null
  let held: { readonly thing: T, readonly picture: HTMLElement, x: number, y: number, readonly again: ReturnType<typeof setInterval>, readonly step?: () => { readonly x: number, readonly y: number } } | null = null
  let swallow = false

  const swallowClick = (): void => {
    swallow = true
    setTimeout(() => { swallow = false }, 0)
  }

  const put = (x: number, y: number): void => {
    if (held === null) return
    held.x = x
    held.y = y
    held.picture.style.transform = `translate(${String(x)}px, ${String(y)}px)`
    deps.over(held.thing, x, y)
  }

  function lift (thing: T, x: number, y: number, step?: () => { readonly x: number, readonly y: number }): void {
    const picture = element('div', 'held', deps.picture(thing))
    document.body.append(picture)
    page.classList.add('holding')
    held = { thing, picture, x, y, again: setInterval(() => { if (held !== null) deps.over(held.thing, held.x, held.y) }, AGAIN_MS), ...(step === undefined ? {} : { step }) }
    deps.lifted(thing)
    put(x, y)
  }

  function finish (drop: boolean): void {
    if (held === null) return
    const { thing, picture, again } = held
    clearInterval(again)
    held = null
    page.classList.remove('holding')
    const target = (drop ? deps.dropped(thing) : deps.cancelled(thing))?.querySelector('.app-icon, .folder-icon') ?? null
    if (target === null || matchMedia('(prefers-reduced-motion: reduce)').matches) { picture.remove(); return }
    const at = target.getBoundingClientRect()
    const tile = target.closest<HTMLElement>('.app-tile')
    picture.classList.add('landing')
    picture.style.transform = `translate(${String(at.left + at.width / 2)}px, ${String(at.top + at.height / 2)}px)`
    if (tile !== null) tile.style.visibility = 'hidden'
    setTimeout(() => { picture.remove(); if (tile !== null) tile.style.visibility = '' }, LAND_MS)
  }

  page.addEventListener('pointerdown', (event) => {
    const tile = (event.target as Element).closest<HTMLElement>('.app-tile, .app-row')
    if (event.button !== 0 || tile === null || held !== null) return
    const thing = deps.pick(tile)
    if (thing === null) return
    const timer = setTimeout(() => {
      if (pressed === null || held !== null) return
      pressed.waited = true
      deps.waited(tile)
    }, MENU_AFTER_MS)
    pressed = { tile, thing, x: event.clientX, y: event.clientY, id: event.pointerId, timer, waited: false }
  })
  addEventListener('pointermove', (event) => {
    if (held !== null && held.step === undefined) { put(event.clientX, event.clientY); return }
    if (pressed === null || event.pointerId !== pressed.id || Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < MOVED) return
    clearTimeout(pressed.timer)
    const { thing } = pressed
    pressed = null
    lift(thing, event.clientX, event.clientY)
  })
  const ended = (drop: boolean): void => {
    if (pressed !== null) {
      clearTimeout(pressed.timer)
      // The menu a long press opened stays; letting go is not also a press on the app.
      if (pressed.waited) swallowClick()
      pressed = null
    }
    if (held === null || held.step !== undefined) return
    swallowClick()
    finish(drop)
  }
  addEventListener('pointerup', () => { ended(true) })
  addEventListener('pointercancel', () => { ended(false) })
  addEventListener('blur', () => { ended(false); if (held !== null) finish(false) })
  page.addEventListener('click', (event) => {
    if (!swallow) return
    event.stopPropagation()
    event.preventDefault()
  }, true)
  // The browser's own dragging of a picture would take the pointer away.
  page.addEventListener('dragstart', (event) => { event.preventDefault() })
  addEventListener('keydown', (event) => {
    if (held?.step === undefined) return
    const by = held.step()
    const ways: Record<string, readonly [number, number]> = { ArrowLeft: [-by.x, 0], ArrowRight: [by.x, 0], ArrowUp: [0, -by.y], ArrowDown: [0, by.y] }
    const way = ways[event.key]
    if (way !== undefined) put(Math.max(0, Math.min(innerWidth, held.x + way[0])), Math.max(0, Math.min(innerHeight, held.y + way[1])))
    else if (event.key === 'Enter' || event.key === ' ') finish(true)
    else if (event.key !== 'Escape') return
    else finish(false)
    event.preventDefault()
    event.stopPropagation()
  }, true)

  return {
    isHeld: () => held !== null,
    cancel: () => {
      if (held === null) return false
      finish(false)
      return true
    },
    look: (small, going) => {
      held?.picture.classList.toggle('small', small)
      held?.picture.classList.toggle('going', going)
    },
    carry: (tile, step) => {
      const thing = deps.pick(tile)
      const icon = tile.querySelector('.app-icon, .folder-icon')
      if (thing === null || icon === null || held !== null) return
      const at = icon.getBoundingClientRect()
      lift(thing, at.left + at.width / 2, at.top + at.height / 2, step)
    }
  }
}
