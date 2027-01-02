// What an app and a folder look like: the one place the page makes either, for the dock, Home, the All apps screens, the list and a folder.
import { path, svg } from '../../icons.js'
import { iconUrl } from '../featured.js'
import { shortName, type FeaturedApp } from '../featured-model.js'
import type { Item } from './arrangement.js'

export type AppsByKey = ReadonlyMap<string, FeaturedApp>

function element<K extends keyof HTMLElementTagNameMap> (tag: K, className: string, ...children: Array<Node | string>): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag)
  made.className = className
  made.append(...children)
  return made
}

export { element }

/** An app's icon, or the first letter of its name when it ships none. */
export function appIcon (app: FeaturedApp): HTMLElement {
  const source = iconUrl(app.icon)
  const icon = element('span', 'app-icon')
  icon.setAttribute('aria-hidden', 'true')
  const letter = (): void => { icon.classList.add('app-letter'); icon.replaceChildren(app.name.charAt(0).toUpperCase()) }
  if (source === null) { letter(); return icon }
  const image = document.createElement('img')
  image.alt = ''
  image.decoding = 'async'
  image.draggable = false
  image.addEventListener('error', letter, { once: true })
  image.src = source
  icon.append(image)
  return icon
}

function tile (face: HTMLElement, name: string, hint: string): HTMLButtonElement {
  const button = element('button', 'app-tile', face, element('span', 'app-name', name))
  button.type = 'button'
  button.title = hint
  return button
}

const hintOf = (app: FeaturedApp): string => app.summary === '' ? app.name : `${app.name}: ${app.summary}`

/** An app with its name under it. `key` is the thing of the arrangement it stands for, when it is one. */
export function appTile (app: FeaturedApp, key?: string): HTMLButtonElement {
  const button = tile(appIcon(app), shortName(app.name), hintOf(app))
  button.dataset['app'] = app.id
  if (key !== undefined) button.dataset['key'] = key
  return button
}

/** An app with what it does beside it, for the lists. */
export function appRow (app: FeaturedApp): HTMLButtonElement {
  const button = element('button', 'app-row', appIcon(app), element('span', 'app-words', element('span', 'app-name', app.name), element('span', 'app-summary', app.summary)))
  button.type = 'button'
  button.dataset['app'] = app.id
  return button
}

/** A thing of the arrangement: an app, or a folder with its first four inside. Null for an app the build no longer ships. */
export function itemTile (item: Item, apps: AppsByKey): HTMLButtonElement | null {
  if (item.apps === undefined) {
    const app = apps.get(item.app)
    return app === undefined ? null : appTile(app, item.key)
  }
  const inside = item.apps.flatMap((id) => apps.get(id) ?? [])
  if (inside.length === 0) return null
  const button = tile(element('span', 'folder-icon', ...inside.slice(0, 4).map(appIcon)), item.name, `${item.name}: ${inside.map((app) => app.name).join(', ')}`)
  button.dataset['key'] = item.key
  button.dataset['folder'] = ''
  button.setAttribute('aria-haspopup', 'dialog')
  return button
}

/** What a thing is called, for the words the page says about it. */
export const itemName = (item: Item, apps: AppsByKey): string => item.apps === undefined ? apps.get(item.app)?.name ?? item.app : item.name

/** Lucide's `layout-grid`, `x`, `search`, `chevron-left` and `chevron-right` (ISC licence, https://lucide.dev), as the other hand-drawn icons here are. */
export function glyph (name: 'grid' | 'close' | 'search' | 'left' | 'right' | 'pin'): SVGSVGElement {
  const icon = svg('0 0 24 24')
  const lines: Record<typeof name, readonly string[]> = {
    grid: ['M4 4h6v6H4z', 'M14 4h6v6h-6z', 'M14 14h6v6h-6z', 'M4 14h6v6H4z'],
    close: ['M18 6 6 18', 'm6 6 12 12'],
    search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'm21 21-4.3-4.3'],
    left: ['m15 18-6-6 6-6'],
    right: ['m9 18 6-6-6-6'],
    pin: ['M12 17v5', 'M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z']
  }
  icon.append(...lines[name].map((line) => path(line, '2')))
  return icon
}
