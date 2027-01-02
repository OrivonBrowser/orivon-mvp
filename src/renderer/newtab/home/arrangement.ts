// What the person arranged: the things in the dock, the things on Home and the apps they hid. Every change is a pure function from one
// arrangement to the next, so a change can be taken back by putting the last one in its place.
import type { Cell } from './grid.js'

/** One app, or a folder of them. The key names the thing while the page is open; it is not stored. */
export type Item = { readonly key: string } & ({ readonly app: string, readonly apps?: undefined, readonly name?: undefined } | { readonly name: string, readonly apps: readonly string[], readonly app?: undefined })
export type Placed = Item & Cell

export interface Arrangement {
  readonly dock: readonly Item[]
  readonly home: readonly Placed[]
  readonly hidden: readonly string[]
}

/** What main keeps (`src/main/newtab/featured-state.ts`): the same with no keys, and `dock` null until the person changes anything. */
export interface StoredArrangement {
  readonly dock: readonly StoredItem[] | null
  readonly home: ReadonlyArray<StoredItem & Cell>
  readonly hidden: readonly string[]
}
export type StoredItem = { readonly app: string } | { readonly name: string, readonly apps: readonly string[] }

export type Shelf = 'dock' | 'home'

let made = 0
const newKey = (): string => `i${String(++made)}`

export const appItem = (app: string): Item => ({ key: newKey(), app })

const withKey = (item: StoredItem): Item => 'app' in item ? { key: newKey(), app: item.app } : { key: newKey(), name: item.name, apps: item.apps }
const withoutKey = (item: Item): StoredItem => item.apps === undefined ? { app: item.app } : { name: item.name, apps: item.apps }

/** The arrangement the page works with. `firstDock` is the dock of a person who never changed it. */
export function fromStored (stored: StoredArrangement, firstDock: readonly string[]): Arrangement {
  return {
    dock: stored.dock === null ? firstDock.filter((app) => !stored.hidden.includes(app)).map(appItem) : stored.dock.map(withKey),
    home: stored.home.map((item) => ({ ...withKey(item), x: item.x, y: item.y })),
    hidden: stored.hidden
  }
}

export function toStored (arrangement: Arrangement): StoredArrangement {
  return {
    dock: arrangement.dock.map(withoutKey),
    home: arrangement.home.map((item) => ({ ...withoutKey(item), x: item.x, y: item.y })),
    hidden: arrangement.hidden
  }
}

export const findItem = (arrangement: Arrangement, key: string): Item | undefined => [...arrangement.home, ...arrangement.dock].find((item) => item.key === key)

export const shelfOf = (arrangement: Arrangement, key: string): Shelf | null =>
  arrangement.home.some((item) => item.key === key) ? 'home' : arrangement.dock.some((item) => item.key === key) ? 'dock' : null

export const holds = (items: readonly Item[], app: string): boolean => items.some((item) => item.app === app || item.apps?.includes(app) === true)

/** A folder with one app left is that app again, and an empty one is gone. */
function tidied<T extends Item> (items: readonly T[]): T[] {
  return items.flatMap((item): T[] => {
    if (item.apps === undefined || item.apps.length > 1) return [item]
    const [only] = item.apps
    if (only === undefined) return []
    const { apps: _apps, name: _name, ...rest } = item as T & { name: string }
    return [{ ...rest, app: only } as unknown as T]
  })
}

/** Both shelves changed the same way, then tidied. */
function onShelves (arrangement: Arrangement, change: <T extends Item>(items: readonly T[]) => readonly T[]): Arrangement {
  return { ...arrangement, dock: tidied(change(arrangement.dock)), home: tidied(change(arrangement.home)) }
}

/** Takes one thing off the shelf it is on. */
export const removeItem = (arrangement: Arrangement, key: string): Arrangement => onShelves(arrangement, (items) => items.filter((item) => item.key !== key))

/** The list without the app standing alone on it: an app is once on each shelf. */
const without = <T extends Item>(items: readonly T[], item: Item): readonly T[] => items.filter((other) => other.key !== item.key && (item.app === undefined || other.app !== item.app))

/** Puts a thing on Home at a cell, taking it from wherever it was. `moved` is where the others stand now, when one stepped aside for it. */
export function putOnHome (arrangement: Arrangement, item: Item, cell: Cell, moved?: ReadonlyMap<string, Cell>): Arrangement {
  const left = removeItem(arrangement, item.key)
  const others = without(left.home, item).map((other) => ({ ...other, ...moved?.get(other.key) }))
  return { ...left, home: [...others, { ...item, x: cell.x, y: cell.y }] }
}

/** Puts a thing in the dock before the one at `index`, counted without the thing itself. */
export function putInDock (arrangement: Arrangement, item: Item, index: number): Arrangement {
  const left = removeItem(arrangement, item.key)
  const others = without(left.dock, item)
  const { x: _x, y: _y, ...plain } = item as Item & Partial<Cell>
  return { ...left, dock: [...others.slice(0, index), plain as Item, ...others.slice(index)] }
}

/** Puts an app into the thing with `key`: into the folder it is, or into a new one made of both. */
export function joinItems (arrangement: Arrangement, item: Item, key: string, folderName: (first: string, second: string) => string): Arrangement {
  const { app } = item
  if (app === undefined || item.key === key) return arrangement
  return onShelves(removeItem(arrangement, item.key), (items) => items.map((other) => {
    if (other.key !== key) return other
    if (other.apps !== undefined) return other.apps.includes(app) ? other : { ...other, apps: [...other.apps, app] }
    if (other.app === app) return other
    const { app: first, ...rest } = other
    return { ...rest, name: folderName(first, app), apps: [first, app] } as unknown as typeof other
  }))
}

/** Takes an app out of a folder; the app itself goes wherever the caller puts it next. */
export const takeFromFolder = (arrangement: Arrangement, key: string, app: string): Arrangement =>
  onShelves(arrangement, (items) => items.map((item) => item.key === key && item.apps !== undefined ? { ...item, apps: item.apps.filter((each) => each !== app) } : item))

export const renameFolder = (arrangement: Arrangement, key: string, name: string): Arrangement =>
  onShelves(arrangement, (items) => items.map((item) => item.key === key && item.apps !== undefined ? { ...item, name } : item))

/** Hides an app everywhere: off both shelves, out of every folder, out of All apps. */
export function hideApp (arrangement: Arrangement, app: string): Arrangement {
  const left = onShelves(arrangement, (items) => items.filter((item) => item.app !== app).map((item) => item.apps === undefined ? item : { ...item, apps: item.apps.filter((each) => each !== app) }))
  return { ...left, hidden: [...left.hidden.filter((each) => each !== app), app] }
}

/** The same two arrangements, whatever keys their things have. */
export const sameArrangement = (a: Arrangement, b: Arrangement): boolean => JSON.stringify(toStored(a)) === JSON.stringify(toStored(b))
