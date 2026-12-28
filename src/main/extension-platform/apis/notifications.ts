// `chrome.notifications`, as notifications of the system. Ids are each extension's own, and every notification is closed
// when its extension is unloaded.
import { randomUUID } from 'node:crypto'
import { Notification } from 'electron'
import type { NotificationConstructorOptions } from 'electron'
import type { ExtensionCall, PlatformCore } from '../types.js'
import { asOptions, iconOf, mergedOptions, requiredOptions, systemOptions } from './notification-options.js'
import type { Options } from './notification-options.js'

/** An update replaces what is on screen at most this often: a download or a timer changes its text many times a second. */
export const UPDATE_SHOW_MS = 3000

/** What the person sees of a notification. */
interface Look {
  readonly built: NotificationConstructorOptions
  readonly iconUrl: unknown
}

interface Entry {
  readonly notification: Notification
  /** When it was raised, and as what. */
  readonly at: number
  readonly raised: Look
  /** The latest the extension asked for, which may still wait to be raised. */
  options: Options
  built: NotificationConstructorOptions
  waiting?: NodeJS.Timeout | undefined
}

const differs = (entry: Entry): boolean => entry.options['iconUrl'] !== entry.raised.iconUrl ||
  (['title', 'body', 'urgency', 'timeoutType'] as const).some((key) => entry.built[key] !== entry.raised.built[key])

const permission = 'notifications'

export function installNotifications (core: PlatformCore): void {
  const all = new Map<string, Map<string, Entry>>()

  const entryOf = (extensionId: string, id: unknown): Entry | undefined =>
    typeof id === 'string' ? all.get(extensionId)?.get(id) : undefined

  const stopWaiting = (entry: Entry): void => {
    clearTimeout(entry.waiting)
    entry.waiting = undefined
  }

  const close = (entry: Entry): void => {
    stopWaiting(entry)
    try {
      entry.notification.close()
    } catch (error) {
      console.error('[extensions] a notification did not close:', error)
    }
  }

  // A closed one is taken out of the list before the system hears of it, so its late events name no current entry.
  const show = (extensionId: string, id: string, options: Options, built: NotificationConstructorOptions): void => {
    const notification = new Notification(built)
    const list = all.get(extensionId) ?? new Map<string, Entry>()
    all.set(extensionId, list)
    const replaced = list.get(id)
    const entry: Entry = { notification, at: Date.now(), raised: { built, iconUrl: options['iconUrl'] }, options, built }
    list.set(id, entry)
    if (replaced !== undefined) close(replaced)
    // Asked of the notification, not the id: an `update` that shows nothing keeps the same notification.
    const current = (): boolean => all.get(extensionId)?.get(id)?.notification === notification
    notification.on('click', () => {
      if (current()) core.router.send(extensionId, 'notifications.onClicked', id)
    })
    notification.on('close', (details) => {
      if (!current()) return
      stopWaiting(list.get(id)!)
      list.delete(id)
      const reason = details?.reason
      core.router.send(extensionId, 'notifications.onClosed', id, reason !== 'timedOut' && reason !== 'applicationHidden')
    })
    try {
      notification.show()
    } catch (error) {
      if (current()) list.delete(id)
      throw error
    }
  }

  const create = ({ extension }: ExtensionCall, first?: unknown, second?: unknown): string => {
    const named = typeof first === 'string' || first === undefined || first === null
    const id = typeof first === 'string' && first !== '' ? first : randomUUID()
    const options = requiredOptions(named ? second : first)
    const icon = iconOf(extension, options['iconUrl'] as string)
    show(extension.id, id, options, systemOptions(options, icon))
    return id
  }

  /** Raises the latest look in place of the one on screen, without sound. */
  const replace = (extensionId: string, id: string, entry: Entry): void => {
    try {
      show(extensionId, id, entry.options, { ...entry.built, silent: true })
    } catch (error) {
      console.error('[extensions] an updated notification did not show:', error)
    }
  }

  // Raised again only when something the person sees differs, and then no more often than `UPDATE_SHOW_MS`.
  const update = ({ extension }: ExtensionCall, id?: unknown, changes?: unknown): boolean => {
    const entry = entryOf(extension.id, id)
    if (entry === undefined) return false
    const given = asOptions(changes)
    if (given === undefined) return true
    const options: Record<string, unknown> = { ...mergedOptions(entry.options, given) }
    let icon = entry.built.icon
    if (options['iconUrl'] !== entry.options['iconUrl']) {
      try {
        icon = iconOf(extension, options['iconUrl'] as string)
      } catch {
        options['iconUrl'] = entry.options['iconUrl']
      }
    }
    entry.options = options
    entry.built = systemOptions(options, icon)
    if (!differs(entry)) stopWaiting(entry)
    else if (entry.waiting === undefined) {
      const wait = entry.at + UPDATE_SHOW_MS - Date.now()
      if (wait <= 0) replace(extension.id, id as string, entry)
      else {
        // Dropped with the notification; it must not hold the browser open either.
        entry.waiting = setTimeout(() => { replace(extension.id, id as string, entry) }, wait)
        entry.waiting.unref?.()
      }
    }
    return true
  }

  // Told at once, as Chrome does: not every system reports a close the browser asked for.
  const clear = ({ extension }: ExtensionCall, id?: unknown): boolean => {
    const entry = entryOf(extension.id, id)
    if (entry === undefined) return false
    all.get(extension.id)?.delete(id as string)
    close(entry)
    core.router.send(extension.id, 'notifications.onClosed', id, false)
    return true
  }

  core.router.handle('notifications.create', create, { permission })
  core.router.handle('notifications.update', update, { permission })
  core.router.handle('notifications.clear', clear, { permission })
  core.router.handle('notifications.getAll', ({ extension }) =>
    Object.fromEntries([...all.get(extension.id)?.keys() ?? []].map((id) => [id, true])), { permission })
  core.router.handle('notifications.getPermissionLevel', () => Notification.isSupported() ? 'granted' : 'denied', { permission })

  core.session.extensions.on('extension-unloaded', (_event, extension) => {
    const list = all.get(extension.id)
    all.delete(extension.id)
    for (const entry of list?.values() ?? []) close(entry)
  })
}
