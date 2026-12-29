// What `chrome.action` keeps for each extension: the general values, those of single tabs, and the manifest's defaults.
import type { Extension } from 'electron'
import type { ActionValues } from '../messages.js'

/** An icon by size in pixels (0 when no size was given): a path inside the extension or a data: address. */
export type IconSource = Readonly<Record<number, string>>

export type TextProperty = 'title' | 'popup' | 'text'
export type ColorValue = string | number[]

export interface Values {
  title?: string | undefined
  popup?: string | undefined
  text?: string | undefined
  color?: ColorValue | undefined
  icon?: IconSource | undefined
  iconModified?: number | undefined
  /** The tab's badge text was set by the browser itself: it survives the tab's next document. */
  browserText?: boolean | undefined
}

export interface Action {
  readonly id: string
  /** The extension's name, read once: the toolbar is told of the buttons often. */
  readonly name: string
  readonly defaults: Readonly<Values>
  readonly general: Values
  readonly tabs: Map<number, Values>
}

interface ActionManifest { default_title?: unknown, default_popup?: unknown, default_icon?: unknown }

const textOf = (value: unknown): string | undefined => typeof value === 'string' && value !== '' ? value : undefined

/** A path or data address, or a map of them by size; undefined when there is neither. */
export function iconSource (value: unknown): IconSource | undefined {
  if (typeof value === 'string') return value === '' ? undefined : { 0: value }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const sizes: Record<number, string> = {}
  for (const [size, source] of Object.entries(value)) {
    if (/^\d+$/.test(size) && typeof source === 'string' && source !== '') sizes[Number(size)] = source
  }
  return Object.keys(sizes).length === 0 ? undefined : sizes
}

/** Undefined for an extension whose manifest declares no button. */
export function actionOf (extension: Extension): Action | undefined {
  const manifest = extension.manifest as { manifest_version?: unknown, name?: unknown, icons?: unknown, action?: unknown, browser_action?: unknown }
  const declared = manifest.manifest_version === 3 ? manifest.action : manifest.browser_action
  if (typeof declared !== 'object' || declared === null) return undefined
  const own = declared as ActionManifest
  const defaults: Values = {
    title: textOf(own.default_title) ?? textOf(manifest.name) ?? extension.name,
    popup: textOf(own.default_popup),
    icon: iconSource(own.default_icon) ?? iconSource(manifest.icons)
  }
  return { id: extension.id, name: extension.name, defaults, general: { title: defaults.title, popup: defaults.popup }, tabs: new Map() }
}

/** The tab's own value when it has one, `''` included; else the general one. */
export function valueFor<K extends keyof Values> (action: Action, property: K, tabId?: number): Values[K] {
  const own = tabId === undefined ? undefined : action.tabs.get(tabId)?.[property]
  return own ?? action.general[property]
}

/** Undefined stands for every tab, as null and 0 do. */
export function tabIdOf (details: unknown): number | undefined {
  const tabId = (details as { tabId?: unknown } | null | undefined)?.tabId
  if (tabId === undefined || tabId === null) return undefined
  if (typeof tabId !== 'number' || !Number.isInteger(tabId)) throw new TypeError('tabId must be an integer')
  return tabId === 0 ? undefined : tabId
}

function wrongType (property: string): TypeError {
  return new TypeError(`${property} has a type chrome.action does not take`)
}

function detailsOf (details: unknown): Record<string, unknown> {
  if (typeof details !== 'object' || details === null) throw new TypeError('chrome.action takes an object')
  return details as Record<string, unknown>
}

/** The tab's values, made when missing. */
function tabValues (action: Action, tabId: number): Values {
  let values = action.tabs.get(tabId)
  if (values === undefined) action.tabs.set(tabId, values = {})
  return values
}

/** Stores `value` for one tab or every tab. Undefined takes a tab's own value away, or brings the manifest's back. */
function put<K extends keyof Values> (action: Action, tabId: number | undefined, property: K, value: Values[K]): void {
  if (tabId === undefined) {
    action.general[property] = value ?? action.defaults[property]
  } else if (value === undefined) {
    delete action.tabs.get(tabId)?.[property]
  } else {
    tabValues(action, tabId)[property] = value
  }
}

export function setText (action: Action | undefined, property: TextProperty, details: unknown): void {
  const given = detailsOf(details)
  const tabId = tabIdOf(given)
  const value = given[property] ?? undefined
  if (value !== undefined && typeof value !== 'string') throw wrongType(property)
  if (action === undefined) return
  put(action, tabId, property, value)
  if (property === 'text' && tabId !== undefined) delete action.tabs.get(tabId)?.browserText
}

export function setColor (action: Action | undefined, details: unknown): void {
  const given = detailsOf(details)
  const tabId = tabIdOf(given)
  const color = given['color'] ?? undefined
  if (color !== undefined && typeof color !== 'string' && !(Array.isArray(color) && color.every((part) => typeof part === 'number'))) throw wrongType('color')
  if (action === undefined) return
  put(action, tabId, 'color', color as ColorValue | undefined)
}

/** A badge the browser puts on one tab. */
export function setBrowserText (action: Action, tabId: number, text: string): void {
  const values = tabValues(action, tabId)
  values.text = text
  values.browserText = true
}

export function setIcon (action: Action | undefined, details: unknown, now: number): void {
  const given = detailsOf(details)
  const tabId = tabIdOf(given)
  if (action === undefined) return
  const icon = iconSource(given['imageData']) ?? iconSource(given['path'])
  const values = tabId === undefined ? action.general : tabValues(action, tabId)
  values.icon = icon
  // A tab left without an icon of its own follows the general one, its stamp included.
  values.iconModified = tabId !== undefined && icon === undefined ? undefined : Math.max(now, (values.iconModified ?? 0) + 1)
}

/** A tab holds a new document: what was set for it goes, but the browser's own badge. */
export function forgetDocument (action: Action, tabId: number): boolean {
  const values = action.tabs.get(tabId)
  if (values === undefined) return false
  if (values.browserText === true) action.tabs.set(tabId, { text: values.text, browserText: true })
  else action.tabs.delete(tabId)
  return true
}

const CSS_COLOR = /^(#[0-9a-f]+|[a-z]+|(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([a-z0-9.,%\s/+-]*\))$/i

/** The colour as CSS writes it; nothing else reaches the toolbar's styles. */
export function cssColor (color: ColorValue | undefined): string | undefined {
  if (typeof color === 'string') return CSS_COLOR.test(color.trim()) ? color.trim() : undefined
  if (color === undefined || (color.length !== 3 && color.length !== 4) || !color.every((part) => part >= 0 && part <= 255)) return undefined
  const [red, green, blue, alpha = 255] = color
  return `rgba(${red}, ${green}, ${blue}, ${Math.round(alpha / 255 * 1000) / 1000})`
}

const CLEAR = [/^transparent$/i, /^#([0-9a-f]{3}0|[0-9a-f]{6}00)$/i, /^(rgb|hsl)a?\(([^,]+,){3}\s*(0*\.)?0+%?\s*\)$/i, /\/\s*(0*\.)?0+%?\s*\)$/]

/** What the toolbar is told of one scope: only what is set. */
export function toToolbar (values: Values): ActionValues {
  const out: ActionValues = {}
  if (values.title !== undefined) out.title = values.title
  if (values.popup !== undefined) out.popup = values.popup
  if (values.text !== undefined) out.text = values.text
  const color = cssColor(values.color)
  // White letters on nothing cannot be read: '' draws the default badge, over a general colour too.
  if (color !== undefined) out.color = CLEAR.some((form) => form.test(color)) ? '' : color
  if (values.iconModified !== undefined) out.iconModified = values.iconModified
  return out
}
