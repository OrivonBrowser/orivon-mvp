// The new tab's featured apps, wired together: what the person arranged, the views that draw it, and every way to change it. Each change makes the next
// arrangement, keeps the last one for Undo, tells main, and draws again; the rules of each step are in the files beside this one.
import { FEATURED } from '../featured.js'
import { appsByKey, firstDock, folderName, NO_PREFS, readPrefs, type FeaturedApp, type FeaturedPrefs } from '../featured-model.js'
import { allAppsScreens, startPanel } from './all-apps.js'
import { appItem, findItem, fromStored, hideApp, holds, joinItems, putInDock, putOnHome, removeItem, renameFolder, sameArrangement, shelfOf, takeFromFolder, toStored, type Arrangement, type Item, type Shelf } from './arrangement.js'
import { startDrag } from './drag.js'
import { dockTarget, homeTarget, type DropTarget } from './drop-target.js'
import { makeGrid, nearestFree, placeAll, type Area, type Grid } from './grid.js'
import { startFolder, startMenu, startSaying, type MenuChoice } from './popups.js'
import { startDock, startHomeView } from './shelves.js'
import { startStrip, type Screen } from './strip.js'
import { appIcon, glyph, itemName, itemTile, type AppsByKey } from './tiles.js'

export interface HomeShell {
  getFeatured: () => Promise<unknown>
  onFeaturedChanged: (listener: () => void) => void
  arrangeFeatured: (arrangement: unknown) => void
  navigate: (input: string) => void
  openBeside: (input: string) => void
}

export interface HomeControl {
  /** Draws again after a screen came or went, or what stands on Home changed. */
  refresh: () => void
}

interface Held {
  readonly item: Item
  readonly from: Shelf | 'list' | 'folder'
  /** The folder it is being taken out of, while that is still open. */
  readonly folder?: string
}

/** The smallest a cell of Home is, in a window of an ordinary desktop size and in a smaller one. */
const CELL = { wide: [98, 92], small: [88, 86] } as const
const APPS_TOP = 36
/** The featured app that lists every other Web3site, for a search that found none here. */
const EXPLORE = 'explore'
const BACKGROUND_URL = 'orivon://settings/appearance'

const must = <T extends HTMLElement>(selector: string): T => {
  const found = document.querySelector<T>(selector)
  if (found === null) throw new Error(`the new tab has no ${selector}`)
  return found
}

/** Draws the featured apps and resolves once they are on the page. `moved` hears each time the screens moved or something opened over them. */
export async function startHome (shell: HomeShell, moved: () => void): Promise<HomeControl> {
  const page = must('#desk')
  const strip = must('#screens')
  const homeScreen = must('#home-screen')
  const widgetsScreen = must('#widgets-section')
  const removePlace = must('#remove-place')
  let prefs: FeaturedPrefs = await shell.getFeatured().then(readPrefs, () => NO_PREFS)
  let apps: AppsByKey = appsByKey(FEATURED, prefs)
  let now: Arrangement = fromStored(prefs, firstDock(FEATURED, prefs))
  let before: Arrangement | null = null
  let appScreens: HTMLElement[] = []
  let target: DropTarget | null = null
  let grid: Grid = makeGrid(1, 1, 1, 1, [])

  const homeView = startHomeView(must('#home-grid'), () => grid)
  const dock = startDock(must('#dock'), () => { if (panel.isOpen()) panel.close(); else { closePopups(); panel.open() } })
  const menu = startMenu(must('#app-menu'), page)
  const folder = startFolder(must('#folder'), page, (key, name) => { now = renameFolder(now, key, name); keep() })
  const say = startSaying(must('#said'))
  const screens = (): Screen[] => [
    ...(widgetsScreen.hidden ? [] : [{ element: widgetsScreen, name: 'Widgets' }]),
    { element: homeScreen, name: 'Home' },
    ...appScreens.map((element) => ({ element, name: 'All apps' }))
  ]
  const sides = [must<HTMLButtonElement>('#screens-left'), must<HTMLButtonElement>('#screens-right')] as const
  sides[0].append(glyph('left'))
  sides[1].append(glyph('right'))
  const row = startStrip({ strip, names: must('#screens-names'), left: sides[0], right: sides[1] }, screens, () => covered(), moved)
  const panel = startPanel(must('#all-apps'), {
    entries: FEATURED,
    hidden: () => now.hidden,
    inDock: (app) => holds(now.dock, app),
    pin: (app) => { if (holds(now.dock, app)) outOfDock(app); else intoDock(app) },
    showHidden: () => { change({ ...now, hidden: [] }); drawScreens() },
    height: () => dock.element.offsetTop - 90,
    explore: () => { const url = apps.get(EXPLORE)?.url; if (url !== undefined) shell.navigate(url) },
    changed: (open) => {
      page.classList.toggle('listing', open)
      dock.button.setAttribute('aria-expanded', String(open))
      if (!open && !drag.isHeld()) dock.button.focus({ preventScroll: true })
      moved()
    }
  })
  const covered = (): boolean => panel.isOpen() || drag.isHeld()
  const closePopups = (): void => { menu.close(); folder.close() }

  // ---- drawing

  /** What of the page stands on Home, in the grid's own pixels. Apps go beside it and never under it. */
  function standing (): Area[] {
    const from = homeView.element.getBoundingClientRect()
    const box = (elements: Iterable<Element>): Area | null => {
      const rects = [...elements].map((each) => each.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0)
      if (rects.length === 0) return null
      return { left: Math.min(...rects.map((r) => r.left)) - from.left, top: Math.min(...rects.map((r) => r.top)) - from.top, right: Math.max(...rects.map((r) => r.right)) - from.left, bottom: Math.max(...rects.map((r) => r.bottom)) - from.top }
    }
    const head = box(homeScreen.querySelectorAll('.home-head > *'))
    const pill = document.querySelector('#update-pill')
    // Above the search box nothing else fits well, so the whole of it up to the top is taken.
    return [head === null ? null : { ...head, top: -1 }, row.current() === homeScreen && pill !== null ? box([pill]) : null].filter((area): area is Area => area !== null)
  }

  function drawHome (): void {
    const [width, height] = [homeView.element.clientWidth, homeView.element.clientHeight]
    if (width === 0 || height === 0) return
    const [cellWidth, cellHeight] = innerWidth >= 1640 ? CELL.wide : CELL.small
    grid = makeGrid(width, height, cellWidth, cellHeight, standing())
    homeView.draw(now.home, placeAll(now.home, grid), apps)
  }

  function draw (): void {
    drawHome()
    dock.draw(now.dock, apps)
    panel.redraw()
  }

  function drawScreens (): void {
    const made = allAppsScreens(FEATURED, now.hidden, { width: strip.clientWidth, height: dock.element.offsetTop - APPS_TOP - 36 })
    const front = row.current()
    const at = appScreens.findIndex((screen) => screen === front)
    for (const old of appScreens) old.remove()
    appScreens = made
    strip.append(...made)
    row.refresh()
    // The screen in front was one of those replaced: the one in its place stays in front.
    const same = at === -1 ? undefined : made[Math.min(at, made.length - 1)]
    if (same !== undefined) row.goTo(same, 'instant')
  }

  // ---- changing what is arranged

  const keep = (): void => { shell.arrangeFeatured(toStored(now)); draw() }

  /** Makes `next` the arrangement. With `words` it also says them, and offers to take the change back. */
  function change (next: Arrangement, words?: string): void {
    if (sameArrangement(next, now)) { draw(); return }
    const last = now
    const hiddenChanged = next.hidden.length !== now.hidden.length
    now = next
    keep()
    if (words !== undefined) {
      say(words, () => {
        now = last
        keep()
        if (hiddenChanged) drawScreens()
      })
    }
  }

  const nameOf = (app: string): string => apps.get(app)?.name ?? app
  const nameFolder = (first: string, second: string): string => folderName(FEATURED, first, second)

  function outOfDock (app: string): void {
    const inFolder = now.dock.find((item) => item.apps?.includes(app) === true)
    const alone = now.dock.find((item) => item.app === app)
    change(alone !== undefined ? removeItem(now, alone.key) : inFolder !== undefined ? takeFromFolder(now, inFolder.key, app) : now, `${nameOf(app)} is out of the dock`)
  }

  function intoDock (app: string): void {
    if (now.dock.length >= dock.shape().room) { say('The dock is full. Take an app out first'); return }
    change(putInDock(now, appItem(app), now.dock.length), `${nameOf(app)} is in the dock`)
  }

  function ontoHome (item: Item): void {
    const cell = nearestFree(grid, { x: -0.5, y: Math.min(grid.rows - 1, 4) }, placeAll(now.home, grid))
    if (cell === null) say('Home is full')
    else change(putOnHome(now, item, cell), `${itemName(item, apps)} is on Home`)
  }

  function takeApart (key: string): void {
    const whole = findItem(now, key)
    const shelf = shelfOf(now, key)
    if (whole?.apps === undefined || shelf === null) return
    let next = removeItem(now, key)
    const at = shelf === 'home' ? now.home.find((item) => item.key === key) : undefined
    const index = now.dock.findIndex((item) => item.key === key)
    for (const [turn, app] of whole.apps.entries()) {
      const cell = at === undefined ? null : nearestFree(grid, at, placeAll(next.home, grid))
      if (shelf === 'dock') next = putInDock(next, appItem(app), index + turn)
      else if (cell !== null) next = putOnHome(next, appItem(app), cell)
    }
    change(next, 'The folder is taken apart')
  }

  // ---- opening

  const urlOf = (tile: HTMLElement): string | undefined => apps.get(tile.dataset['app'] ?? '')?.url

  function openFolder (key: string): void {
    const item = findItem(now, key)
    const tile = [...document.querySelectorAll<HTMLElement>('[data-folder]')].find((each) => each.dataset['key'] === key)
    if (item?.apps === undefined || tile === undefined) return
    folder.open(key, item.name, item.apps.flatMap((app): FeaturedApp[] => { const found = apps.get(app); return found === undefined ? [] : [found] }), tile)
  }

  // ---- the menu of a thing

  const placeOfTile = (tile: HTMLElement): Held['from'] => tile.closest('#dock') !== null ? 'dock' : tile.closest('#home-grid') !== null ? 'home' : tile.closest('#folder') !== null ? 'folder' : 'list'

  function openMenu (tile: HTMLElement, at?: { readonly x: number, readonly y: number }): void {
    const box = tile.getBoundingClientRect()
    const { x, y } = at ?? { x: box.left + box.width / 2, y: box.top + 30 }
    const from = placeOfTile(tile)
    const key = tile.dataset['key']
    const item = key === undefined ? undefined : findItem(now, key)
    const offWords = from === 'dock' ? 'Remove from the dock' : 'Remove from Home'
    const off = (words: string): MenuChoice => ({ id: 'remove', label: offWords, run: () => { if (key !== undefined) change(removeItem(now, key), words) } })
    const move: MenuChoice = { id: 'move', label: 'Move with the arrow keys', run: () => { drag.carry(tile, () => ({ x: grid.cellWidth, y: grid.cellHeight })) } }
    if (item?.apps !== undefined && key !== undefined) {
      menu.open([
        { id: 'open', label: 'Open the folder', run: () => { openFolder(key) } },
        { id: 'rename', label: 'Rename', run: () => { openFolder(key); folder.editName() } },
        { id: 'apart', label: 'Take the folder apart', run: () => { takeApart(key) } },
        move, off(`${item.name} is removed`)
      ], item.name, x, y)
      return
    }
    const id = tile.dataset['app'] ?? ''
    const app = apps.get(id)
    if (app === undefined) return
    const opened = folder.key()
    menu.open([
      { id: 'beside', label: 'Open in a new tab', run: () => { shell.openBeside(app.url) } },
      ...(holds(now.home, id) ? [] : [{ id: 'home', label: 'Put on Home', run: () => { ontoHome(appItem(id)) } }]),
      ...(holds(now.dock, id) ? [] : [{ id: 'dock', label: 'Keep in the dock', run: () => { intoDock(id) } }]),
      ...(from === 'home' || from === 'dock' ? [move, off(`${app.name} is removed`)] : []),
      ...(from === 'folder' && opened !== null ? [{ id: 'out', label: 'Take out of the folder', run: () => { folder.close(); outOfFolder(opened, id) } }] : []),
      { id: 'hide', label: 'Hide this app', run: () => { closePopups(); change(hideApp(now, id), `${app.name} is hidden. All apps can show it again`); drawScreens() } }
    ], app, x, y)
  }

  function outOfFolder (key: string, app: string): void {
    const left = takeFromFolder(now, key, app)
    const cell = nearestFree(grid, now.home.find((item) => item.key === key) ?? { x: -0.5, y: Math.min(grid.rows - 1, 4) }, placeAll(left.home, grid))
    if (cell !== null) change(putOnHome(left, appItem(app), cell), `${nameOf(app)} is on Home`)
  }

  // ---- carrying things

  let over = { name: '', since: 0 }
  const waited = (name: string): number => {
    const time = performance.now()
    if (over.name !== name) over = { name, since: time }
    return time - over.since
  }
  const tileOf = (key: string): HTMLElement | null => [...page.querySelectorAll<HTMLElement>('[data-key]')].find((each) => each.dataset['key'] === key) ?? null

  const drag = startDrag<Held>(page, {
    pick: (tile) => {
      const from = placeOfTile(tile)
      const key = tile.dataset['key']
      if (key !== undefined) {
        const item = findItem(now, key)
        return item === undefined ? null : { item, from }
      }
      const app = tile.dataset['app']
      if (app === undefined) return null
      const opened = folder.key()
      return { item: appItem(app), from, ...(from === 'folder' && opened !== null ? { folder: opened } : {}) }
    },
    picture: ({ item }) => {
      const app = item.app === undefined ? undefined : apps.get(item.app)
      return app !== undefined ? appIcon(app) : itemTile(item, apps)?.querySelector<HTMLElement>('.folder-icon') ?? document.createElement('span')
    },
    lifted: ({ from }) => {
      before = now
      over = { name: '', since: 0 }
      menu.close()
      if (from !== 'folder') folder.close()
      removePlace.querySelector('span')?.replaceChildren(from === 'list' ? 'Cancel' : 'Remove')
      // As on a phone, an app taken from All apps is carried to Home.
      panel.close()
      row.goTo(homeScreen)
      moved()
    },
    over: (held, x, y) => {
      if (held.folder !== undefined && folder.key() === held.folder) {
        if (folder.holds(x, y)) return
        folder.close()
      }
      const rest = held.folder === undefined ? now : takeFromFolder(now, held.folder, held.item.app ?? '')
      target = targetAt(rest, held, x, y)
      drawHeld(rest, held, target)
    },
    dropped: (held) => {
      const to = target
      const inFolder = held.folder !== undefined && folder.key() === held.folder
      endCarry()
      if (to === null || inFolder) return putBack(held)
      if (to.kind === 'dock-full') {
        say('The dock is full. Take an app out first')
        return putBack(held)
      }
      const rest = held.folder === undefined ? now : takeFromFolder(now, held.folder, held.item.app ?? '')
      if (to.kind === 'remove') {
        if (held.from === 'list') return putBack(held)
        change(removeItem(rest, held.item.key), `${itemName(held.item, apps)} is removed`)
        return null
      }
      if (to.kind === 'cell') change(putOnHome(rest, held.item, to.to, to.aside ? to.places : undefined))
      else if (to.kind === 'dock') change(putInDock(rest, held.item, to.index))
      else change(joinItems(rest, held.item, to.key, nameFolder))
      return tileOf(to.kind === 'join' ? to.key : held.item.key)
    },
    cancelled: (held) => { endCarry(); return putBack(held) },
    waited: (tile) => { openMenu(tile) }
  })

  function putBack (held: Held): HTMLElement | null {
    if (before !== null) now = before
    draw()
    return tileOf(held.item.key)
  }

  function endCarry (): void {
    target = null
    homeView.aim(null, null)
    removePlace.classList.remove('on')
    moved()
  }

  function targetAt (rest: Arrangement, held: Held, x: number, y: number): DropTarget | null {
    const near = (r: DOMRect, sideways: number, down: number): boolean => x > r.left - sideways && x < r.right + sideways && y > r.top - down && y < r.bottom + down
    if (near(removePlace.getBoundingClientRect(), 26, 16)) return { kind: 'remove' }
    const dockBox = dock.element.getBoundingClientRect()
    if (near(dockBox, 40, 22)) return dockTarget(dock.shape(), rest.dock, held.item, x, target, waited)
    const from = homeView.element.getBoundingClientRect()
    // Home may still be on its way from another screen: what counts is where it will stand.
    return homeTarget(grid, rest.home, held.item, x - (from.left - homeScreen.getBoundingClientRect().left + page.getBoundingClientRect().left), y - from.top, waited)
  }

  function drawHeld (rest: Arrangement, held: Held, to: DropTarget | null): void {
    const sameApp = (item: Item): boolean => held.item.app !== undefined && item.app === held.item.app
    const others = rest.home.filter((item) => item.key !== held.item.key && !(to?.kind === 'cell' && sameApp(item)))
    const places = to?.kind === 'cell' ? to.places : placeAll(others, grid)
    homeView.draw(others, places, apps)
    homeView.aim(to?.kind === 'cell' ? to.to : null, to?.kind === 'join' && to.shelf === 'home' ? to.key : null)
    const inDock = to?.kind === 'dock' || (to?.kind === 'join' && to.shelf === 'dock')
    dock.draw(rest.dock.filter((item) => item.key !== held.item.key && !(inDock && sameApp(item))), apps, {
      gap: to?.kind === 'dock' ? (to.open ? to.index : null) : to?.kind === 'join' && to.shelf === 'dock' ? to.gap : null,
      join: to?.kind === 'join' && to.shelf === 'dock' ? to.key : null,
      full: to?.kind === 'dock-full'
    })
    removePlace.classList.toggle('on', to?.kind === 'remove')
    drag.look(to?.kind === 'join', to?.kind === 'remove')
  }

  // ---- presses

  page.addEventListener('click', (event) => {
    const at = event.target as Element
    if (at.closest('#app-menu') === null) menu.close()
    const tile = at.closest<HTMLElement>('.app-tile, .app-row')
    if (tile?.dataset['folder'] !== undefined) {
      const key = tile.dataset['key'] ?? ''
      if (folder.key() === key) folder.close()
      else openFolder(key)
      return
    }
    if (at.closest('#folder, #app-menu') === null) folder.close()
    const url = tile === null ? undefined : urlOf(tile)
    if (url !== undefined) {
      if (event.ctrlKey || event.metaKey) shell.openBeside(url)
      else shell.navigate(url)
      return
    }
    if (panel.isOpen() && at.closest('#all-apps, #dock, #app-menu, #said') === null) panel.close()
  })
  page.addEventListener('auxclick', (event) => {
    const tile = (event.target as Element).closest<HTMLElement>('.app-tile, .app-row')
    const url = event.button === 1 && tile !== null ? urlOf(tile) : undefined
    if (url !== undefined) shell.openBeside(url)
  })
  page.addEventListener('contextmenu', (event) => {
    const at = event.target as Element
    const tile = at.closest<HTMLElement>('.app-tile[data-app], .app-tile[data-folder], .app-row')
    if (tile !== null) {
      event.preventDefault()
      // The menu key and Shift+F10 name no point worth opening at.
      openMenu(tile, event.button === 2 ? { x: event.clientX, y: event.clientY } : undefined)
      return
    }
    if (at.closest('#home-screen') === null || at.closest('.home-head > *') !== null) return
    event.preventDefault()
    closePopups()
    menu.open([
      { id: 'apps', label: 'All apps', run: () => { panel.open() } },
      { id: 'background', label: 'Change the background', run: () => { shell.navigate(BACKGROUND_URL) } },
      ...(now.home.length === 0 ? [] : [{ id: 'clear', label: 'Clear Home', run: () => { change({ ...now, home: [] }, 'Home is clear') } }])
    ], null, event.clientX, event.clientY)
  })
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (drag.cancel() || menu.close() || folder.close() || panel.back()) event.preventDefault()
      else if (row.current() !== homeScreen) { event.preventDefault(); row.goTo(homeScreen) }
      return
    }
    // All apps shows no box to type in: typing there finds an app.
    const typing = event.target instanceof HTMLInputElement
    const plain = event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey
    if (typing || !plain || !(panel.isOpen() || appScreens.some((screen) => screen === row.current()))) return
    event.preventDefault()
    closePopups()
    panel.open(event.key)
  })

  // ---- keeping up

  const refresh = (): void => { row.refresh(); draw() }
  let sized = ''
  new ResizeObserver(() => {
    const size = `${String(strip.clientWidth)} ${String(strip.clientHeight)}`
    if (size === sized) return
    sized = size
    drag.cancel()
    closePopups()
    drawScreens()
    draw()
  }).observe(strip)
  // The search box's own height changes as the bookmarks arrive.
  new ResizeObserver(() => { if (!drag.isHeld()) drawHome() }).observe(must('.home-head'))
  shell.onFeaturedChanged(() => {
    void shell.getFeatured().then(readPrefs, () => null).then((answer) => {
      if (answer === null || drag.isHeld()) return
      const theirs = fromStored(answer, firstDock(FEATURED, answer))
      prefs = answer
      apps = appsByKey(FEATURED, prefs)
      if (sameArrangement(theirs, now)) return
      now = theirs
      closePopups()
      draw()
      drawScreens()
    })
  })
  drawScreens()
  draw()
  return { refresh }
}
