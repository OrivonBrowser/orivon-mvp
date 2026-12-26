// What `chrome.notifications` is given, checked and turned into a notification of the system.
import { statSync } from 'node:fs'
import { join, posix, sep } from 'node:path'
import { app, nativeImage } from 'electron'
import type { Extension, NativeImage, NotificationConstructorOptions } from 'electron'

export type Options = Readonly<Record<string, unknown>>

export function asOptions (value: unknown): Options | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Options : undefined
}

/** The options of a new notification: what Chrome requires is there and of the right kind. */
export function requiredOptions (value: unknown): Options {
  const options = asOptions(value)
  if (options === undefined) throw new TypeError('Invalid notification options')
  for (const name of ['type', 'iconUrl', 'title', 'message']) {
    if (typeof options[name] !== 'string') throw new TypeError(`Missing required notification property: ${name}`)
  }
  if (options['type'] === 'list' && !Array.isArray(options['items'])) throw new TypeError('A list notification needs items')
  return options
}

/** What `update` takes of `changes` over `current`: a field of the wrong kind stays as it was. */
export function mergedOptions (current: Options, changes: Options): Options {
  const merged: Record<string, unknown> = { ...current }
  for (const name of ['type', 'iconUrl', 'title', 'message']) if (typeof changes[name] === 'string') merged[name] = changes[name]
  if (Array.isArray(changes['items'])) merged['items'] = changes['items']
  if (typeof changes['priority'] === 'number') merged['priority'] = changes['priority']
  if (typeof changes['requireInteraction'] === 'boolean') merged['requireInteraction'] = changes['requireInteraction']
  if (typeof changes['silent'] === 'boolean') merged['silent'] = changes['silent']
  return merged
}

const text = (value: unknown): string => typeof value === 'string' ? value : ''

function body (options: Options): string {
  const items = options['items']
  if (options['type'] !== 'list' || !Array.isArray(items)) return text(options['message'])
  return items.map((item) => `${text(asOptions(item)?.['title'])} - ${text(asOptions(item)?.['message'])}`).join('\n')
}

function urgency (priority: unknown): 'critical' | 'low' | 'normal' {
  if (typeof priority !== 'number') return 'normal'
  return priority >= 2 ? 'critical' : priority < 0 ? 'low' : 'normal'
}

/** A file of the extension's own folder; `path` cannot climb above it. */
function ownFile (extension: Extension, path: string): string {
  const inside = posix.normalize(`/${path.replaceAll('\\', '/')}`)
  const file = join(extension.path, inside)
  try {
    if (file.startsWith(join(extension.path, sep)) && statSync(file).isFile()) return file
  } catch {}
  throw new Error('Invalid iconUrl')
}

/** The picture `iconUrl` names; undefined for one the browser does not fetch. Throws for another extension's or a missing file. */
export function iconOf (extension: Extension, iconUrl: string): string | NativeImage | undefined {
  if (/^(https?|blob):/i.test(iconUrl)) return undefined
  if (/^data:/i.test(iconUrl)) {
    const image = nativeImage.createFromDataURL(iconUrl)
    return image.isEmpty() ? undefined : image
  }
  if (!/^chrome-extension:/i.test(iconUrl)) return ownFile(extension, iconUrl)
  let path: string
  try {
    const address = new URL(iconUrl)
    if (address.host !== extension.id) throw new Error('another extension')
    path = decodeURIComponent(address.pathname)
  } catch {
    throw new Error('Invalid iconUrl')
  }
  return ownFile(extension, path)
}

export function systemOptions (options: Options, icon: string | NativeImage | undefined): NotificationConstructorOptions {
  return {
    title: text(options['title']),
    subtitle: app.name,
    body: body(options),
    silent: options['silent'] === true,
    urgency: urgency(options['priority']),
    timeoutType: options['requireInteraction'] === true ? 'never' : 'default',
    ...(icon === undefined ? {} : { icon })
  }
}
